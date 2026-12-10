# DLink — Phase 8.7 Deferred Risks & Operational Notes

| # | Risk / Limitation | Classification | Impact | Mitigation / Next Phase Action |
|---|---|---|---|---|
| 1 | Live PostgreSQL execution not yet tested | **VERIFIED WITH LIMITATIONS** | Offline PostgreSQL DDL (`--sql`) and SQLite upgrades passed, but live PostgreSQL runtime behavior (indexes, pooling, concurrent writes) is unverified until provisioned. | Run `alembic upgrade head` and staging smoke tests against managed PostgreSQL. |
| 2 | Real Google OAuth & Cloudflare R2 unconfigured | **NOT VERIFIED** | Real student Google Sign-In and R2 presigned image uploads cannot execute end-to-end without external credentials. | Configure `GOOGLE_CLIENT_ID`, `VITE_GOOGLE_CLIENT_ID`, and R2 credentials in staging/production. |
| 3 | Single-instance in-memory rate limiter & Socket.IO | **VERIFIED WITH LIMITATIONS** | `SlidingWindowRateLimiter` and Socket.IO room state are process-local; horizontal scaling across multiple workers will not share limits/rooms. | Introduce Redis adapter and Redis-backed rate limiting before multi-instance deployment. |
| 4 | Vite main bundle > 500 kB (`720.67 kB`) & missing `/favicon.ico` | **VERIFIED WITH LIMITATIONS** | Non-blocking bundle-size advisory and 1 `/favicon.ico` 404 console message. | Optional code-splitting (`manualChunks`) and adding a favicon asset. |
| 5 | Client-local `blockedAuthors` & `Clear All` notifications | **VERIFIED WITH LIMITATIONS** | Stored in browser state rather than database tables. | Acceptable for V1; move to DB tables if cross-device sync is needed in V2. |
| 6 | Phase 8.5 Moderation Appeals form browser submit | **VERIFIED WITH LIMITATIONS** | `Settings` page rendering passed in Chrome and `POST /api/users/appeals` passed in `pytest`, but live browser form submission was not scripted in Playwright. | Include an appeal submit step in staging E2E verification. |
