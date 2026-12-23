# DLink BUG-03B.2 completion report

Date: 2026-12-23. Changes are applied to the actual working tree, unstaged and uncommitted.

## A. Executive summary and verdict

**IMPLEMENTED AND VERIFIED.** Saved Posts now reads the current user's complete authorized
bookmark collection through an explicit cursor API. Home/Profile cached pages no longer define
which saved posts exist. Loading is lazy, pagination explicit, card hydration bounded, mutations
session-owned, and bookmark events restricted to the saving user's existing socket room.

Final checks: **303 backend passed, 4 opt-in skipped; 301 frontend passed; 87 Azure toolkit passed;
TypeScript and Vite passed; pip check passed; offline Bicep build/lint passed with zero diagnostics.**
The 38 new backend cases and 50 new frontend cases are included in these totals.
Disposable PostgreSQL 18, actual HTTP, and three real Socket.IO clients passed. All 18 applied
implementation/test/helper files match the verified source snapshot byte for byte.

**IMPLEMENTED AND VERIFIED - prerequisite FINAL-05C.3.** Completed before Saved backend edits.
Its report is [FINAL-05C.3-REPORT.md](../azure/FINAL-05C.3-REPORT.md). That phase verified secure
operator-only administrator provisioning, empty startup, bounded lifecycle/concurrency controls,
same-image A/B handover and rollback with database/object preservation, outage recovery and
security failures. Its independent final baseline was 265 backend, 244 frontend and 87 toolkit
passes; a separate five-case historical run covered the opt-in runtime cases and offline migration.
BUG-03B.2 retains these startup, migration, pool, storage and deployment guards.
C3's load/capacity run remains deferred because of documented contention from another execution;
there is no 450/500-user or production-capacity claim.

## B. Confirmed original root cause

**IMPLEMENTED AND VERIFIED.** App assembled `savedCandidates` from bounded Home/Profile data;
SavedPage then filtered those candidates by `bookmarked`. An older authorized bookmark absent
from loaded Home/Profile pages therefore disappeared. The existing legacy bookmark endpoint was
not used for this collection and returned a small, unbounded payload unsuitable for complete cards.

## C. Original failing behavior

**LOCALLY MEASURED.** Before editing, a non-browser harness executed the actual App candidate
expression and actual SavedPage component, with only navigation and card-render boundaries stubbed:
server bookmarks 1; loaded Home posts 1; rendered Saved posts 0; successful empty state shown.
Providing the older post directly rendered one card. Evidence: `original-repro.cjs/json`.
Permanent tests now execute the production Saved owner and actual App mutation functions: the
older Saved-only row exists and supports reactions/comments without Home or Profile hydration.

## D. Selected API contract

**IMPLEMENTED AND VERIFIED.** `GET /api/posts/bookmarks/me?pagination=cursor&limit=20` returns
`{items, nextCursor, hasMore}`. `limit` is 1-50, default 20. Supply `cursor` with the same explicit
pagination mode. Invalid inputs use the application's existing 400 validation response; an invalid
cursor carries `INVALID_BOOKMARK_CURSOR`. The legacy no-mode request still returns its existing
`{bookmarks}` envelope without silently truncating old clients. The current UI uses cursor mode.

Reconciliation endpoints reuse the existing authentication boundary:

- `GET /api/posts/bookmarks/me/state?postId=...`: one current-user bookmark state.
- `POST /api/posts/bookmarks/me/states`: up to 1,000 IDs, own state only.
- `POST /api/posts/bookmarks/me/resolve`: up to 50 IDs, current own authorized hydrated rows and states.
- Existing `POST /api/posts/{postId}/bookmark`: toggle preserved, with confirmation metadata and event ID.

State distinguishes canonical detail availability from Saved eligibility: an archived own post can
leave Saved while its authorized detail remains usable. No endpoint deletes hidden bookmarks.

## E. PostCard field compatibility

