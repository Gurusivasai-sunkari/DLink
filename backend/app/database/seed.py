from sqlalchemy.orm import Session

from app.database.session import get_session_factory
from app.models import (
    CampusEvent,
    Community,
    CommunityCategory,
    KeywordSeverity,
    ModerationKeyword,
)


def seed_database(db: Session) -> None:
    """Idempotent development seed for SRM AP DLink."""
    communities = [
        {
            "name": "CSE — Computer Science",
            "description": "SRM AP Computer Science hub for coding labs, hackathons, and course discussions.",
            "category": CommunityCategory.DEPARTMENT,
            "rules": ["Keep academic discussions respectful.", "Do not share graded assignment solutions."],
        },
        {
            "name": "ECE — Electronics & VLSI",
            "description": "Embedded systems, Verilog, IoT hardware kits, and lab project collaboration.",
            "category": CommunityCategory.DEPARTMENT,
            "rules": ["Tag component requests clearly."],
        },
        {
            "name": "Vedavati & Ganga Hostels",
            "description": "Mess updates, shuttle timings, and everyday hostel life at SRM AP.",
            "category": CommunityCategory.HOSTEL,
            "rules": ["Never post room numbers or private student details."],
        },
        {
            "name": "Placement Preparation",
            "description": "DSA sheets, mock interviews, resume critiques, and internship experiences.",
            "category": CommunityCategory.INTEREST,
            "rules": ["Verify OA/company details before posting."],
        },
        {
            "name": "SRM AP Shutterbugs",
            "description": "Campus sunsets, photowalks, and visual storytelling around Amaravati.",
            "category": CommunityCategory.CLUB,
            "rules": ["Credit photographers when reposting."],
        },
    ]

    for c in communities:
        existing = db.query(Community).filter(Community.name == c["name"]).first()
        if existing:
            existing.description = c["description"]
            existing.category = c["category"]
            existing.rules = c["rules"]
        else:
            db.add(Community(**c))

    keywords = [
        ("doxx", "doxxing", KeywordSeverity.HIGH),
        ("room number", "doxxing", KeywordSeverity.HIGH),
        ("phone leak", "doxxing", KeywordSeverity.HIGH),
        ("harass", "harassment", KeywordSeverity.MEDIUM),
        ("scam link", "spam", KeywordSeverity.MEDIUM),
    ]

    for word, category, severity in keywords:
        existing_kw = db.query(ModerationKeyword).filter(ModerationKeyword.word == word).first()
        if not existing_kw:
            db.add(
                ModerationKeyword(
                    word=word,
                    category=category,
                    severity=severity,
                    isEnabled=True,
                )
            )

    events = [
        {
            "id": "seed-ev-1",
            "title": "SRM AP Builders & Design Jam 2026",
            "description": "6-hour campus product & prototype hackathon with mentor feedback.",
            "date": "2026-12-12",
            "time": "10:00 AM – 4:00 PM",
            "venue": "Innovation Auditorium",
            "category": "Competition",
            "organizer": "Product & Tech Collective",
        },
        {
            "id": "seed-ev-2",
            "title": "Acoustic Night & Open Mic Under the Stars",
            "description": "Poetry, indie covers, and stand-up at Amphitheatre Lawn.",
            "date": "2026-12-12",
            "time": "7:00 PM – 9:30 PM",
            "venue": "Amphitheatre Lawn",
            "category": "Cultural",
            "organizer": "Music & Lit Society",
        },
        {
            "id": "seed-ev-3",
            "title": "Systems & Internships: Senior Panel Q&A",
            "description": "Resume reviews and technical interview breakdown by 4th-year interns.",
            "date": "2026-12-15",
            "time": "5:30 PM – 7:00 PM",
            "venue": "Seminar Hall B",
            "category": "Academic",
            "organizer": "ACM Student Chapter",
        },
    ]

    for ev in events:
        existing_ev = db.query(CampusEvent).filter(CampusEvent.id == ev["id"]).first()
        if existing_ev:
            for k, v in ev.items():
                setattr(existing_ev, k, v)
        else:
            db.add(CampusEvent(**ev))

    db.commit()


if __name__ == "__main__":
    factory = get_session_factory()
    if factory is None:
        raise RuntimeError("DATABASE_URL is not configured.")
    with factory() as session:
        seed_database(session)
        print("[seed] Completed successfully.")
