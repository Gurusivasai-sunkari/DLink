from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from app.database.session import get_db
from app.integrations.realtime.socketio_server import emit_realtime_sync
from app.middleware.rate_limit import content_write_rate_limiter, report_rate_limiter
from app.models import DoubtAnswer, Report, StudyDoubt, StudyNote, User, UserRole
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
    emit_realtime_sync(
        "study:doubt_created",
        {"id": doubt.id, "title": doubt.title, "solved": doubt.solved, "doubt": doubt_payload},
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
    emit_realtime_sync(
        "study:doubt_updated",
        {
            "action": "answer_created",
            "doubtId": doubt_id,
            "answerId": ans.id,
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
    db.commit()
    emit_realtime_sync(
        "study:doubt_updated",
        {
            "action": "answer_accepted",
            "doubtId": doubt_id,
            "answerId": ans.id,
            "isAccepted": True,
            "solved": True,
        },
        rooms=["campus:global"],
    )
    return {"answer": {"id": ans.id, "isAccepted": ans.isAccepted}, "solved": True}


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
    db.commit()
    emit_realtime_sync(
        "study:doubt_updated",
        {"action": "solved_toggled", "doubtId": doubt.id, "solved": doubt.solved},
        rooms=["campus:global"],
    )
    return {"id": doubt.id, "solved": doubt.solved}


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

    report = Report(
        reporterId=auth.user_id,
        targetType="Resource",
        targetId=note.id,
        snippet=f"{note.title} ({note.subject})",
        reason=body.reason.strip(),
    )
    db.add(report)
    try:
        db.commit()
        db.refresh(report)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="You have already reported this resource.",
        )
    return {"report": {"id": report.id, "status": report.status.value}}