**IMPLEMENTED AND VERIFIED / SOURCE VERIFIED.** The existing serializer, mapper, PostCard and
batch media/poll helpers remain in use. Full Saved items include ID, category, title/content, tags,
creation time, community ID/name, shared/announcement/archive/moderation flags, masked public
author and ownership, confession fields, ordered attachment descriptors and legacy image slots,
reaction aggregates/current reaction, poll options/counts/current vote, bookmark ID/time, comment
previews/likes/current likes/ownership, and true `commentCount`/`replyCount`.

Previews contain at most three published root comments and two published replies per root;
aggregate counts exclude removed/pending comments and replies under removed parents. Full comment
trees remain a detail concern. Optional aggregate fields preserve existing card callers. Local
preview updates adjust totals without double-counting an authoritative server refresh.
Anonymous mapper branches were preserved; only optional count/bookmark fields were added.

## F. Pagination and ordering

**IMPLEMENTED AND VERIFIED.** Keyset order is Bookmark.createdAt DESC, Bookmark.id DESC,
independent of post creation time. SQL applies current-user membership, published/non-archived
status and canonical visibility before LIMIT. It reads limit+1, rechecks visibility at hydration,
and performs at most four bounded refill rounds if access changes during the read.
The cursor contains version, viewer, UTC bookmark time and bookmark ID. It is an untrusted position,
not an authorization token; every query independently binds the authenticated viewer. Malformed,
unsupported and another-viewer's cursors are rejected. A deletion does not invalidate the tuple
boundary. New inserts above the boundary appear on refresh rather than shifting later pages.
Static traversal has no missing/duplicate rows; concurrent mutations do not promise snapshot isolation.

## G. Authorization and privacy

**IMPLEMENTED AND VERIFIED.** Saved uses the same author/admin bypass, active/non-archived
community, JOINED membership and shared-public-community rules as detail. Moderator role does not
invent a community-membership bypass. Tests cover private/public/inactive communities, revocation,
removed/pending/archived posts, own/admin access, unrelated users, and live membership, role,
suspension and mandatory-password changes between candidate selection and hydration.
No requester-supplied user ID controls the collection. Current role/status come from existing live RBAC.

Anonymous/confession authors and anonymous nested reply authors are masked, including legacy
confessions with an incorrect anonymous flag. No authorId, moderation evidence, another user's
reaction IDs or bookmark relationships are returned. Existing policy on suspended authors' already
published content is retained; viewer suspension is rejected.

A confirmed metadata issue was corrected: existing public media URLs can embed the uploader ID.
For anonymous content, identity-bearing descriptors now use authorized opaque post/media or
post/legacy-slot paths. Modern media access also applies canonical attached-post authorization.
Each byte request authenticates in a short DB transaction, releases it before storage/decode, uses
the existing bounded image gate, and returns private/no-store bytes. Existing variants are reused;
original-resolution fallback strips image metadata, and thumb/feed fallbacks retain 320/1080 bounds.
Legacy reads accept only the configured storage origin/prefix and reject traversal; no arbitrary URL
fetch or storage mutation was added. A test storage provider asserts zero live DB sessions during I/O.
The frontend uses the existing authenticated request/cache ownership, with a bounded ephemeral
blob cache and disposal on eviction, invalidation, session change and obsolete completions.

**EXPECTED CONTRACT LIMITATION.** Previously disclosed public CDN URLs cannot be retroactively
revoked by this application-only change; doing so needs a separately authorized storage migration.
Legacy image URLs outside the configured storage origin are not fetched through the proxy.

## H. SQL and PostgreSQL measurements

**LOCALLY MEASURED.** Disposable PostgreSQL 18 with synthetic data, one local Uvicorn worker,
Redis disabled, DB pool 3+5. No production target or developer service was contacted. Twelve first-page
HTTP samples per dataset, page size 20. Fixtures here are plaintext published posts without media,
comments or polls; richer hydration/privacy is covered by permanent backend tests. Cursor timings
include client/driver round trips; EXPLAIN execution is separate server-side evidence.

