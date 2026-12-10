# DLink — Phase 8.4 Privacy Audit

## 1. Anonymous Posting, Comments, Doubts & Chat Privacy
- **Posts, Comments & Replies (`backend/app/api/routes/posts.py`):** When `isAnonymous=True`, student-facing feed and comment serializers return `author: None` and omit `authorId` / `realAuthorId`.
- **Study Hub (`backend/app/api/routes/study.py`):** Anonymous doubts and doubt answers return `author: None` when `isAnonymous=True`.
- **Community Chat (`backend/app/api/routes/communities.py` & `socketio_server.py`):** Both REST `list_community_messages` and Socket.IO `community:message` broadcasts emit `author: None` when `isAnonymous=True` and `"Anonymous Student"` for anonymous `replyTo` previews.
- **Fun Zone (`backend/app/api/routes/fun_zone.py`):** Anonymous QOTD responses, memes, and creative entries return `"Anonymous Student"` / `author: None` without exposing underlying user IDs.
- **Automated Verification:** `test_anonymous_identity_and_pii_never_exposed_in_student_apis` in `tests/test_phase8_4_security.py` verified that `authorId`, `collegeEmail`, `registrationNumber`, `officialName`, and `dateOfBirth` are completely absent from ordinary student feed and doubt responses.

## 2. Sensitive Student PII Protection
- **Fields Audited:** `email` (Google email), `collegeEmail`, `registrationNumber`, `officialName`, `dateOfBirth`.
- **Where Exposed:**
  - `GET /api/auth/me` & `POST /api/auth/onboarding` (`backend/app/api/routes/auth.py`): Returned only to the authenticated owner of the account.
  - `GET /api/admin/students` (`backend/app/api/routes/admin.py`): Restricted to `STAFF_ROLES` (`MODERATOR`, `ADMIN`, `SUPER_ADMIN`) for legitimate safety/institutional cross-checking.
  - `PATCH /api/users/me` (`backend/app/api/routes/users.py`): Only accepts public/preference fields (`displayName`, `department`, `semester`, `year`, `bio`, `interests`, `skills`, `defaultAnonymous`, `discoverable`); protected identity and RBAC fields cannot be modified or escalated.
- **Admin Moderation Evidence (`backend/app/api/routes/admin.py`):** `_visible_author_id` restricts anonymous author visibility in moderation queues to authorized staff roles.
