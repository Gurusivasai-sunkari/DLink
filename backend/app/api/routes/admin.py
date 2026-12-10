from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import or_
from sqlalchemy.orm import Session, selectinload

from app.database.session import get_db
from app.models import (
    Appeal,
    AuditLog,
    Comment,
    CommunityMessage,
    KeywordSeverity,
    ModerationKeyword,
    ModerationStatus,
    Post,
    Report,
    ReportStatus,
    User,
    UserRole,
)
from app.security.jwt import AuthPayload
from app.security.rbac import require_roles
from app.security.sanitize import clean_name, clean_text

# Role tiers, lowest to highest privilege. Every endpoint below states its tier explicitly.
STAFF_ROLES = (
    UserRole.COMMUNITY_MODERATOR,
    UserRole.MODERATOR,
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
)
MOD_ROLES = (UserRole.MODERATOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
ADMIN_ROLES = (UserRole.ADMIN, UserRole.SUPER_ADMIN)
SUPER_ROLES = (UserRole.SUPER_ADMIN,)

# Router-level gate: nothing under /api/admin is reachable without a staff role.
# Endpoints then narrow it further (dependencies are ANDed, never ORed).
router = APIRouter(
    prefix="/api/admin",
    tags=["Admin & Moderation"],
    dependencies=[Depends(require_roles(*STAFF_ROLES))],
)

MAX_KEYWORDS_PER_IMPORT = 6500


class RoleChangeRequest(BaseModel):
    role: Literal["STUDENT", "COMMUNITY_MODERATOR", "MODERATOR", "ADMIN"]


class SuspendRequest(BaseModel):
    suspend: bool


class UpdateReportRequest(BaseModel):
    status: Literal["REVIEWED", "RESOLVED", "DISMISSED"]


class ModeratePostRequest(BaseModel):
    status: Literal["PUBLISHED", "REMOVED"]


class AddKeywordRequest(BaseModel):
    word: str = Field(min_length=1, max_length=200)
    category: str = Field(default="other", max_length=50)
    severity: KeywordSeverity = KeywordSeverity.MEDIUM

    @field_validator("word")
    @classmethod
    def _clean_word(cls, v: str) -> str:
        cleaned = clean_text(v, max_length=200).lower()
        if not cleaned:
            raise ValueError("must not be empty")
        return cleaned

    @field_validator("category")
    @classmethod
    def _clean_category(cls, v: str) -> str:
        return clean_name(v, max_length=50)


class UpdateKeywordRequest(BaseModel):
    isEnabled: bool | None = None
    category: str | None = Field(default=None, max_length=50)
    severity: KeywordSeverity | None = None

    @field_validator("category")
    @classmethod
    def _clean_category(cls, v: str | None) -> str | None:
        return None if v is None else clean_name(v, max_length=50)


class BulkKeywordsRequest(BaseModel):
    words: list[str] = Field(min_length=1, max_length=MAX_KEYWORDS_PER_IMPORT)
    category: str = Field(default="other", max_length=50)
    severity: KeywordSeverity = KeywordSeverity.MEDIUM

    @field_validator("words")
    @classmethod
    def _clean_words(cls, v: list[str]) -> list[str]:
        cleaned: list[str] = []
        for raw in v:
            if len(raw) > 200:
                raise ValueError("each keyword must be at most 200 characters")
            word = clean_text(raw, max_length=200).lower()
            if word:
                cleaned.append(word)
        return list(dict.fromkeys(cleaned))

    @field_validator("category")
    @classmethod
    def _clean_category(cls, v: str) -> str:
        return clean_name(v, max_length=50)


class ResolveAppealRequest(BaseModel):
    status: Literal["Approved", "Rejected"]


def _escape_like(term: str) -> str:
    """Escape LIKE wildcards so a search for '%' or '_' is literal."""
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _visible_author_id(auth: AuthPayload, is_anonymous: bool, author_id: str | None) -> str | None:
    """Only admins may see who is behind an anonymous item; lower staff tiers may not."""
    if is_anonymous and auth.role not in ADMIN_ROLES:
        return None
    return author_id


@router.get("/overview")
def admin_overview(db: Session = Depends(get_db)):
    return {
        "studentCount": db.query(User).filter(User.role == UserRole.STUDENT).count(),
        "pendingReports": db.query(Report).filter(Report.status == ReportStatus.PENDING).count(),
        "pendingPosts": db.query(Post)
        .filter(Post.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .count(),
        "keywordCount": db.query(ModerationKeyword).count(),
        "pendingAppeals": db.query(Appeal).filter(Appeal.status == "Pending").count(),
    }


@router.get(
    "/students",
    dependencies=[Depends(require_roles(*ADMIN_ROLES))],
)
def list_students(q: str = Query(default="", max_length=100), db: Session = Depends(get_db)):
    query = db.query(User)
    term = q.strip()
    if term:
        like = f"%{_escape_like(term)}%"
        query = query.filter(
            or_(
                User.displayName.ilike(like, escape="\\"),
                User.email.ilike(like, escape="\\"),
                User.collegeEmail.ilike(like, escape="\\"),
                User.registrationNumber.ilike(like, escape="\\"),
            )
        )
    rows = query.order_by(User.createdAt.desc()).limit(50).all()
    return {
        "students": [
            {
                "id": u.id,
                "email": u.email,
                "collegeEmail": u.collegeEmail,
                "registrationNumber": u.registrationNumber,
                "officialName": u.officialName,
                "displayName": u.displayName,
                "handle": u.handle,
                "department": u.department,
                "year": u.year,
                "role": u.role.value,
                "strikeCount": u.strikeCount,
                "isSuspended": u.isSuspended,
            }
            for u in rows
        ]
    }


@router.patch("/students/{student_id}/role")
def change_student_role(
    student_id: str,
    body: RoleChangeRequest,
    auth: AuthPayload = Depends(require_roles(*SUPER_ROLES)),
    db: Session = Depends(get_db),
):
    if student_id == auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot change your own role.",
        )

    user = db.query(User).filter(User.id == student_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found.")
    if user.role == UserRole.SUPER_ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="A super admin's role cannot be changed here.",
        )

    old_role = user.role.value
    user.role = UserRole(body.role)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="ROLE_UPDATED",
            targetId=user.id,
            details=f"Changed {user.displayName} role from {old_role} to {body.role}",
        )
    )
    db.commit()
    db.refresh(user)
    return {
        "user": {
            "id": user.id,
            "displayName": user.displayName,
            "email": user.email,
            "role": user.role.value,
        }
    }


