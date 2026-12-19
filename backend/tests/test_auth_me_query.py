from collections.abc import Iterator

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.database.session import Base, get_db
from app.main import fastapi_app
from app.models import User, UserRole
from app.security.jwt import sign_auth_token


def test_me_reuses_authorized_user(monkeypatch) -> None:
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("JWT_SECRET", "isolated-test-only-secret-value-32-chars")
    from app.core.config import get_settings
    get_settings.cache_clear()

    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine)
    with factory() as db:
        user = User(email="synthetic@example.com", displayName="Synthetic", handle="@synthetic",
                    role=UserRole.STUDENT, onboardingCompleted=True)
        db.add(user)
        db.commit()
        user_id = user.id

    def isolated_db() -> Iterator[Session]:
        with factory() as db:
            yield db

    fastapi_app.dependency_overrides[get_db] = isolated_db
    selects = []

    def count_user_select(_connection, _cursor, statement, _params, _context, _many):
        if statement.lstrip().upper().startswith("SELECT") and 'FROM "User"' in statement:
            selects.append(statement)

    event.listen(engine, "before_cursor_execute", count_user_select)
    try:
        with TestClient(fastapi_app) as client:
            token = sign_auth_token(user_id, UserRole.STUDENT)
            response = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
        assert response.status_code == 200
        assert response.json()["user"]["id"] == user_id
        assert len(selects) == 1
    finally:
        event.remove(engine, "before_cursor_execute", count_user_select)
        fastapi_app.dependency_overrides.clear()
        engine.dispose()
        get_settings.cache_clear()
