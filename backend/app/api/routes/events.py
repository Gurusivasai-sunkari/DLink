from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session, selectinload

from app.database.session import get_db
from app.models import CampusEvent, EventInterest, EventReminder, UserRole
from app.security.jwt import AuthPayload
from app.security.rbac import get_current_user, require_roles

router = APIRouter(prefix="/api/events", tags=["Events"])


class CreateEventRequest(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    description: str = Field(min_length=1, max_length=2000)
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    time: str = Field(min_length=1, max_length=60)
    venue: str = Field(min_length=1, max_length=120)
    category: str = Field(min_length=1, max_length=50)


class UpdateEventRequest(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=160)
    description: str | None = Field(default=None, min_length=1, max_length=2000)
    date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    time: str | None = Field(default=None, min_length=1, max_length=60)
    venue: str | None = Field(default=None, min_length=1, max_length=120)
    category: str | None = Field(default=None, min_length=1, max_length=50)


@router.get("")
def list_events(
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(CampusEvent)
        .options(selectinload(CampusEvent.interests), selectinload(CampusEvent.reminders))
        .order_by(CampusEvent.date.asc())
        .all()
    )
    return {
        "events": [
            {
                "id": ev.id,
                "title": ev.title,
                "description": ev.description,
                "date": ev.date,
                "time": ev.time,
                "venue": ev.venue,
                "category": ev.category,
                "organizer": ev.organizer,
                "interestedCount": len(ev.interests),
                "interested": any(i.userId == auth.user_id for i in ev.interests),
                "reminderSet": any(r.userId == auth.user_id for r in ev.reminders),
            }
            for ev in rows
        ]
    }


@router.get("/{event_id}")
def get_event(
    event_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    ev = (
        db.query(CampusEvent)
        .filter(CampusEvent.id == event_id)
        .options(selectinload(CampusEvent.interests), selectinload(CampusEvent.reminders))
        .first()
    )
    if ev is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Event not found.")

    return {
        "event": {
            "id": ev.id,
            "title": ev.title,
            "description": ev.description,
            "date": ev.date,
            "time": ev.time,
            "venue": ev.venue,
            "category": ev.category,
            "organizer": ev.organizer,
            "interestedCount": len(ev.interests),
            "interested": any(i.userId == auth.user_id for i in ev.interests),
            "reminderSet": any(r.userId == auth.user_id for r in ev.reminders),
        }
    }


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def create_event(body: CreateEventRequest, db: Session = Depends(get_db)):
    ev = CampusEvent(**body.model_dump())
    db.add(ev)
    db.commit()
    db.refresh(ev)
    return {"event": {"id": ev.id, "title": ev.title, "date": ev.date}}


@router.patch(
    "/{event_id}",
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def update_event(event_id: str, body: UpdateEventRequest, db: Session = Depends(get_db)):
    ev = db.query(CampusEvent).filter(CampusEvent.id == event_id).first()
    if ev is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Event not found.")
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(ev, k, v)
    db.commit()
    db.refresh(ev)
    return {"event": {"id": ev.id, "title": ev.title, "date": ev.date}}


@router.delete(
    "/{event_id}",
    dependencies=[Depends(require_roles(UserRole.ADMIN, UserRole.SUPER_ADMIN))],
)
def delete_event(event_id: str, db: Session = Depends(get_db)):
    ev = db.query(CampusEvent).filter(CampusEvent.id == event_id).first()
    if ev is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Event not found.")
    db.delete(ev)
    db.commit()
    return {"ok": True}


@router.post("/{event_id}/interest")
def toggle_event_interest(
    event_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    existing = (
        db.query(EventInterest)
        .filter(EventInterest.userId == auth.user_id, EventInterest.eventId == event_id)
        .first()
    )
    if existing:
        db.delete(existing)
        db.commit()
        return {"interested": False}

    db.add(EventInterest(userId=auth.user_id, eventId=event_id))
    db.commit()
    return {"interested": True}


@router.post("/{event_id}/reminder")
def toggle_event_reminder(
    event_id: str,
    auth: AuthPayload = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    existing = (
        db.query(EventReminder)
        .filter(EventReminder.userId == auth.user_id, EventReminder.eventId == event_id)
        .first()
    )
    if existing:
        db.delete(existing)
        db.commit()
        return {"reminderSet": False}

    db.add(EventReminder(userId=auth.user_id, eventId=event_id))
    db.commit()
    return {"reminderSet": True}