@router.patch("/students/{student_id}/suspend")
def suspend_student(
    student_id: str,
    body: SuspendRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    if student_id == auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot suspend or restore your own account.",
        )

    user = db.query(User).filter(User.id == student_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found.")

    # Privilege hierarchy: nobody suspends a super admin; only a super admin touches an admin.
    if user.role == UserRole.SUPER_ADMIN or (
        user.role == UserRole.ADMIN and auth.role != UserRole.SUPER_ADMIN
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to change this account's suspension.",
        )

    user.isSuspended = body.suspend
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="USER_SUSPENDED" if body.suspend else "USER_RESTORED",
            targetId=user.id,
            details=f"{'Suspended' if body.suspend else 'Restored'} {user.displayName}",
        )
    )
    db.commit()
    return {"user": {"id": user.id, "displayName": user.displayName, "isSuspended": user.isSuspended}}


@router.get("/reports")
def list_reports(db: Session = Depends(get_db)):
    rows = db.query(Report).order_by(Report.createdAt.desc()).limit(100).all()
    return {
        "reports": [
            {
                "id": r.id,
                "targetType": r.targetType,
                "targetId": r.targetId,
                "snippet": r.snippet,
                "reason": r.reason,
                "status": r.status.value,
                "createdAt": r.createdAt.isoformat(),
            }
            for r in rows
        ]
    }


@router.patch("/reports/{report_id}")
def update_report_status(
    report_id: str,
    body: UpdateReportRequest,
    auth: AuthPayload = Depends(require_roles(*STAFF_ROLES)),
    db: Session = Depends(get_db),
):
    report = db.query(Report).filter(Report.id == report_id).first()
    if report is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")

    report.status = ReportStatus(body.status)
    # Only an explicit RESOLVED removes content. Previously REVIEWED/DISMISSED forced the post
    # back to PUBLISHED, which could resurrect posts removed by moderators or deleted by authors.
    # Use PATCH /moderation/posts/{id} to deliberately re-publish a post.
    if body.status == "RESOLVED" and report.targetType == "Post":
        target_post = db.query(Post).filter(Post.id == report.targetId).first()
        if target_post:
            target_post.moderationStatus = ModerationStatus.REMOVED

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action=f"REPORT_{body.status}",
            targetId=report.targetId,
            details=f"Marked report {report.id} as {body.status}",
        )
    )
    db.commit()
    return {"report": {"id": report.id, "status": report.status.value}}