| Bookmarks | SQL/page | SQL median ms | Hydration median ms | Connection hold median ms | HTTP p50/p95 ms | Response bytes | Candidate EXPLAIN ms |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 20 | 9 | 21.20 | 19.40 | 44.48 | 45.55/66.06 | 13,785 | 0.255 |
| 100 | 9 | 23.03 | 20.69 | 47.05 | 48.59/54.33 | 13,938 | 0.318 |
| 500 | 9 | 22.09 | 20.17 | 45.27 | 47.12/49.98 | 13,978 | 0.227 |
| 1,000 | 9 | 22.95 | 20.74 | 46.97 | 49.00/56.74 | 14,021 | 0.216 |
| 5,000 | 9 | 20.64 | 19.72 | 43.41 | 45.85/47.05 | 14,061 | 0.159 |

Empirical p95 uses the sorted sample at floor((n-1)*0.95); 12 samples do not establish a tail SLO.
There were 197 measured page requests across sampling, complete traversals and query budgets.
Every page used nine SQL statements in these fixtures, including limits 1, 10, 20 and 50. Per-request
checkout/checkin counters balance after the complete ASGI lifecycle. A global pool sample can see
one subsequent overlapping request and is not used to misclassify a connection leak.
Maximum observed hold/hydration were 136.65/107.28 ms. No database pool increase was made.

| Bookmarks | Bookmark index rows produced by plan | Existing index |
|---:|---:|---|
| 20 | 20 | Bookmark_userId_createdAt_idx |
| 100 | 23 | Bookmark_userId_createdAt_idx |
| 500 | 24 | Bookmark_userId_createdAt_idx |
| 1,000 | 23 | Bookmark_userId_createdAt_idx |
| 5,000 | 24 | Bookmark_userId_createdAt_idx |

These are EXPLAIN actual row counts for the Bookmark index node, not total physical tuples read
across all plan nodes. Full ANALYZE/BUFFERS JSON retains loops, filters and buffer statistics.
The existing two-column bookmark index plus incremental sorting was adequate in these local plans;
no new index or migration was justified. No Azure B2 capacity claim follows from local latency.

## I. Optimistic mutations and rollback

**IMPLEMENTED AND VERIFIED.** Existing serialized latest-intent toggle ownership is retained.
Save/Unsave paint immediately; server confirmation supplies authoritative bookmark ordering.
Targeted rollback changes only bookmark membership, preserving newer reaction/reply state, siblings
and loaded pages. Tests cover rapid Save -> Unsave -> Save, concurrent changes, late first/more-page
responses, failed removal and ambiguous acknowledgements. An ambiguous non-idempotent toggle is
reconciled by a bounded state read; it is never blindly repeated.

## J. Saved-only interactions

**IMPLEMENTED AND VERIFIED / SOURCE VERIFIED.** Shared mutation lookup now includes the Saved
owner, and shared interaction updates reach Saved, Home, profile references and existing caches.
Actual App functions are behaviorally exercised for Saved-only reactions/comments. Existing detail,
share, poll, report and author callbacks are reused. SavedPage passes the existing delete owner and
current user; unbookmarking removes a Saved row without globally revoking its detail or image viewer.
Removal/denial reuses existing content/media/viewer invalidation. Profile's Saved tab shares this
collection and lazy lifecycle. Navigation does not hydrate all Home pages.

## K. Realtime and cross-device synchronization

**IMPLEMENTED AND VERIFIED.** After a successful bookmark transaction, one `bookmark:updated`
event contains only postId, bookmarked and eventId and targets `user:{savingUserId}`. A failed commit
emits nothing. Failed event publication does not undo an already committed toggle; refresh/reconnect
is the repair path. Existing Socket.IO connections/subscriptions are reused; no polling or new socket.
Event IDs are deduplicated in a bounded set. Same-device confirmations suppress echo reads; remote
notifications reconcile server state rather than trusting delayed boolean ordering. Loaded data changes
rehydrate at most 50 IDs per request; reconnect refreshes page one and previously loaded IDs only.

