# DLink — Phase 9.1 Free-Tier Compatibility Assessment

| Layer | Free-Tier Target | Compatibility Status | Constraints & Mitigations |
|---|---|---|---|
| **Frontend (`Cloudflare Pages Free`)** | ₹0/mo, unlimited static bandwidth | **VERIFIED** | Entry JS chunk reduced to `317.13 kB`; `framer-motion` (`165.36 kB`) only loads on Landing/animations. Configure SPA rewrite (`/* -> /index.html`). |
| **Backend (`Render Free` Staging / `Starter` Launch)** | 512 MB RAM, 1 worker | **VERIFIED WITH LIMITATIONS** | `Image.MAX_IMAGE_PIXELS = 25_000_000` + sequential `feed -> thumb` resizing reduces peak Pillow RAM. Still **LIMITATION**: live 512 MB RAM RSS under concurrent uploads has not been load-tested yet; run 1 Uvicorn worker only (`--workers 1`). |
| **Database (`Neon Free`)** | 100 CU-hrs/mo, 1 GB storage, 5-min scale-to-zero | **VERIFIED WITH LIMITATIONS** | `DB_POOL_SIZE=5`, `DB_MAX_OVERFLOW=10`, `pool_recycle=300`, `pool_timeout=15`, `pool_pre_ping=True` recover cleanly from scale-to-zero. Exceeding 100 CU-hrs/mo or 1 GB requires Neon Launch PAYG. |
| **Media (`Cloudflare R2 Free`)** | 10 GB storage, 1M Class A, 10M Class B, $0 egress | **BLOCKED (External Creds)** | Adapter code verified via mocks (`test_api_and_db.py`); live bucket tests await R2 credentials. |
| **Realtime & Rate Limiting (Single Instance)** | ₹0 in-memory | **VERIFIED** | `sio` and `SlidingWindowRateLimiter` work cleanly on 1 worker; **DEFERRED**: Redis adapter & Redis rate limiter until scaling to 2+ workers. |
