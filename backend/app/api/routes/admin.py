from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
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

router = APIRouter(
    prefix="/api/admin",
    tags=["Admin & Moderation"],
    dependencies=[
        Depends(
            require_roles(
                UserRole.COMMUNITY_MODERATOR,
                UserRole.MODERATOR,
                UserRole.ADMIN,
                UserRole.SUPER_ADMIN,
            )
        )
    ],
)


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


class UpdateKeywordRequest(BaseModel):
    isEnabled: bool | None = None
    category: str | None = Field(default=None, max_length=50)
    severity: KeywordSeverity | None = None


class BulkKeywordsRequest(BaseModel):
    words: list[str]
    category: str = "other"
    severity: KeywordSeverity = KeywordSeverity.MEDIUM


class ResolveAppealRequest(BaseModel):
    status: Literal["Approved", "Rejected"]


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
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def list_students(q: str = "", db: Session = Depends(get_db)):
    query = db.query(User)
    term = q.strip()
    if term:
        like = f"%{term}%"
        query = query.filter(
            or_(
                User.displayName.ilike(like),
                User.email.ilike(like),
                User.collegeEmail.ilike(like),
                User.registrationNumber.ilike(like),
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


@router.patch(
    "/students/{student_id}/role",
    dependencies=[Depends(require_roles(UserRole.SUPER_ADMIN))],
)
def change_student_role(
    student_id: str,
    body: RoleChangeRequest,
    auth: AuthPayload = Depends(require_roles(UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == student_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found.")

    user.role = UserRole(body.role)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="ROLE_UPDATED",
            targetId=user.id,
            details=f"Updated {user.displayName} role to {body.role}",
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


@router.patch(
    "/students/{student_id}/suspend",
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def suspend_student(
    student_id: str,
    body: SuspendRequest,
    auth: AuthPayload = Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    user = db.query(User).filter(User.id == student_id).first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found.")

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
    auth: AuthPayload = Depends(
        require_roles(
            UserRole.COMMUNITY_MODERATOR,
            UserRole.MODERATOR,
            UserRole.ADMIN,
            UserRole.SUPER_ADMIN,
        )
    ),
    db: Session = Depends(get_db),
):
    report = db.query(Report).filter(Report.id == report_id).first()
    if report is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")

    report.status = ReportStatus(body.status)
    if report.targetType == "Post":
        target_post = db.query(Post).filter(Post.id == report.targetId).first()
        if target_post:
            target_post.moderationStatus = (
                ModerationStatus.REMOVED
                if body.status == "RESOLVED"
                else ModerationStatus.PUBLISHED
            )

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
def get_moderation_queue(db: Session = Depends(get_db)):
    posts = (
        db.query(Post)
        .filter(Post.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .order_by(Post.createdAt.desc())
        .all()
    )
    comments = (
        db.query(Comment)
        .filter(Comment.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .order_by(Comment.createdAt.desc())
        .all()
    )
    messages = (
        db.query(CommunityMessage)
        .filter(CommunityMessage.moderationStatus == ModerationStatus.PENDING_REVIEW)
        .order_by(CommunityMessage.createdAt.desc())
        .all()
    )

    return {
        "flaggedPosts": [
            {
                "id": p.id,
                "title": p.title,
                "content": p.content,
                "isAnonymous": p.isAnonymous,
                "authorId": p.authorId,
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
                "authorId": c.authorId,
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
                "authorId": m.authorId,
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
    auth: AuthPayload = Depends(
        require_roles(
            UserRole.COMMUNITY_MODERATOR,
            UserRole.MODERATOR,
            UserRole.ADMIN,
            UserRole.SUPER_ADMIN,
        )
    ),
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
    rows = db.query(ModerationKeyword).order_by(ModerationKeyword.addedAt.desc()).limit(6500).all()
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


@router.post(
    "/dictionary",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_roles(UserRole.MODERATOR, UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def add_keyword(
    body: AddKeywordRequest,
    auth: AuthPayload = Depends(
        require_roles(UserRole.MODERATOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
    ),
    db: Session = Depends(get_db),
):
    word = body.word.strip().lower()
    if not word:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Keyword word is required.")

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


@router.patch(
    "/dictionary/{keyword_id}",
    dependencies=[Depends(require_roles(UserRole.MODERATOR, UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def update_keyword(keyword_id: str, body: UpdateKeywordRequest, db: Session = Depends(get_db)):
    kw = db.query(ModerationKeyword).filter(ModerationKeyword.id == keyword_id).first()
    if kw is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Keyword not found.")
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(kw, k, v)
    db.commit()
    db.refresh(kw)
    return {"keyword": {"id": kw.id, "word": kw.word, "isEnabled": kw.isEnabled}}


@router.delete(
    "/dictionary/{keyword_id}",
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def delete_keyword(
    keyword_id: str,
    auth: AuthPayload = Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)),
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
    auth: AuthPayload = Depends(
        require_roles(UserRole.MODERATOR, UserRole.ADMIN, UserRole.SUPER_ADMIN)
    ),
    db: Session = Depends(get_db),
):
    clean = list(dict.fromkeys(w.strip().lower() for w in body.words if w.strip()))[:6500]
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
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def list_appeals(db: Session = Depends(get_db)):
    rows = (
        db.query(Appeal)
        .options(selectinload(Appeal.user))
        .order_by(Appeal.createdAt.desc())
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
    auth: AuthPayload = Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)),
    db: Session = Depends(get_db),
):
    appeal = db.query(Appeal).filter(Appeal.id == appeal_id).first()
    if appeal is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Appeal not found.")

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
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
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