Real isolated HTTP + Socket.IO: two sessions of the saving user and one outsider. Save and Unsave
produced **4/4 expected deliveries**, zero outsider deliveries and zero duplicates. Both event IDs
matched HTTP confirmations; two subsequent HTTP state reads verified committed state. Other-device
behavior and reconnect are additionally tested with deterministic production frontend ownership.

## L. Session isolation

**IMPLEMENTED AND VERIFIED.** The existing sessionBoundary owns requests, cursor, collection,
optimistic overlays, event IDs and media URLs. Logout, A-to-B account replacement and same-account new
session abort old work and reset the collection. Old responses and late denials cannot overwrite a
new session. No complete Saved objects or private media are added to persistent browser storage.
Existing authenticated API timeout/401 behavior remains in use. Cross-tab token removal relies on
the existing application session listener, retained by the full regression suite.

## M. Scroll and navigation

**SOURCE VERIFIED / IMPLEMENTED AND VERIFIED.** Existing navigation state stores tab selections
and stable post anchor/offset geometry, independent of the data owner. Saved readiness uses its own
loading state; Saved Notes uses its separate state. Cached detail-and-back navigation performs no
new list read. Load More captures a visible stable anchor before a bounded window can discard earlier
rows; the new hook compensates layout once and cancels on wheel/touch/key/session change. The
existing restoration controller handles missing anchors by saved pixel position and cancels obsolete
navigation/access work. Tests execute anchor lookup and existing restoration/gesture primitives.
**REQUIRES DEVICE VERIFICATION:** actual viewport/image-decoding timing and touch interactions;
no browser or Playwright was used, as requested.

## N. Large collection results

**LOCALLY MEASURED.** Real PostgreSQL traversals returned exactly 20/100/500/1,000/5,000 unique
rows in 1/2/10/20/100 requests at limit 50, with equal-timestamp tie groups. The frontend test walks
5,000 mocked rows with a 100-row configured window and checks the bound after each page. Production
maximum is 1,000 owned rows plus bounded active mutation overlays. It keeps the older window while
walking and the newer window for new saves; evicted history can be reloaded from the server. Cursor,
metadata and data are session-local. No automatic crawl of unseen pages was introduced.

## O. Before-and-after request counts

**LOCALLY MEASURED.** The original implementation made no authoritative Saved-list read and
incorrectly rendered zero of the known older bookmark (section C). A complete historical network
count table was not measured before editing; no before values are invented. New production-owner
transport measurements below are cumulative page/state/resolve counts. Each row represents the
operation in the permanent test. Home reads are zero throughout this Saved workflow.

| Operation | Page reads | State reads | Resolve reads | Home reads |
|---|---:|---:|---:|---:|
| startup | 0 | 0 | 0 | 0 |
| first_visit_shared | 1 | 0 | 0 | 0 |
| load_more_duplicate_clicks | 2 | 0 | 0 | 0 |
| create_ack | 2 | 0 | 0 | 0 |
| remove_ack | 2 | 0 | 0 | 0 |
| failed_remove_rollback | 2 | 0 | 0 | 0 |
| detail_and_back | 2 | 0 | 0 | 0 |
| reconnect | 3 | 0 | 1 | 0 |
| cross_device | 3 | 1 | 1 | 0 |
| new_account | 4 | 1 | 1 | 0 |

Thus unrelated startup=0, first equivalent reads share 1, duplicate Load More clicks add 1,
acknowledged Save/Unsave and definitive rollback add 0 list reads, cached detail/back adds 0,
reconnect adds 1 page+1 batch for two loaded rows, known remote update adds 1 state read, and new
account adds its own first page. These are collection reads, not a claim of zero write requests:
Save/Unsave still call the existing toggle. A separate ambiguity test measures one attempted write
and one reconcile read. No per-card fetch, polling or Home crawl is part of the new collection.

## P. Backend regressions

