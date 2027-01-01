from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from app.database.session import get_db
from app.integrations.realtime.socketio_server import emit_realtime_sync
from app.middleware.rate_limit import content_write_rate_limiter, report_rate_limiter
from app.models import (
    DoubtAnswer,
    ModerationStatus,
    Report,
    StudyDoubt,
    StudyExperience,
    StudyExperienceLike,
    StudyExperienceReply,
    StudyNote,
    User,
    UserRole,
)
from app.moderation.pipeline import moderation_pipeline
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user
from app.services.feed_cache import invalidate_global_highlights
from app.services.media_attachments import (
    MAX_ATTACHMENTS_PER_ITEM,
    attach_media_assets,
    load_attachments_map,
    serialize_media_asset,
    validate_and_claim_media_ids,
)

router = APIRouter(prefix="/api/study", tags=["Study Hub"])


class CreateDoubtRequest(BaseModel):
    subject: str = Field(min_length=1, max_length=80)
    department: str = Field(min_length=1, max_length=60)
    semester: str = Field(min_length=1, max_length=20)
    category: str = Field(min_length=1, max_length=40)
    title: str = Field(min_length=3, max_length=200)
    details: str = Field(min_length=3, max_length=3000)
    isAnonymous: bool = False
    mediaIds: list[str] = Field(default_factory=list, max_length=MAX_ATTACHMENTS_PER_ITEM)


class CreateAnswerRequest(BaseModel):
    content: str = Field(min_length=2, max_length=2500)
    isAnonymous: bool = False
    mediaIds: list[str] = Field(default_factory=list, max_length=MAX_ATTACHMENTS_PER_ITEM)


class CreateNoteRequest(BaseModel):
    title: str = Field(min_length=3, max_length=180)
    subject: str = Field(min_length=1, max_length=80)
    department: str = Field(min_length=1, max_length=60)
    semester: str = Field(min_length=1, max_length=20)
    description: str = Field(min_length=3, max_length=1000)
    fileType: Literal["PDF", "MD", "Deck"]
    fileUrl: str | None = None
    mediaIds: list[str] = Field(default_factory=list, max_length=MAX_ATTACHMENTS_PER_ITEM)
    previewText: str = Field(default="", max_length=4000)


class ReportResourceRequest(BaseModel):
    reason: str = Field(default="Reported Study Hub resource", max_length=500)


