# DLink — Phase 7.1: Infrastructure Cost Estimate (INR)

**Date:** 2026-12-10  
**Exchange Assumption:** ~₹85 / USD (indicative only; excludes 18% Indian GST / forex card markup where applicable).

---

## 1. Monthly Cost Breakdown by Scale

### Scenario A — Initial 8,000-Member Launch (Recommended Baseline)
*Target: 2,000–3,600 DAU, ~250–400 peak concurrent users, 1 always-on backend instance + managed Postgres + R2.*

| Component | Recommended Plan | Fixed / Month (INR) | Variable Usage (INR) | Notes |
|---|---|---|---|---|
| **Frontend Hosting** | Cloudflare Pages (Free) *or* Vercel Pro (\$20) | ₹0 (CF Pages) / ₹1,700 (Vercel Pro) | ₹0 | CF Pages gives unlimited bandwidth; Vercel Hobby is non-commercial only |
| **Backend + Socket.IO** | Render Standard (2 GB RAM, 1 CPU, \$25/mo) | ~₹2,125 | ₹0 | Always-on, persistent WebSockets, handles ~35 RPS |
| **PostgreSQL** | Neon Launch (usage-based, ~\$19/mo baseline) | ~₹1,615 | ₹0 – ₹400 | Includes PgBouncer, compute + storage, automated backups |
| **Media Storage (R2)** | Cloudflare R2 (10 GB free, \$0.015/GB-mo) | ₹0 | ₹150 – ₹350 | ~20–30 GB stored, **₹0 egress** |
| **Domain Renewal (amortized)** | `.in` / `.com` / `.app` (~₹700–₹1,500/yr) | ~₹60 – ₹125 | ₹0 | Paid annually at registrar |
| **Monitoring & Alerts** | BetterStack / UptimeRobot Free + Sentry Free | ₹0 | ₹0 | `/api/health` 1–5 min uptime checks |
| **Estimated Total** | **CF Pages + Render Std + Neon Launch + R2** | **~₹3,800** | **~₹150 – ₹750** | **~₹3,950 – ₹4,550 / month** *(or ~₹5,650–₹6,250 with Vercel Pro)* |

---

### Scenario B — High-Traffic Peak (Campus Fests, Exams, Results)
*Target: 5,600 DAU, ~600–900 peak concurrent users, ~45–85 RPS.*

| Component | Scaled Plan | Estimated Monthly Cost (INR) |
|---|---|---|
| **Frontend** | Cloudflare Pages (₹0) or Vercel Pro (~₹1,700) | ₹0 – ₹1,700 |
| **Backend (2× instances)** | 2× Render Standard (\$50/mo) | ~₹4,250 |
| **Managed Redis** | Render Key Value / Upstash Redis (\$10–\$15/mo) | ~₹850 – ₹1,275 |
| **PostgreSQL** | Neon Launch / Scale (higher compute + storage) | ~₹2,500 – ₹4,000 |
| **Cloudflare R2** | ~50–80 GB storage + Class A/B ops (zero egress) | ~₹350 – ₹700 |
| **Estimated Total** | | **~₹8,000 – ₹11,900 / month** |

---

### Scenario C — Growing Beyond 8,000 Members (15,000+ Members / Multi-Campus)
*Requires dedicated background worker for Pillow/moderation, Redis Socket.IO adapter + feed caching, and larger DB.*

| Component | Scaled Plan | Estimated Monthly Cost (INR) |
|---|---|---|
| **Frontend** | Cloudflare Pages / Vercel Pro | ₹0 – ₹1,700 |
| **Backend + Worker** | 2–3× Render Standard/Pro + 1× Background Worker | ~₹6,400 – ₹10,000 |
| **Managed Redis** | Dedicated Redis (256 MB – 1 GB) | ~₹1,275 – ₹2,500 |
| **PostgreSQL** | Neon Scale / Dedicated RDS (~4+ vCPU / PITR) | ~₹5,500 – ₹9,000 |
| **Cloudflare R2 + Sentry** | 150+ GB R2 + Sentry Team (\$26/mo) | ~₹2,500 – ₹3,500 |
| **Estimated Total** | | **~₹15,700 – ₹26,700 / month** |

---

## 2. Taxes & Variable Charges Note
- Indian cross-border SaaS/cloud purchases typically incur **18% GST** (or reverse-charge GST if registered) plus **1–3.5% bank forex markup** on USD-billed services (Render, Neon, Vercel, Cloudflare).
- Factor an additional **~20%** buffer on USD-denominated monthly totals for final INR billing.