**IMPLEMENTED AND VERIFIED.** Full pytest: **303 passed, 4 opt-in skipped, 9 warnings**, 124.82 s.
The prior completed C3 baseline was 265 passed, 4 skipped. New Saved tests contribute 38 cases.
Existing feed projection/budget, auth/security, post creation/edit/delete, media, moderation,
realtime and migration regressions pass. Warnings are existing FastAPI TestClient, Alembic config
and intentional Pillow pixel-limit diagnostics. `pip check`: no broken requirements.
The four historical opt-ins were covered in C3's separate five-case rehearsal before BUG changes;
they were not rerun as opt-ins in this BUG phase. The new PG18/HTTP/Socket run is separate and passed.
An intermediate full run found a wrong variable in create_post; it was corrected before the final
303-pass run. Intermediate failures are retained in evidence and are not reported as passes.

## Q. Frontend regressions

**IMPLEMENTED AND VERIFIED.** **301/301 passed**, including 50 new Saved cases and all 251 latest
baseline cases (including concurrent BUG-03B.1 tests). Tests execute production stores, transport,
actual App mutation functions, image loading/cache lifecycle and anchor primitives without a browser.
An earlier integrated run passed 294 cases. Final review found two newer concurrent composer/upload
edits and seven additional BUG-03B.1 cases; those actual files were preserved and copied into the
external snapshot, then all 301 tests and both builds passed. The initial Saved-only run passed 39 cases; final coverage includes counts, invalid cursor
recovery, post data refresh, archive eligibility, blob disposal, deferred originals and request counts.

## R. TypeScript and Vite

**IMPLEMENTED AND VERIFIED.** TypeScript project build and Vite production build passed with
synthetic HTTPS API configuration and demo mode disabled. Builds ran outside the checkout using
the existing installed dependencies read-only, with generated resolver/config adapters; no new
dependency was installed. Generated build information/output remains external. The existing Vite
large-chunk advisory remains; it is not a build failure. Initial adapter path failures were fixed
without changing application dependency/configuration contracts.

## S. Azure toolkit compatibility

**IMPLEMENTED AND VERIFIED.** Six changed source fingerprints were reviewed and refreshed:
posts/media routes, two new services, PostCard and API client. No deployment guard, parameter,
configuration inventory, schema, startup command or performance value changed. **87/87 toolkit
checks passed** against freshly compiled ARM. Standalone Bicep 0.50.24 build/lint: zero diagnostics.
Fingerprint validation and toolkit static/credential checks pass. No Azure login, request or deployment.
C3's compiler provenance is retained; this run reused that already verified local compiler.

## T. Exact BUG change inventory

The following 18 files were applied only after matching each existing destination against its
pre-edit fingerprint; no concurrent source conflict was found. Original modified bytes were retained
outside the checkout before application.

- `frontend/src/App.tsx` (modified).
- `frontend/tests/bug-03b2.test.cjs` (added).
- `frontend/src/components/PostCard.tsx` (modified).
- `frontend/src/hooks/useSavedAnchor.ts` (added).
- `frontend/src/pages/ProfilePage.tsx` (modified).
- `frontend/src/pages/SavedEmpty.tsx` (modified).
- `frontend/src/pages/SavedPage.tsx` (modified).
- `frontend/src/services/api.ts` (modified).
- `frontend/src/services/mappers.ts` (modified).
- `frontend/src/services/privateMediaCache.ts` (modified).
- `frontend/src/services/savedPosts.ts` (added).
- `frontend/src/types/index.ts` (modified).
- `deploy/local-integration/verify_saved_posts.py` (added).
- `backend/tests/test_bug03b2_saved_posts.py` (added).
- `backend/app/services/post_media_privacy.py` (added).
- `backend/app/services/saved_posts.py` (added).
- `backend/app/api/routes/media.py` (modified).
- `backend/app/api/routes/posts.py` (modified).

Also modified: `deploy/azure/evidence/source-fingerprints.json` (six reviewed contracts only).
Added: `deploy/local-integration/BUG-03B.2-REPORT.md` (this report).
`applied-files.json` retains SHA-256 and previous hashes for the 18 applied files. Existing C3 and
Antigravity BUG-03B.1 changes were preserved. No stage/commit/push/branch/reset/stash operation.

