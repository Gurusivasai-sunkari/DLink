from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.database.session import get_db
from app.integrations.realtime.socketio_server import emit_realtime_event
from app.middleware.rate_limit import content_write_rate_limiter, report_rate_limiter
from app.models import DoubtAnswer, Report, StudyDoubt, StudyNote, UserRole
from app.moderation.pipeline import moderation_pipeline
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user

router = APIRouter(prefix="/api/study", tags=["Study Hub"])


class CreateDoubtRequest(BaseModel):
    subject: str = Field(min_length=1, max_length=80)
    department: str = Field(min_length=1, max_length=60)
    semester: str = Field(min_length=1, max_length=20)
    category: str = Field(min_length=1, max_length=40)
    title: str = Field(min_length=3, max_length=200)
    details: str = Field(min_length=3, max_length=3000)
    isAnonymous: bool = False


class CreateAnswerRequest(BaseModel):
    content: str = Field(min_length=2, max_length=2500)
    isAnonymous: bool = False


class CreateNoteRequest(BaseModel):
    title: str = Field(min_length=3, max_length=180)
    subject: str = Field(min_length=1, max_length=80)
    department: str = Field(min_length=1, max_length=60)
    semester: str = Field(min_length=1, max_length=20)
    description: str = Field(min_length=3, max_length=1000)
    fileType: Literal["PDF", "MD", "Deck"]
    fileUrl: str | None = None
    previewText: str = Field(default="", max_length=4000)


class ReportResourceRequest(BaseModel):
    reason: str = Field(default="Reported Study Hub resource", max_length=500)


@router.get("/doubts")
def list_doubts(
    department: str | None = None,
    semester: str | None = None,
    subject: str | None = None,
    _auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    q = db.query(StudyDoubt).options(
        selectinload(StudyDoubt.author),
        selectinload(StudyDoubt.answers).selectinload(DoubtAnswer.author),
    )
    if department and department != "All":
        q = q.filter(StudyDoubt.department == department)
    if semester and semester != "All":
        q = q.filter(StudyDoubt.semester == semester)
    if subject and subject != "All":
        q = q.filter(StudyDoubt.subject == subject)

    rows = q.order_by(StudyDoubt.createdAt.desc()).limit(50).all()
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
                "solved": d.solved,
                "createdAt": d.createdAt.isoformat(),
                "author": None
                if d.isAnonymous
                else {
                    "id": d.author.id,
                    "displayName": d.author.displayName,
                    "department": d.author.department,
                    "year": d.author.year,
                },
                "answers": [
                    {
                        "id": a.id,
                        "isAnonymous": a.isAnonymous,
                        "content": a.content,
                        "upvotes": a.upvotes,
                        "isAccepted": a.isAccepted,
                        "createdAt": a.createdAt.isoformat(),
                        "author": None
                        if a.isAnonymous
                        else {
                            "id": a.author.id,
                            "displayName": a.author.displayName,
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
async def create_doubt(
    body: CreateDoubtRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    doubt = StudyDoubt(**body.model_dump(), authorId=auth.user_id)
    db.add(doubt)
    db.commit()
    await emit_realtime_event(
        "study:doubt_created",
        {"id": doubt.id, "title": doubt.title, "solved": doubt.solved},
        rooms=["campus:global"],
    )
    return {"doubt": {"id": doubt.id, "title": doubt.title, "solved": doubt.solved}}


@router.post("/doubts/{doubt_id}/answers", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
async def add_doubt_answer(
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

    ans = DoubtAnswer(
        doubtId=doubt_id,
        authorId=auth.user_id,
        content=body.content,
        isAnonymous=body.isAnonymous,
    )
    db.add(ans)
    db.commit()
    await emit_realtime_event(
        "study:doubt_updated",
        {"doubtId": doubt_id, "answerId": ans.id},
        rooms=["campus:global"],
    )
    return {"answer": {"id": ans.id, "upvotes": ans.upvotes, "isAccepted": ans.isAccepted}}


@router.post("/doubts/{doubt_id}/answers/{answer_id}/upvote")
async def upvote_doubt_answer(
    doubt_id: str,
    answer_id: str,
    _auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ans = (
        db.query(DoubtAnswer)
        .filter(DoubtAnswer.id == answer_id, DoubtAnswer.doubtId == doubt_id)
        .first()
    )
    if ans is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Answer not found.")
    ans.upvotes += 1
    db.commit()
    await emit_realtime_event(
        "study:doubt_updated",
        {"doubtId": doubt_id, "answerId": ans.id, "upvotes": ans.upvotes},
        rooms=["campus:global"],
    )
    return {"answer": {"id": ans.id, "upvotes": ans.upvotes}}


@router.post("/doubts/{doubt_id}/answers/{answer_id}/accept")
async def accept_doubt_answer(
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
    await emit_realtime_event(
        "study:doubt_updated",
        {"doubtId": doubt_id, "answerId": ans.id, "isAccepted": True, "solved": True},
        rooms=["campus:global"],
    )
    return {"answer": {"id": ans.id, "isAccepted": ans.isAccepted}, "solved": True}


@router.patch("/doubts/{doubt_id}/solved")
async def toggle_doubt_solved(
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
    await emit_realtime_event(
        "study:doubt_updated",
        {"doubtId": doubt.id, "solved": doubt.solved},
        rooms=["campus:global"],
    )
    return {"id": doubt.id, "solved": doubt.solved}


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
                "previewText": n.previewText,
                "downloads": n.downloads,
                "authorName": n.uploader.displayName if n.uploader else "Student",
                "createdAt": n.createdAt.isoformat(),
            }
            for n in rows
        ]
    }


@router.post("/notes", status_code=status.HTTP_201_CREATED, dependencies=[Depends(content_write_rate_limiter)])
async def create_note(
    body: CreateNoteRequest,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    note = StudyNote(**body.model_dump(), uploaderId=auth.user_id)
    db.add(note)
    db.commit()
    await emit_realtime_event(
        "study:note_created",
        {"id": note.id, "title": note.title},
        rooms=["campus:global"],
    )
    return {"note": {"id": note.id, "title": note.title}}


@router.post("/notes/{note_id}/download")
def download_note(
    note_id: str,
    _auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    note = db.query(StudyNote).filter(StudyNote.id == note_id).first()
    if note is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Note not found.")
    note.downloads += 1
    db.commit()
    return {"downloads": note.downloads, "fileUrl": note.fileUrl}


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
