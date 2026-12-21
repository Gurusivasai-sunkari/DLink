"""Published Fun Zone events use public payloads after commit, without identity leaks."""
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

from app.api.routes import fun_zone
from app.models import ModerationStatus, UserRole
from app.security.jwt import AuthPayload


@pytest.mark.parametrize("kind", ["meme", "creative"])
@pytest.mark.parametrize("outcome", ["published", "held", "commit_failure", "emit_failure"])
def test_fun_zone_publication_boundary(monkeypatch, kind, outcome):
    events = []
    status = ModerationStatus.PENDING_REVIEW if outcome == "held" else ModerationStatus.PUBLISHED
    monkeypatch.setattr(fun_zone.moderation_pipeline, "evaluate", lambda *args: SimpleNamespace(
        status=status, evidence=None, flagged=outcome == "held"))

    class Database:
        def add(self, row):
            row.id = "synthetic-content-id"

        def commit(self):
            if outcome == "commit_failure":
                raise RuntimeError("synthetic commit failure")
            events.append(("commit",))

        def refresh(self, row):
            row.createdAt = datetime.now(timezone.utc)

    def emit(name, payload, *, rooms):
        assert events[0] == ("commit",)
        if outcome == "emit_failure":
            raise RuntimeError("synthetic delivery outage")
        events.append((name, payload, rooms))

    monkeypatch.setattr(fun_zone, "emit_realtime_sync", emit)
    auth = AuthPayload("synthetic-private-author-id", UserRole.STUDENT)
    if kind == "meme":
        body = fun_zone.CreateMemeRequest(caption="A campus moment", isAnonymous=True)
        create = fun_zone.create_meme
        item_key = "meme"
    else:
        body = fun_zone.CreateCreativeRequest(kind="Photography", title="Campus", content="A campus moment", isAnonymous=True)
        create = fun_zone.create_creative_entry
        item_key = "entry"
    if outcome == "commit_failure":
        with pytest.raises(RuntimeError, match="commit failure"):
            create(body, auth, Database())
        assert events == []
        return
    result = create(body, auth, Database())
    assert result[item_key]["id"] == "synthetic-content-id"
    if outcome in ("held", "emit_failure"):
        assert events == [("commit",)]
        return
    own, public = events[1:]
    assert own[0] == "fun_zone:content_owned" and own[2] == ["user:synthetic-private-author-id"]
    assert own[1] == {"kind": kind, "id": "synthetic-content-id"}
    assert public[0] == "fun_zone:content_created" and public[2] == ["campus:global"]
    assert public[1]["item"] == result[item_key]
    assert "synthetic-private-author-id" not in str(public[1])
    assert public[1]["item"].get("author") is None
    assert "authorId" not in public[1]["item"]