@router.get("/moderation/queue")
def get_moderation_queue(
    auth: AuthPayload = Depends(require_roles(*STAFF_ROLES)),
    db: Session = Depends(get_db),
):
    posts = (
        db.query(Post)
        .filter(Post.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .order_by(Post.createdAt.desc())
        .limit(100)
        .all()
    )
    comments = (
        db.query(Comment)
        .filter(Comment.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .order_by(Comment.createdAt.desc())
        .limit(100)
        .all()
    )
    messages = (
        db.query(CommunityMessage)
        .filter(CommunityMessage.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .order_by(CommunityMessage.createdAt.desc())
        .limit(100)
        .all()
    )

    return {
        "flaggedPosts": [
            {
                "id": p.id,
                "title": p.title,
                "content": p.content,
                "isAnonymous": p.isAnonymous,
                "authorId": _visible_author_id(auth, p.isAnonymous, p.authorId),
                "moderationEvidence": p.moderationEvidence,
                "createdAt": p.createdAt.isoformat(),
            }
            for p in posts
        ],
        "flaggedComments": [
            {
                "id": c.id,
                "postId": c.postId,
                "parentId": c.parentId,
                "content": c.content,
                "isAnonymous": c.isAnonymous,
                "authorId": _visible_author_id(auth, c.isAnonymous, c.authorId),
                "moderationEvidence": c.moderationEvidence,
                "createdAt": c.createdAt.isoformat(),
            }
            for c in comments
        ],
        "flaggedMessages": [
            {
                "id": m.id,
                "communityId": m.communityId,
                "text": m.text,
                "isAnonymous": m.isAnonymous,
                "authorId": _visible_author_id(auth, m.isAnonymous, m.authorId),
                "moderationEvidence": m.moderationEvidence,
                "createdAt": m.createdAt.isoformat(),
            }
            for m in messages
        ],
    }


@router.patch("/moderation/posts/{post_id}")
def moderate_post(
    post_id: str,
    body: ModeratePostRequest,
    auth: AuthPayload = Depends(require_roles(*STAFF_ROLES)),
    db: Session = Depends(get_db),
):
    post = db.query(Post).filter(Post.id == post_id).first()
    if post is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Post not found.")

    post.moderationStatus = ModerationStatus(body.status)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="POST_APPROVED" if body.status == "PUBLISHED" else "POST_REMOVED",
            targetId=post_id,
            details=f"Set post moderationStatus={body.status}",
        )
    )
    db.commit()
    return {"post": {"id": post.id, "moderationStatus": post.moderationStatus.value}}


@router.get("/dictionary")
def list_dictionary(db: Session = Depends(get_db)):
    rows = (
        db.query(ModerationKeyword)
        .order_by(ModerationKeyword.addedAt.desc())
        .limit(MAX_KEYWORDS_PER_IMPORT)
        .all()
    )
    return {
        "keywords": [
            {
                "id": k.id,
                "word": k.word,
                "category": k.category,
                "severity": k.severity.value,
                "isEnabled": k.isEnabled,
                "addedAt": k.addedAt.isoformat(),
            }
            for k in rows
        ]
    }


@router.post("/dictionary", status_code=status.HTTP_201_CREATED)
def add_keyword(
    body: AddKeywordRequest,
    auth: AuthPayload = Depends(require_roles(*MOD_ROLES)),
    db: Session = Depends(get_db),
):
    word = body.word  # already cleaned and lower-cased by the request model

    kw = db.query(ModerationKeyword).filter(ModerationKeyword.word == word).first()
    if kw:
        kw.category = body.category
        kw.severity = body.severity
        kw.isEnabled = True
    else:
        kw = ModerationKeyword(
            word=word,
            category=body.category,
            severity=body.severity,
            isEnabled=True,
        )
        db.add(kw)
        db.flush()

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="KEYWORD_ADDED",
            targetId=kw.id,
            details=f'Added keyword "{word}" ({body.severity.value})',
        )
    )
    db.commit()
    db.refresh(kw)
    return {"keyword": {"id": kw.id, "word": kw.word, "severity": kw.severity.value}}


