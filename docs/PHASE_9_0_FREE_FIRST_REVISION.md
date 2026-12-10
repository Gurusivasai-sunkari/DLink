# DLink — Phase 9.0 Free-First Infrastructure Strategy Revision

## 1. Purpose
This revision replaces the premature paid-by-default Phase 9.0 baseline (Render Standard + Neon Launch + paid Redis) with a **Free-First, spend-only-when-needed** architecture for DLink (6,000–8,000 registered member target).

## 2. Services That Can Safely Remain ₹0 vs. Services That Eventually Require Payment

| Layer | Free Option & Actual Limits | Can It Stay ₹0? | When Payment Becomes Technically Necessary |
|---|---|---|---|
| **Frontend** | **Cloudflare Pages Free**: ₹0, **unlimited static bandwidth**, 500 builds/mo, 1 concurrent build. | **Yes (Dev, Staging & Production)** | Only if team exceeds 500 builds/month. |
| **Media Storage** | **Cloudflare R2 Free**: ₹0, **10 GB storage**, 1M Class A writes/mo, 10M Class B reads/mo, **unlimited egress**. | **Yes (Dev, Staging & Early Launch)** | When stored campus images exceed 10 GB ($0.015/GB-mo) or >10M reads/mo. |
| **Database** | **Neon Free**: ₹0, 100 CU-hrs/mo, 1 GB/project, 6-hr history, 5-min scale-to-zero. (**Supabase Free**: 500 MB DB, pauses after 7 days idle, no backups). | **Yes for Dev/Staging**; **Conditional for Launch** | When active DB compute exceeds 100 CU-hrs/mo (~3.3 hrs/day at 1 CU), DB exceeds 1 GB, or 7-day PITR backups are required (**Neon Launch PAYG**). |
| **Backend + Socket.IO** | **Render Free**: ₹0, 750 hrs/mo, 512 MB RAM, WebSockets supported, **sleeps after 15 min idle (~60s cold start)**. (**Koyeb Free**: 512 MB, 0.1 vCPU, 1 hr sleep, card hold). | **Yes for Staging**; **Not ideal for public launch** | For public launch, sleeping 60s cold starts break Socket.IO and user UX, and Pillow image processing can hit 512 MB RAM limits -> upgrade to **Render Starter ($7/mo ≈ ₹595/mo)** first, and **Standard ($25/mo ≈ ₹2,125/mo)** only if RAM/CPU saturates. |
| **Redis / Coordination** | **In-memory single instance** (₹0, already built into DLink) or **Upstash Free** (250 MB, 500K cmds/mo, 10 GB bandwidth). | **Yes for Dev, Staging & 1-Worker Launch** | Only when scaling to **2+ backend instances** (requires Redis for Socket.IO `AsyncRedisManager` & shared rate limits). |

## 3. Cost Summary Across Stages (₹85/USD Estimate)
- **Development Setup:** **₹0 / month** (Local Vite + FastAPI + SQLite/local PostgreSQL + local Redis if needed).
- **Staging Setup:** **₹0 / month** (Cloudflare Pages Free + Render Free + Neon Free + R2 Free + single-instance in-memory rate limiter/Socket.IO).
- **Lowest Realistic Public Launch:** **~₹595 / month** (`$7/mo` Render Starter always-on backend + Cloudflare Pages ₹0 + Neon Free ₹0 + R2 Free ₹0 + single-instance Socket.IO/rate limit).
- **When Usage Exceeds Free Limits (6k–8k active campus traffic):** **~₹1,020 – ₹1,870 / month** (Render Starter `$7` + Neon Launch PAYG `~$5–$15`), or **~₹2,975 – ₹3,825 / month** if Pillow/traffic requires Render Standard (`$25/mo`, 2 GB RAM).

## 4. Cheapest Practical Architecture & Honest Limitations
**Cheapest Practical Launch Stack:** **Cloudflare Pages (₹0) + Render Starter ($7/mo ≈ ₹595/mo) + Neon Free (₹0, moving to PAYG only if >100 CU-hrs/mo) + Cloudflare R2 Free (₹0) + Single-Instance In-Memory Socket.IO/Rate Limiter (₹0).**

**Key Limitations to Accept at ₹595/mo:**
1. **512 MB RAM on Render Starter:** Concurrent Pillow image uploads (`Image.MAX_IMAGE_PIXELS = 40M`) must stay rate-limited/small or RAM can OOM; monitor memory before upgrading to 2 GB.
2. **Neon Free 6-hour PITR & 5-minute scale-to-zero:** First query after 5 min idle has a ~1–2s wake-up delay, and automated restore history is only 6 hours (supplement with periodic `pg_dump` exports).
3. **Single Backend Worker:** In-memory rate limiting and Socket.IO rooms require running 1 backend instance until Upstash Redis is enabled.
