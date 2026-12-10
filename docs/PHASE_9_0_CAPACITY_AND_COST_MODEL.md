# DLink — Phase 9.0 Capacity & Cost Model (6,000–8,000 Registered Members)

> **Planning Disclaimer:** These are engineering capacity and cost estimates (~₹85/USD) for 6,000–8,000 registered campus members. Actual production capacity must be validated via staging load tests before launch.

## 1. Traffic & Resource Scenarios
| Metric | Conservative | Expected Campus Usage | High-Traffic Peak (Fests / Exams) |
|---|---|---|---|
| **Registered Members** | 6,000 | 7,000 | 8,000 |
| **Daily Active Users (DAU)** | 900 (15%) | 2,100 (30%) | 3,600 (45%) |
| **Peak Concurrent Users** | 60–90 | 180–250 | 450–600 |
| **Socket.IO Realtime Connections** | 40–60 | 120–180 | 350–500 |
| **API Requests / sec (Peak)** | 8–15 req/s | 25–45 req/s | 75–120 req/s |
| **DB Connections Needed** | 5–10 (pooled) | 10–15 (pooled) | 20–30 (pooled across 2 workers) |
| **Media Storage (Monthly Growth)** | ~5 GB | ~12 GB | ~25 GB |
| **Media Monthly Egress** | ~30 GB | ~90 GB | ~250 GB |

## 2. Free-First Monthly Cost Breakdown (₹85/USD Estimate)

| Component | Dev (Local) | Staging (₹0) | Lowest Realistic Launch | Growth (Exceeds Free Limits) |
|---|---|---|---|---|
| **Cloudflare Pages** (Frontend) | ₹0 (Local Vite) | ₹0 (Free) | ₹0 (Free) | ₹0 (Free) |
| **Render Web Service** (Backend) | ₹0 (Local Uvicorn) | ₹0 (Free, 15m sleep) | **₹595 ($7 Starter, always-on)** | ₹595–₹2,125 ($7 Starter → $25 Standard) |
| **PostgreSQL** | ₹0 (SQLite / Local PG) | ₹0 (Neon Free) | **₹0 (Neon Free ≤100 CU-hrs)** | ₹425–₹1,275 (Neon Launch PAYG) |
| **Cloudflare R2** (Media) | ₹0 (`provider=none`) | ₹0 (Free ≤10 GB) | **₹0 (Free ≤10 GB, $0 egress)** | ₹0–₹255 ($0–$3) |
| **Redis** (Coordination) | ₹0 (In-memory / Local) | ₹0 (In-memory) | **₹0 (In-memory 1 worker)** | ₹0–₹425 (Upstash Free → PAYG) |
| **Total Estimated Monthly Cost (INR)** | **₹0 / mo** | **₹0 / mo** | **~₹595 / mo** | **~₹1,020 – ₹4,080 / mo** |

### Why Cloudflare R2 Matters Here
At **250 GB/month** media egress in peak campus periods, AWS S3 / CloudFront overage (~$0.09/GB) would add ~**₹1,900/month** in egress alone, whereas Cloudflare R2 egress is **₹0**.