@router.get("/doubts")
def list_doubts(
    department: str | None = None,
    semester: str | None = None,
    subject: str | None = None,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = db.query(StudyDoubt).options(
        joinedload(StudyDoubt.author),
        selectinload(StudyDoubt.answers).joinedload(DoubtAnswer.author),
    )
    if department and department != "All":
        q = q.filter(StudyDoubt.department == department)
    if semester and semester != "All":
        q = q.filter(StudyDoubt.semester == semester)
    if subject and subject != "All":
        q = q.filter(StudyDoubt.subject == subject)

    rows = q.order_by(StudyDoubt.createdAt.desc()).limit(50).all()
    doubt_att_map = load_attachments_map(db, "study_doubt", [d.id for d in rows])
    answer_ids = [a.id for d in rows for a in d.answers]
    answer_att_map = load_attachments_map(db, "doubt_answer", answer_ids)
    return {
        "doubts": [
            {
                "id": d.id,
                "subject": d.subject,
                "department": d.department,
                "semester": d.semester,
                "category": d.category,
                "title": d.title,
                "details": d.details,
                "isAnonymous": d.isAnonymous,
                "isOwnDoubt": d.authorId == auth.user_id,
                "solved": d.solved,
                "attachments": doubt_att_map.get(d.id, []),
                "createdAt": d.createdAt.isoformat(),
                "author": None
                if d.isAnonymous
                else {
                    "id": d.author.id,
                    "displayName": d.author.displayName,
                    "avatarId": d.author.avatarId,
                    "department": d.author.department,
                    "year": d.author.year,
                },
                "answers": [
                    {
                        "id": a.id,
                        "isAnonymous": a.isAnonymous,
                        "isOwnAnswer": a.authorId == auth.user_id,
                        "content": a.content,
                        "upvotes": a.upvotes,
                        "isAccepted": a.isAccepted,
                        "attachments": answer_att_map.get(a.id, []),
                        "createdAt": a.createdAt.isoformat(),
                        "author": None
                        if a.isAnonymous
                        else {
                            "id": a.author.id,
                            "displayName": a.author.displayName,
                            "avatarId": a.author.avatarId,
                            "department": a.author.department,
                            "year": a.author.year,
                        },
                    }
                    for a in sorted(
                        d.answers, key=lambda x: (x.isAccepted, x.upvotes), reverse=True
                    )
                ],
            }
            for d in rows
        ]
    }


@router.post("/doubts", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_doubt(
    body: CreateDoubtRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    claimed_assets = (
        validate_and_claim_media_ids(db, body.mediaIds, user_id=auth.user_id, target_type="study_doubt")
        if body.mediaIds
        else []
    )
    doubt = StudyDoubt(**body.model_dump(exclude={"mediaIds"}), authorId=auth.user_id)
    db.add(doubt)
    if claimed_assets:
        db.flush()
        attach_media_assets(db, claimed_assets, target_type="study_doubt", target_id=doubt.id)
    db.commit()
    invalidate_global_highlights()
    serialized_attachments = [serialize_media_asset(a) for a in claimed_assets]
    author_obj = None
    if not doubt.isAnonymous:
        author = db.query(User.id, User.displayName, User.avatarId, User.department, User.year).filter(User.id == auth.user_id).first()
        if author is not None:
            author_obj = {
                "id": author.id,
                "displayName": author.displayName,
                "avatarId": author.avatarId,
                "department": author.department,
                "year": author.year,
            }
    doubt_payload = {
        "id": doubt.id,
        "subject": doubt.subject,
        "department": doubt.department,
        "semester": doubt.semester,
        "category": doubt.category,
        "title": doubt.title,
        "details": doubt.details,
        "isAnonymous": doubt.isAnonymous,
        "isOwnDoubt": False,
        "solved": doubt.solved,
        "attachments": serialized_attachments,
        "createdAt": doubt.createdAt.isoformat(),
        "author": author_obj,
        "answers": [],
    }
    doubt_id_val = doubt.id
    doubt_title_val = doubt.title
    doubt_solved_val = doubt.solved
    # Release pooled DB connection before campus-wide realtime broadcast (A12).
    db.close()
    emit_realtime_sync(
        "study:doubt_created",
        {"id": doubt_id_val, "title": doubt_title_val, "solved": doubt_solved_val, "doubt": doubt_payload},
        rooms=["campus:global"],
    )
    return {
        "doubt": {
            **doubt_payload,
            "isOwnDoubt": True,
        }
    }


@router.post("/doubts/{doubt_id}/answers", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def add_doubt_answer(
    doubt_id: str,
    body: CreateAnswerRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    decision = moderation_pipeline.evaluate(db, body.content, "comment")
    if decision.flagged:
        raise HTTPException(
            status_code=status.HTTP_202_ACCEPTED,
            detail="Answer matched restricted keywords and requires moderation review.",
        )

    claimed_assets = (
        validate_and_claim_media_ids(db, body.mediaIds, user_id=auth.user_id, target_type="doubt_answer")
        if body.mediaIds
        else []
    )
    ans = DoubtAnswer(
        doubtId=doubt_id,
        authorId=auth.user_id,
        content=body.content,
        isAnonymous=body.isAnonymous,
    )
    db.add(ans)
    if claimed_assets:
        db.flush()
        attach_media_assets(db, claimed_assets, target_type="doubt_answer", target_id=ans.id)
    db.commit()
    invalidate_global_highlights()
    serialized_attachments = [serialize_media_asset(a) for a in claimed_assets]
    author_obj = None
    if not ans.isAnonymous:
        author = db.query(User.id, User.displayName, User.avatarId, User.department, User.year).filter(User.id == auth.user_id).first()
        if author is not None:
            author_obj = {
                "id": author.id,
                "displayName": author.displayName,
                "avatarId": author.avatarId,
                "department": author.department,
                "year": author.year,
            }
    answer_payload = {
        "id": ans.id,
        "isAnonymous": ans.isAnonymous,
        "isOwnAnswer": False,
        "content": ans.content,
        "upvotes": ans.upvotes,
        "isAccepted": ans.isAccepted,
        "attachments": serialized_attachments,
        "createdAt": ans.createdAt.isoformat(),
        "author": author_obj,
    }
    ans_id_val = ans.id
    # Release pooled DB connection before campus-wide realtime broadcast (A12).
    db.close()
    emit_realtime_sync(
        "study:doubt_updated",
        {
            "action": "answer_created",
            "doubtId": doubt_id,
            "answerId": ans_id_val,
            "answer": answer_payload,
        },
        rooms=["campus:global"],
    )
    return {
        "answer": {
            **answer_payload,
            "isOwnAnswer": True,
        }
    }


@router.post("/doubts/{doubt_id}/answers/{answer_id}/upvote")
def upvote_doubt_answer(
    doubt_id: str,
    answer_id: str,
    _auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from sqlalchemy import update as _update

    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        row = db.execute(
            _update(DoubtAnswer)
            .where(DoubtAnswer.id == answer_id, DoubtAnswer.doubtId == doubt_id)
            .values(upvotes=DoubtAnswer.upvotes + 1)
            .returning(DoubtAnswer.upvotes)
        ).first()
        if row is None:
            db.rollback()
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Answer not found.")
        new_upvotes = int(row[0] or 0)
        db.commit()
    else:
        updated = (
            db.query(DoubtAnswer)
            .filter(DoubtAnswer.id == answer_id, DoubtAnswer.doubtId == doubt_id)
            .update({DoubtAnswer.upvotes: DoubtAnswer.upvotes + 1}, synchronize_session=False)
        )
        if updated == 0:
            db.rollback()
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Answer not found.")
        db.commit()
        new_upvotes = int(
            db.query(DoubtAnswer.upvotes)
            .filter(DoubtAnswer.id == answer_id, DoubtAnswer.doubtId == doubt_id)
            .scalar()
            or 0
        )
    # Release pooled DB connection before campus-wide realtime broadcast.
    db.close()
    emit_realtime_sync(
        "study:doubt_updated",
        {
            "action": "answer_upvoted",
            "doubtId": doubt_id,
            "answerId": answer_id,
            "upvotes": new_upvotes,
        },
        rooms=["campus:global"],
    )
    return {"answer": {"id": answer_id, "upvotes": new_upvotes}}


@router.post("/doubts/{doubt_id}/answers/{answer_id}/accept")
def accept_doubt_answer(
    doubt_id: str,
    answer_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doubt = db.query(StudyDoubt).filter(StudyDoubt.id == doubt_id).first()
    if doubt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found.")
    if doubt.authorId != auth.user_id and auth.role == UserRole.STUDENT:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the doubt author or staff can mark useful answers.",
        )

    ans = (
        db.query(DoubtAnswer)
        .filter(DoubtAnswer.id == answer_id, DoubtAnswer.doubtId == doubt_id)
        .first()
    )
    if ans is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Answer not found.")

    ans.isAccepted = True
    doubt.solved = True
    ans_id_val = ans.id
    ans_accepted_val = ans.isAccepted
    db.commit()
    db.close()
    emit_realtime_sync(
        "study:doubt_updated",
        {
            "action": "answer_accepted",
            "doubtId": doubt_id,
            "answerId": ans_id_val,
            "isAccepted": True,
            "solved": True,
        },
        rooms=["campus:global"],
    )
    return {"answer": {"id": ans_id_val, "isAccepted": ans_accepted_val}, "solved": True}


@router.patch("/doubts/{doubt_id}/solved")
def toggle_doubt_solved(
    doubt_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doubt = db.query(StudyDoubt).filter(StudyDoubt.id == doubt_id).first()
    if doubt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found.")
    if doubt.authorId != auth.user_id and auth.role not in (
        UserRole.MODERATOR,
        UserRole.ADMIN,
        UserRole.SUPER_ADMIN,
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the doubt author or authorized moderators can change solved status.",
        )

    doubt.solved = not doubt.solved
    doubt_id_val = doubt.id
    doubt_solved_val = doubt.solved
    db.commit()
    db.close()
    emit_realtime_sync(
        "study:doubt_updated",
        {"action": "solved_toggled", "doubtId": doubt_id_val, "solved": doubt_solved_val},
        rooms=["campus:global"],
    )
    return {"id": doubt_id_val, "solved": doubt_solved_val}


@router.delete("/doubts/{doubt_id}")
def delete_doubt(
    doubt_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doubt = db.query(StudyDoubt).filter(StudyDoubt.id == doubt_id).first()
    if doubt is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Doubt not found.")
    is_mod = auth.role in {UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR}
    if doubt.authorId != auth.user_id and not is_mod:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own doubts.",
        )
    db.delete(doubt)
    db.commit()
    invalidate_global_highlights()
    db.close()
    emit_realtime_sync(
        "study:doubt_updated",
        {"action": "doubt_deleted", "doubtId": doubt_id},
        rooms=["campus:global"],
    )
    return {"ok": True}


@router.delete("/doubts/{doubt_id}/answers/{answer_id}")
def delete_doubt_answer(
    doubt_id: str,
    answer_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ans = (
        db.query(DoubtAnswer)
        .filter(DoubtAnswer.id == answer_id, DoubtAnswer.doubtId == doubt_id)
        .first()
    )
    if ans is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Answer not found.")
    is_mod = auth.role in {UserRole.ADMIN, UserRole.SUPER_ADMIN, UserRole.MODERATOR}
    if ans.authorId != auth.user_id and not is_mod:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own answers.",
        )
    db.delete(ans)
    db.commit()
    invalidate_global_highlights()
    db.close()
    emit_realtime_sync(
        "study:doubt_updated",
        {"action": "answer_deleted", "doubtId": doubt_id, "answerId": answer_id},
        rooms=["campus:global"],
    )
    return {"ok": True}


@router.get("/notes")
def list_notes(
    semester: str | None = None,
    fileType: str | None = None,
    department: str | None = None,
    _auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = db.query(StudyNote).options(selectinload(StudyNote.uploader))
    if semester and semester != "All":
        q = q.filter(StudyNote.semester == semester)
    if fileType and fileType != "All":
        q = q.filter(StudyNote.fileType == fileType)
    if department and department != "All":
        q = q.filter(StudyNote.department == department)

    rows = q.order_by(StudyNote.createdAt.desc()).limit(50).all()
    note_att_map = load_attachments_map(db, "study_note", [n.id for n in rows])
    return {
        "notes": [
            {
                "id": n.id,
                "title": n.title,
                "subject": n.subject,
                "department": n.department,
                "semester": n.semester,
                "description": n.description,
                "fileType": n.fileType,
                "fileUrl": n.fileUrl,
                "attachments": note_att_map.get(n.id, []),
                "previewText": n.previewText,
                "downloads": n.downloads,
                "authorName": n.uploader.displayName if n.uploader else "Student",
                "createdAt": n.createdAt.isoformat(),
            }
            for n in rows
        ]
    }


@router.post("/notes", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_note(
    body: CreateNoteRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    claimed_assets = (
        validate_and_claim_media_ids(db, body.mediaIds, user_id=auth.user_id, target_type="study_note")
        if body.mediaIds
        else []
    )
    serialized_attachments = [serialize_media_asset(a) for a in claimed_assets]
    note_data = body.model_dump(exclude={"mediaIds"})
    if not note_data.get("fileUrl") and serialized_attachments:
        note_data["fileUrl"] = serialized_attachments[0]["originalUrl"]
    note = StudyNote(**note_data, uploaderId=auth.user_id)
    db.add(note)
    if claimed_assets:
        db.flush()
        attach_media_assets(db, claimed_assets, target_type="study_note", target_id=note.id)
    db.commit()
    invalidate_global_highlights()
    uploader_name = (
        db.query(User.displayName).filter(User.id == auth.user_id).scalar() or "Student"
    )
    note_payload = {
        "id": note.id,
        "title": note.title,
        "subject": note.subject,
        "department": note.department,
        "semester": note.semester,
        "description": note.description,
        "fileType": note.fileType,
        "fileUrl": note.fileUrl,
        "attachments": serialized_attachments,
        "previewText": note.previewText,
        "downloads": note.downloads,
        "authorName": uploader_name,
        "createdAt": note.createdAt.isoformat(),
    }
    note_id_val = note.id
    note_title_val = note.title
    # REVIEW-12A.2B.2 (S04): Release pooled DB connection before Redis pub/sub emit.
    db.close()
    emit_realtime_sync(
        "study:note_created",
        {"id": note_id_val, "title": note_title_val, "note": note_payload},
        rooms=["campus:global"],
    )
    return {"note": note_payload}


@router.post("/notes/{note_id}/download")
def download_note(
    note_id: str,
    _auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    updated = (
        db.query(StudyNote)
        .filter(StudyNote.id == note_id)
        .update({StudyNote.downloads: StudyNote.downloads + 1}, synchronize_session=False)
    )
    if updated == 0:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found.")
    db.commit()
    row = db.query(StudyNote.downloads, StudyNote.fileUrl).filter(StudyNote.id == note_id).first()
    return {"downloads": int(row[0] or 0), "fileUrl": row[1] if row else None}


@router.post("/notes/{note_id}/report", status_code=status.HTTP_201_CREATED, dependencies=[Depends(report_rate_limiter)])
def report_note(
    note_id: str,
    body: ReportResourceRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    note = db.query(StudyNote).filter(StudyNote.id == note_id).first()
    if note is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found.")

    if note.uploaderId == auth.user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You cannot report your own resource.",
        )
    existing = (
        db.query(Report.id)
        .filter(
            Report.reporterId == auth.user_id,
            Report.targetType == "Resource",
            Report.targetId == note.id,
        )
        .first()
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already reported this resource.",
        )

    report = Report(
        reporterId=auth.user_id,
        targetType="Resource",
        targetId=note.id,
        reportedUserId=note.uploaderId,
        snippet=f"{note.title} ({note.subject})",
        reason=body.reason.strip(),
    )
    db.add(report)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already reported this resource.",
        )

    from app.models import AuditLog
    from app.services.notifications import emit_report_notifications_sync, notify_staff_on_new_report

    recipient_ids = notify_staff_on_new_report(db, report)
    db.add(
        AuditLog(
            adminId=auth.user_id,
            action="REPORT_SUBMITTED",
            targetId=report.id,
            details=f"Submitted Resource report ({report.severity})",
        )
    )
    db.commit()
    db.refresh(report)
    _ = (
        report.id,
        report.targetType,
        report.targetId,
        report.snippet,
        report.reason,
        report.severity,
        report.communityId,
        report.status,
        report.createdAt,
    )
    report_payload = {
        "id": report.id,
        "targetType": report.targetType,
        "targetId": report.targetId,
        "targetSnippet": report.snippet,
        "reason": report.reason,
        "status": report.status.value,
        "severity": report.severity,
        "createdAt": report.createdAt.isoformat(),
    }
    db.expunge(report)
    db.close()
    emit_report_notifications_sync(report, recipient_ids)
    return {"report": report_payload}


# ---------------------------------------------------------------------------
# REVIEW-13 F01 / REVIEW-14 A02, A05, A07, A08, A09, A12 — Study Experiences
# ---------------------------------------------------------------------------

_CANONICAL_EXPERIENCE_CATEGORIES = (
    "Exam Prep",
    "Lab Viva",
    "Placements",
    "Certifications",
    "Course Review",
    "Project",
    "Internship",
    "Campus Life",
    "General",
)

# Explicit backward-compatible mappings from legacy category labels.
_LEGACY_EXPERIENCE_CATEGORY_MAP: dict[str, str] = {
    "Exam Tips": "Exam Prep",
    "Placement": "Placements",
}

_ALLOWED_EXPERIENCE_CATEGORIES = frozenset(_CANONICAL_EXPERIENCE_CATEGORIES) | frozenset(
    _LEGACY_EXPERIENCE_CATEGORY_MAP.keys()
)


def _normalize_experience_category(raw: str) -> str:
    cleaned = raw.strip()
    if not cleaned:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Category cannot be blank.",
        )
    if cleaned in _LEGACY_EXPERIENCE_CATEGORY_MAP:
        return _LEGACY_EXPERIENCE_CATEGORY_MAP[cleaned]
    if cleaned in _ALLOWED_EXPERIENCE_CATEGORIES:
        return cleaned
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=(
            f"Unsupported category '{cleaned}'. Allowed categories: "
            + ", ".join(_CANONICAL_EXPERIENCE_CATEGORIES)
        ),
    )


def _category_filter_values(raw: str) -> list[str]:
    canonical = _normalize_experience_category(raw)
    values = [canonical]
    for legacy, target in _LEGACY_EXPERIENCE_CATEGORY_MAP.items():
        if target == canonical:
            values.append(legacy)
    return values


def _escape_like_term(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


class CreateExperienceRequest(BaseModel):
    category: str = Field(min_length=1, max_length=40)
    title: str = Field(min_length=3, max_length=200)
    topic: str = Field(default="", max_length=120)
    content: str = Field(min_length=3, max_length=4000)
    isAnonymous: bool = False


class CreateExperienceReplyRequest(BaseModel):
    content: str = Field(min_length=1, max_length=1500)
    isAnonymous: bool = False


def _serialize_experience(
    exp: StudyExperience,
    *,
    viewer_id: str,
    like_count: int,
    liked_by_me: bool,
    reply_count: int,
    author: User | None,
) -> dict:
    return {
        "id": exp.id,
        "category": _LEGACY_EXPERIENCE_CATEGORY_MAP.get(exp.category, exp.category),
        "title": exp.title,
        "topic": exp.topic,
        "content": exp.content,
        "isAnonymous": bool(exp.isAnonymous),
        "isOwn": bool(viewer_id) and exp.authorId == viewer_id,
        "likes": max(0, int(like_count)),
        "liked": bool(liked_by_me),
        "replyCount": max(0, int(reply_count)),
        "moderationStatus": exp.moderationStatus.value,
        "createdAt": exp.createdAt.isoformat(),
        "updatedAt": exp.updatedAt.isoformat(),
        "author": None
        if (exp.isAnonymous or author is None)
        else {
            "id": author.id,
            "displayName": author.displayName,
            "avatarId": author.avatarId,
            "department": author.department,
            "year": author.year,
        },
    }


@router.get("/experiences")
def list_experiences(
    category: str | None = None,
    q: str | None = None,
    limit: int = 20,
    beforeCreatedAt: str | None = None,
    beforeId: str | None = None,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from datetime import datetime as _dt
    from sqlalchemy import and_, func, or_

    eff_limit = max(1, min(limit, 50))
    query = (
        db.query(StudyExperience)
        .options(joinedload(StudyExperience.author))
        .filter(StudyExperience.moderationStatus == ModerationStatus.PUBLISHED)
    )
    if category and category.strip() and category.strip() != "All":
        query = query.filter(StudyExperience.category.in_(_category_filter_values(category)))
    search_term = (q or "").strip()
    if search_term:
        like = f"%{_escape_like_term(search_term[:120])}%"
        query = query.filter(
            or_(
                StudyExperience.title.ilike(like, escape="\\"),
                StudyExperience.topic.ilike(like, escape="\\"),
                StudyExperience.content.ilike(like, escape="\\"),
                StudyExperience.category.ilike(like, escape="\\"),
            )
        )
    if beforeCreatedAt and beforeId:
        try:
            anchor_dt = _dt.fromisoformat(beforeCreatedAt.replace("Z", "+00:00"))
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid pagination cursor.")
        query = query.filter(
            or_(
                StudyExperience.createdAt < anchor_dt,
                and_(StudyExperience.createdAt == anchor_dt, StudyExperience.id < beforeId),
            )
        )
    elif beforeCreatedAt or beforeId:
        raise HTTPException(status_code=400, detail="Incomplete pagination cursor.")

    rows = (
        query.order_by(StudyExperience.createdAt.desc(), StudyExperience.id.desc())
        .limit(eff_limit + 1)
        .all()
    )
    has_more = len(rows) > eff_limit
    page_rows = rows[:eff_limit]
    exp_ids = [r.id for r in page_rows]

    like_counts: dict[str, int] = {}
    viewer_likes: set[str] = set()
    reply_counts: dict[str, int] = {}
    if exp_ids:
        from sqlalchemy import case as _case, literal as _literal, union_all as _union_all

        like_agg = (
            db.query(
                _literal("like").label("kind"),
                StudyExperienceLike.experienceId.label("eid"),
                func.count(StudyExperienceLike.id).label("cnt"),
                func.max(_case((StudyExperienceLike.userId == auth.user_id, 1), else_=0)).label("is_mine"),
            )
            .filter(StudyExperienceLike.experienceId.in_(exp_ids))
            .group_by(StudyExperienceLike.experienceId)
        )
        reply_agg = (
            db.query(
                _literal("reply").label("kind"),
                StudyExperienceReply.experienceId.label("eid"),
                func.count(StudyExperienceReply.id).label("cnt"),
                _literal(0).label("is_mine"),
            )
            .filter(
                StudyExperienceReply.experienceId.in_(exp_ids),
                StudyExperienceReply.moderationStatus == ModerationStatus.PUBLISHED,
            )
            .group_by(StudyExperienceReply.experienceId)
        )
        for kind, eid, cnt, is_mine in db.execute(_union_all(like_agg.statement, reply_agg.statement)).all():
            if kind == "like":
                like_counts[eid] = int(cnt)
                if is_mine:
                    viewer_likes.add(eid)
            else:
                reply_counts[eid] = int(cnt)

    items = [
        _serialize_experience(
            r,
            viewer_id=auth.user_id,
            like_count=like_counts.get(r.id, 0),
            liked_by_me=r.id in viewer_likes,
            reply_count=reply_counts.get(r.id, 0),
            author=r.author,
        )
        for r in page_rows
    ]
    next_cursor = (
        {"beforeCreatedAt": page_rows[-1].createdAt.isoformat(), "beforeId": page_rows[-1].id}
        if has_more and page_rows
        else None
    )
    return {"experiences": items, "hasMore": has_more, "nextCursor": next_cursor}


@router.post("/experiences", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_experience(
    body: CreateExperienceRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from fastapi.responses import JSONResponse
    from app.models import ModerationLog

    title = body.title.strip()
    content = body.content.strip()
    category = _normalize_experience_category(body.category)
    topic = body.topic.strip()
    if len(title) < 3 or len(content) < 3:
        raise HTTPException(status_code=400, detail="Title and content cannot be blank.")

    text_to_check = f"{title}\n{topic}\n{content}" if topic else f"{title}\n{content}"
    decision = moderation_pipeline.evaluate(db, text_to_check, "post")
    is_flagged = bool(decision.flagged)
    initial_status = ModerationStatus.PENDING_REVIEW if is_flagged else ModerationStatus.PUBLISHED

    exp = StudyExperience(
        authorId=auth.user_id,
        category=category,
        title=title,
        topic=topic,
        content=content,
        isAnonymous=body.isAnonymous,
        moderationStatus=initial_status,
    )
    db.add(exp)
    db.flush()
    if is_flagged:
        matched_words = getattr(decision, "matched_words", None) or getattr(decision, "matches", None) or []
        db.add(
            ModerationLog(
                contentId=exp.id,
                contentType="study_experience",
                authorId=auth.user_id,
                rawText=text_to_check[:4000],
                mlScore=float(getattr(decision, "ml_score", 0.0) or 0.0),
                source=str(getattr(decision, "source", "trie") or "trie"),
                matchedTerms=[str(w) for w in matched_words][:50],
                adminDecision="pending",
            )
        )
    db.commit()
    db.refresh(exp)
    author = None if exp.isAnonymous else db.query(User).filter(User.id == auth.user_id).first()

    # Never broadcast viewer-specific isOwn=True globally.
    public_payload = _serialize_experience(
        exp, viewer_id="", like_count=0, liked_by_me=False, reply_count=0, author=author
    )
    exp_id_val = exp.id
    own_payload = {**public_payload, "isOwn": True}
    # Release pooled DB connection before Redis/Socket.IO emits (A12).
    db.close()

    if is_flagged:
        emit_realtime_sync(
            "moderation:study_experience_pending",
            {"id": exp_id_val, "category": category, "title": title},
            rooms=["role:admin"],
        )
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED,
            content={
                "experience": own_payload,
                "pendingReview": True,
                "status": "PENDING_REVIEW",
                "message": "Your experience was submitted for moderation review and will appear publicly once approved.",
            },
        )

    emit_realtime_sync(
        "study:experience_created",
        {"id": exp_id_val, "experience": public_payload},
        rooms=["campus:global"],
    )
    return {"experience": own_payload, "pendingReview": False, "status": "PUBLISHED"}


class ExperienceVisibilityRequest(BaseModel):
    ids: list[str] = Field(default_factory=list, max_length=250)


@router.post("/experiences/visibility")
def check_experience_visibility(
    body: ExperienceVisibilityRequest,
    _auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """F02: Batched authoritative visibility check for previously loaded experiences on reconnect."""
    from sqlalchemy import func

    unique_ids = list(dict.fromkeys(i.strip() for i in body.ids if i and i.strip()))[:250]
    if not unique_ids:
        return {"visibleIds": [], "removedIds": [], "replyCounts": {}}
    visible_rows = (
        db.query(StudyExperience.id)
        .filter(
            StudyExperience.id.in_(unique_ids),
            StudyExperience.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .all()
    )
    visible_ids = [r[0] for r in visible_rows]
    visible_set = set(visible_ids)
    removed_ids = [i for i in unique_ids if i not in visible_set]
    reply_counts: dict[str, int] = {}
    if visible_ids:
        raw_counts = dict(
            db.query(StudyExperienceReply.experienceId, func.count(StudyExperienceReply.id))
            .filter(
                StudyExperienceReply.experienceId.in_(visible_ids),
                StudyExperienceReply.moderationStatus == ModerationStatus.PUBLISHED,
            )
            .group_by(StudyExperienceReply.experienceId)
            .all()
        )
        reply_counts = {eid: max(0, int(raw_counts.get(eid, 0))) for eid in visible_ids}
    return {"visibleIds": visible_ids, "removedIds": removed_ids, "replyCounts": reply_counts}


@router.get("/experiences/{experience_id}")
def get_experience(
    experience_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from sqlalchemy import func

    exp = (
        db.query(StudyExperience)
        .options(joinedload(StudyExperience.author))
        .filter(
            StudyExperience.id == experience_id,
            StudyExperience.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if exp is None:
        raise HTTPException(status_code=404, detail="Experience not found.")
    like_cnt = (
        db.query(func.count(StudyExperienceLike.id))
        .filter(StudyExperienceLike.experienceId == exp.id)
        .scalar()
        or 0
    )
    liked = (
        db.query(StudyExperienceLike.id)
        .filter(
            StudyExperienceLike.experienceId == exp.id,
            StudyExperienceLike.userId == auth.user_id,
        )
        .first()
        is not None
    )
    reply_cnt = (
        db.query(func.count(StudyExperienceReply.id))
        .filter(
            StudyExperienceReply.experienceId == exp.id,
            StudyExperienceReply.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .scalar()
        or 0
    )
    return {
        "experience": _serialize_experience(
            exp,
            viewer_id=auth.user_id,
            like_count=like_cnt,
            liked_by_me=liked,
            reply_count=reply_cnt,
            author=exp.author,
        )
    }


@router.delete("/experiences/{experience_id}")
def delete_experience(
    experience_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    exp = db.query(StudyExperience).filter(StudyExperience.id == experience_id).first()
    if exp is None:
        raise HTTPException(status_code=404, detail="Experience not found.")
    is_admin = auth.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN)
    if exp.authorId != auth.user_id and not is_admin:
        raise HTTPException(status_code=403, detail="Not authorized to delete this experience.")
    db.delete(exp)
    db.commit()
    # Release pooled DB connection before broadcast (A12).
    db.close()
    emit_realtime_sync("study:experience_deleted", {"id": experience_id}, rooms=["campus:global"])
    return {"deleted": True, "id": experience_id}


@router.post("/experiences/{experience_id}/like")
def toggle_experience_like(
    experience_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from sqlalchemy import func

    exp = (
        db.query(StudyExperience.id)
        .filter(
            StudyExperience.id == experience_id,
            StudyExperience.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if exp is None:
        raise HTTPException(status_code=404, detail="Experience not found.")

    existing = (
        db.query(StudyExperienceLike)
        .filter(
            StudyExperienceLike.experienceId == experience_id,
            StudyExperienceLike.userId == auth.user_id,
        )
        .first()
    )
    if existing is not None:
        db.delete(existing)
        liked = False
    else:
        db.add(StudyExperienceLike(experienceId=experience_id, userId=auth.user_id))
        liked = True
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        err_msg = str(exc).lower()
        if "studyexperiencelike_exp_user_key" in err_msg or "unique" in err_msg:
            # Verify whether this user now actually has a like row (concurrent insert).
            still_liked = (
                db.query(StudyExperienceLike.id)
                .filter(
                    StudyExperienceLike.experienceId == experience_id,
                    StudyExperienceLike.userId == auth.user_id,
                )
                .first()
                is not None
            )
            liked = still_liked
        elif "foreign key" in err_msg:
            raise HTTPException(status_code=404, detail="Experience not found.")
        else:
            raise HTTPException(status_code=409, detail="Could not update like right now.")

    total = max(
        0,
        int(
            db.query(func.count(StudyExperienceLike.id))
            .filter(StudyExperienceLike.experienceId == experience_id)
            .scalar()
            or 0
        ),
    )
    # Release pooled DB connection before broadcast (A12).
    db.close()
    emit_realtime_sync(
        "study:experience_like_updated",
        {"id": experience_id, "likes": total},
        rooms=["campus:global"],
    )
    return {"id": experience_id, "liked": liked, "likes": total}


@router.get("/experiences/{experience_id}/replies")
def list_experience_replies(
    experience_id: str,
    limit: int = 30,
    afterCreatedAt: str | None = None,
    afterId: str | None = None,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from datetime import datetime as _dt
    from sqlalchemy import and_, func, or_

    parent = (
        db.query(StudyExperience.id)
        .filter(
            StudyExperience.id == experience_id,
            StudyExperience.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if parent is None:
        raise HTTPException(status_code=404, detail="Experience not found.")

    eff_limit = max(1, min(limit, 100))
    base_q = db.query(StudyExperienceReply).filter(
        StudyExperienceReply.experienceId == experience_id,
        StudyExperienceReply.moderationStatus == ModerationStatus.PUBLISHED,
    )
    total_count = int(
        db.query(func.count(StudyExperienceReply.id))
        .filter(
            StudyExperienceReply.experienceId == experience_id,
            StudyExperienceReply.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .scalar()
        or 0
    )

    q = base_q.options(joinedload(StudyExperienceReply.author))
    if afterCreatedAt and afterId:
        try:
            anchor_dt = _dt.fromisoformat(afterCreatedAt.replace("Z", "+00:00"))
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid reply pagination cursor.")
        q = q.filter(
            or_(
                StudyExperienceReply.createdAt > anchor_dt,
                and_(StudyExperienceReply.createdAt == anchor_dt, StudyExperienceReply.id > afterId),
            )
        )
    elif afterCreatedAt or afterId:
        raise HTTPException(status_code=400, detail="Incomplete reply pagination cursor.")

    rows = (
        q.order_by(StudyExperienceReply.createdAt.asc(), StudyExperienceReply.id.asc())
        .limit(eff_limit + 1)
        .all()
    )
    has_more = len(rows) > eff_limit
    page_rows = rows[:eff_limit]
    next_cursor = (
        {"afterCreatedAt": page_rows[-1].createdAt.isoformat(), "afterId": page_rows[-1].id}
        if has_more and page_rows
        else None
    )
    return {
        "replies": [
            {
                "id": r.id,
                "experienceId": r.experienceId,
                "content": r.content,
                "isAnonymous": bool(r.isAnonymous),
                "isOwn": r.authorId == auth.user_id,
                "createdAt": r.createdAt.isoformat(),
                "author": None
                if (r.isAnonymous or r.author is None)
                else {
                    "id": r.author.id,
                    "displayName": r.author.displayName,
                    "avatarId": r.author.avatarId,
                    "department": r.author.department,
                    "year": r.author.year,
                },
            }
            for r in page_rows
        ],
        "hasMore": has_more,
        "nextCursor": next_cursor,
        "totalCount": total_count,
    }


@router.post("/experiences/{experience_id}/replies", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
def create_experience_reply(
    experience_id: str,
    body: CreateExperienceReplyRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from fastapi.responses import JSONResponse
    from app.models import ModerationLog

    content = body.content.strip()
    if not content:
        raise HTTPException(status_code=400, detail="Reply cannot be blank.")
    exp = (
        db.query(StudyExperience.id)
        .filter(
            StudyExperience.id == experience_id,
            StudyExperience.moderationStatus == ModerationStatus.PUBLISHED,
        )
        .first()
    )
    if exp is None:
        raise HTTPException(status_code=404, detail="Experience not found.")
    decision = moderation_pipeline.evaluate(db, content, "comment")
    is_flagged = bool(decision.flagged)
    initial_status = ModerationStatus.PENDING_REVIEW if is_flagged else ModerationStatus.PUBLISHED

    reply = StudyExperienceReply(
        experienceId=experience_id,
        authorId=auth.user_id,
        content=content,
        isAnonymous=body.isAnonymous,
        moderationStatus=initial_status,
    )
    db.add(reply)
    db.flush()
    if is_flagged:
        matched_words = getattr(decision, "matched_words", None) or getattr(decision, "matches", None) or []
        db.add(
            ModerationLog(
                contentId=reply.id,
                contentType="study_exp_reply",
                authorId=auth.user_id,
                rawText=content[:1500],
                mlScore=float(getattr(decision, "ml_score", 0.0) or 0.0),
                source=str(getattr(decision, "source", "trie") or "trie"),
                matchedTerms=[str(w) for w in matched_words][:50],
                adminDecision="pending",
            )
        )
    db.commit()
    db.refresh(reply)
    author = None if reply.isAnonymous else db.query(User).filter(User.id == auth.user_id).first()
    public_payload = {
        "id": reply.id,
        "experienceId": reply.experienceId,
        "content": reply.content,
        "isAnonymous": bool(reply.isAnonymous),
        "isOwn": False,
        "moderationStatus": reply.moderationStatus.value,
        "createdAt": reply.createdAt.isoformat(),
        "author": None
        if (reply.isAnonymous or author is None)
        else {
            "id": author.id,
            "displayName": author.displayName,
            "avatarId": author.avatarId,
            "department": author.department,
            "year": author.year,
        },
    }
    reply_id_val = reply.id
    own_payload = {**public_payload, "isOwn": True}
    # Release pooled DB connection before broadcast (A12).
    db.close()

    if is_flagged:
        emit_realtime_sync(
            "moderation:study_experience_reply_pending",
            {"id": reply_id_val, "experienceId": experience_id},
            rooms=["role:admin"],
        )
        return JSONResponse(
            status_code=status.HTTP_202_ACCEPTED,
            content={
                "reply": own_payload,
                "pendingReview": True,
                "status": "PENDING_REVIEW",
                "message": "Your reply was submitted for moderation review and will appear once approved.",
            },
        )

    emit_realtime_sync(
        "study:experience_reply_created",
        {"experienceId": experience_id, "reply": public_payload},
        rooms=["campus:global"],
    )
    return {"reply": own_payload, "pendingReview": False, "status": "PUBLISHED"}


@router.delete("/experiences/{experience_id}/replies/{reply_id}")
def delete_experience_reply(
    experience_id: str,
    reply_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    reply = (
        db.query(StudyExperienceReply)
        .filter(
            StudyExperienceReply.id == reply_id,
            StudyExperienceReply.experienceId == experience_id,
        )
        .first()
    )
    if reply is None:
        raise HTTPException(status_code=404, detail="Reply not found.")
    is_admin = auth.role in (UserRole.ADMIN, UserRole.SUPER_ADMIN)
    if reply.authorId != auth.user_id and not is_admin:
        raise HTTPException(status_code=403, detail="Not authorized to delete this reply.")
    was_published = reply.moderationStatus == ModerationStatus.PUBLISHED
    db.delete(reply)
    db.commit()
    # Release pooled DB connection before broadcast (A12).
    db.close()
    if was_published:
        emit_realtime_sync(
            "study:experience_reply_deleted",
            {"experienceId": experience_id, "replyId": reply_id},
            rooms=["campus:global"],
        )
    return {"deleted": True, "id": reply_id, "wasPublished": was_published}