@router.patch("/dictionary/{keyword_id}")
def update_keyword(
    keyword_id: str,
    body: UpdateKeywordRequest,
    auth: AuthPayload = Depends(require_roles(*MOD_ROLES)),
    db: Session = Depends(get_db),
):
    kw = db.query(ModerationKeyword).filter(ModerationKeyword.id == keyword_id).first()
    if kw is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Keyword not found.")

    changes = body.model_dump(exclude_none=True)
    for k, v in changes.items():
        setattr(kw, k, v)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="KEYWORD_UPDATED",
            targetId=kw.id,
            details=f'Updated keyword "{kw.word}": {", ".join(sorted(changes)) or "no changes"}',
        )
    )
    db.commit()
    db.refresh(kw)
    return {"keyword": {"id": kw.id, "word": kw.word, "isEnabled": kw.isEnabled}}


@router.delete("/dictionary/{keyword_id}")
def delete_keyword(
    keyword_id: str,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    kw = db.query(ModerationKeyword).filter(ModerationKeyword.id == keyword_id).first()
    if kw is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Keyword not found.")
    db.delete(kw)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="KEYWORD_REMOVED",
            targetId=keyword_id,
            details="Deleted moderation dictionary entry",
        )
    )
    db.commit()
    return {"ok": True}


@router.post("/dictionary/bulk", status_code=status.HTTP_201_CREATED)
def bulk_import_keywords(
    body: BulkKeywordsRequest,
    auth: AuthPayload = Depends(require_roles(*MOD_ROLES)),
    db: Session = Depends(get_db),
):
    clean = body.words  # already cleaned, lower-cased, de-duplicated and capped by the model
    existing = {
        r[0]
        for r in db.query(ModerationKeyword.word)
        .filter(ModerationKeyword.word.in_(clean))
        .all()
    }
    to_insert = [
        ModerationKeyword(
            word=w,
            category=body.category,
            severity=body.severity,
            isEnabled=True,
        )
        for w in clean
        if w not in existing
    ]
    db.add_all(to_insert)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="DICTIONARY_CSV_IMPORT",
            targetId="dictionary",
            details=f"Imported {len(to_insert)} moderation keywords",
        )
    )
    db.commit()
    return {"imported": len(to_insert)}


@router.get(
    "/appeals",
    dependencies=[Depends(require_roles(*ADMIN_ROLES))],
)
def list_appeals(db: Session = Depends(get_db)):
    rows = (
        db.query(Appeal)
        .options(selectinload(Appeal.user))
        .order_by(Appeal.createdAt.desc())
        .limit(200)
        .all()
    )
    return {
        "appeals": [
            {
                "id": a.id,
                "userId": a.userId,
                "reason": a.reason,
                "status": a.status,
                "createdAt": a.createdAt.isoformat(),
                "user": {"id": a.user.id, "displayName": a.user.displayName, "email": a.user.email},
            }
            for a in rows
        ]
    }


@router.patch("/appeals/{appeal_id}")
def resolve_appeal(
    appeal_id: str,
    body: ResolveAppealRequest,
    auth: AuthPayload = Depends(require_roles(*ADMIN_ROLES)),
    db: Session = Depends(get_db),
):
    appeal = db.query(Appeal).filter(Appeal.id == appeal_id).first()
    if appeal is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Appeal not found.")
    # An appeal is decided once. Re-resolving an old "Approved" appeal must not silently
    # un-suspend a user who was suspended again afterwards.
    if appeal.status != "Pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This appeal has already been resolved.",
        )

    appeal.status = body.status
    if body.status == "Approved":
        user = db.query(User).filter(User.id == appeal.userId).first()
        if user:
            user.isSuspended = False

    db.add(
        AuditLog(
            adminId=auth.user_id,
            action=f"APPEAL_{body.status.upper()}",
            targetId=appeal.id,
            details=f"{body.status} appeal for user {appeal.userId}",
        )
    )
    db.commit()
    return {"appeal": {"id": appeal.id, "status": appeal.status}}


@router.get(
    "/audit-logs",
    dependencies=[Depends(require_roles(*ADMIN_ROLES))],
)
def list_audit_logs(db: Session = Depends(get_db)):
    rows = (
        db.query(AuditLog)
        .options(selectinload(AuditLog.admin))
        .order_by(AuditLog.createdAt.desc())
        .limit(200)
        .all()
    )
    return {
        "logs": [
            {
                "id": l.id,
                "adminId": l.adminId,
                "adminName": l.admin.displayName if l.admin else "Admin",
                "action": l.action,
                "targetId": l.targetId,
                "details": l.details,
                "createdAt": l.createdAt.isoformat(),
            }
            for l in rows
        ]
    }