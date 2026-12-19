"""Create disposable browser-test accounts in a caller-selected SQLite file."""
import json
import os
import sys
from pathlib import Path

from sqlalchemy.orm import Session

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ["DATABASE_URL"] = "sqlite:///" + sys.argv[1].replace("\\", "/")
os.environ["ENVIRONMENT"] = "test"
os.environ["JWT_SECRET"] = "isolated-browser-test-secret-32-characters"
os.environ["MEDIA_STORAGE_PROVIDER"] = "none"

from app.database.session import Base, get_engine
from app.models import Community, CommunityCategory, CommunityMember, Post, User, UserRole
from app.security.jwt import sign_auth_token

engine = get_engine()
Base.metadata.create_all(engine)
with Session(engine) as db:
    users = {}
    for name, role in (("alpha", UserRole.STUDENT), ("beta", UserRole.STUDENT),
                       ("admin", UserRole.ADMIN), ("super", UserRole.SUPER_ADMIN)):
        user = User(email=f"{name}@example.invalid", collegeEmail=f"{name}@srmap.edu.in",
                    registrationNumber=f"TEST-{name.upper()}", displayName=f"Test {name}",
                    handle=f"@test{name}", role=role, onboardingCompleted=True,
                    isSuspended=False, department="CSE", year="3rd Year")
        db.add(user)
        db.flush()
        users[name] = user
    community = Community(name="Isolated Chat", category=CommunityCategory.DEPARTMENT,
                          description="Synthetic", visibility="PUBLIC", purpose="Testing",
                          rules=["Be kind"])
    db.add(community)
    db.flush()
    for user in users.values():
        db.add(CommunityMember(userId=user.id, communityId=community.id, status="JOINED"))
    post = Post(authorId=users["alpha"].id, category="campus_voice", title="Synthetic baseline",
                content="Synthetic baseline post", tags=["test"], isSharedToCampus=True)
    db.add(post)
    db.commit()
    data = {"tokens": {name: sign_auth_token(user.id, user.role) for name, user in users.items()},
            "ids": {name: user.id for name, user in users.items()},
            "community": community.id, "post": post.id}
    with open(sys.argv[2], "w", encoding="utf-8") as output:
        json.dump(data, output)