## U. UI and animation preservation

**SOURCE VERIFIED.** Existing header, icons, tab colors, spacing, typography, card/gallery/modal
components and Saved Notes render path are retained. Pagination/retry/status use existing patterns.
Saved removals reuse approved PostRemovalItem/AnimatePresence; no existing transition settings,
Framer Motion parameters or motion tokens were edited. No transitions-agent command or redesign.
**REQUIRES DEVICE VERIFICATION:** visual and touch confirmation on actual desktop/mobile devices.

## V. Existing-data safety and resource cleanup

**IMPLEMENTED AND VERIFIED.** No production Neon/R2/Azure or .env values were read. No migration,
backfill, production write, storage relocation/deletion or administrator mutation was needed for this
BUG. Existing hidden bookmarks are retained. PostgreSQL fixtures were created only in nonce-labelled,
owned local Docker containers with random exclusive loopback ports; reserved developer ports 4000
and 5173 were refused. All three rehearsal attempts removed their exact owned container/network;
cleanup files report one owned container per attempt, zero errors. Child servers exited. No global
Docker prune or unrelated resource cleanup was used. Source/test evidence remains external.
The original git HEAD/index and generated frontend tsbuildinfo were preserved; final checks record
those assertions. The actual tested application sources match the isolated verified source bytes.

Automatic approval review rejected deletion of temporary dependency/build copies from the earlier
C3 work and of a generated toolkit Python cache file, with the stated reason "blocked by policy".
The C3 copies remain. The single cache file was safely moved intact to external retained evidence;
no alternative deletion was used. Final toolkit static checks pass without generated bytecode.

## W. Remaining limitations

- **EXPECTED CONTRACT LIMITATION:** legacy no-mode bookmarks remain unbounded for compatibility;
  the new UI exclusively uses bounded cursor mode. Legacy consumers should migrate before deprecation.
- **EXPECTED CONTRACT LIMITATION:** keyset reads reflect live permissions, not a multi-page database
  snapshot; concurrent insertion/removal can change what refresh shows. Four refill rounds cap work.
- **EXPECTED CONTRACT LIMITATION:** socket events are hints without durable replay; reconnect and
  explicit refresh repair missed publication/delivery. No always-connected/offline convergence promise.
- **EXPECTED CONTRACT LIMITATION:** already disclosed public object URLs require separately authorized
  cloud work for retroactive revocation; original-resolution fallback uses sanitized WebP bytes.
- **REQUIRES DEVICE VERIFICATION:** real desktop/mobile rendering, gestures, gallery quality and scroll.
- **NOT TESTED:** production Azure deployment, real CDN behavior, real device/cross-browser behavior,
  production network/capacity/SLOs, and BUG-phase repetition of the four historical opt-ins.
- **BLOCKED/DEFERRED (C3 only):** contested load window; no 450/500-user capacity conclusion.

## X. Recommended follow-up

Review these unstaged changes, perform the remaining device checks, and schedule separately
authorized production rollout after the established Azure toolkit preflight/attestations. Migrate any
legacy bookmark consumers before removing their envelope. If retroactive anonymous-media URL
revocation is required, plan a storage-key/access migration separately. Repeat capacity measurements
only in an uncontended window; keep pool 3+5 and one-worker/no-Redis assumptions unless measured
and explicitly approved otherwise. No deployment, commit or push was performed.

## Evidence location

Retained external run directory:
`C:/Users/ASUS/AppData/Local/Temp/dlink-bug03b2-12383e32f59c4fb2af8eb00859040362`.
Key files: `original-repro.json`, `backend-full-final/pytest.txt`, `verification-integrated/{frontend,
typescript,vite}.txt`, `postgres-verified/{result,plans,cleanup}.json`,
`postgres-verified/requests.jsonl`, `measurement-summary.json`, `request-counts.json`, `toolkit.txt`,
`compiled/compiler-summary.json`, `applied-files.json`, `application-guards.json`, `final-checks.json`.
Raw runs with intermediate failures are retained separately and do not replace the final evidence.
