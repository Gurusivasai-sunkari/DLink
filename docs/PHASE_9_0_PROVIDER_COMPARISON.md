# DLink — Phase 9.0 Provider Comparison & AWS Evaluation

> **Pricing Note:** Published base rates below reflect current official provider pricing; usage-based totals and INR conversions (~₹85/USD) are planning estimates.

## 1. Frontend Hosting
| Provider | Pricing | Bandwidth / Limits | SPA Routing & DX | Verdict |
|---|---|---|---|---|
| **Cloudflare Pages** | **$0/mo** (static assets) | **Unlimited** static bandwidth & requests; 500 builds/mo free | Automatic `/* -> /index.html` SPA fallback when no `_redirects` overrides; global + India PoPs | **Recommended** |
| **Vercel** | $0 Hobby (non-commercial) / **$20/mo** Pro per seat | 1 TB transfer on Pro ($20 credit included) | Requires `vercel.json` rewrite for SPA routes | Good alternative, higher team cost |

## 2. Backend Hosting (FastAPI + Socket.IO WebSockets)
| Provider | Free Tier & Limits | Paid Step-Up | WebSockets / Ops | Verdict |
|---|---|---|---|---|
| **Render** | **Free (`$0`)**: 750 hrs/mo, 512 MB RAM, **sleeps after 15 min idle (~60s cold start)**, no card required | **Starter (`$7/mo`)** always-on 512 MB; **Standard (`$25/mo`)** 2 GB RAM | Native WebSockets, Singapore region | **Recommended (Free for Staging, Starter $7/mo for Launch)** |
| **Koyeb** | **Free (`$0`)**: 512 MB RAM, 0.1 vCPU, sleeps after 1 hr idle (~1–5s wake), EU/US only, card hold | Starter ~$5.50+/mo | Native WebSockets, no India/SG free region | Good backup for staging |
| **Fly.io** | **Free (`$0`)**: $5/mo credit (requires card), 256 MB `shared-cpu-1x` | PAYG per second | Native WebSockets, Singapore region | 256 MB RAM is tight for Pillow |
| **Railway** | Trial only (no permanent free compute) | $5/mo Hobby + usage | Native WebSockets | Not ₹0 for staging |

## 3. Managed PostgreSQL
| Provider | Free Tier & Limits | Paid Step-Up | Pooling & Backups | Verdict |
|---|---|---|---|---|
| **Neon PostgreSQL** | **Free (`$0`)**: 100 CU-hrs/mo, 1 GB/project, 5-min scale-to-zero, 6-hr history | **Launch PAYG** ($0.106/CU-hr + $0.35/GB-mo) | Built-in PgBouncer pooler + `DIRECT_URL` | **Recommended (Free first, PAYG only when exceeded)** |
| **Supabase PostgreSQL** | **Free (`$0`)**: 500 MB DB, 5 GB egress, **pauses after 7 days inactivity**, no backups | **$25/mo** Pro | Supavisor pooler | Higher jump to Pro ($25/mo) |

## 4. Media Storage & Realtime Coordination
- **Media Storage:** **Cloudflare R2** (**10 GB free**, $0.015/GB-mo Standard, **$0.00 egress**) vs AWS S3 (~$0.025/GB-mo + ~$0.09–$0.109/GB internet egress). R2 saves substantial bandwidth cost on campus image feeds.
- **Redis (Socket.IO Adapter + Rate Limiting):** **Upstash Redis** (**$0** Free 500K cmds/mo; PAYG $0.20 per 100K cmds with budget cap) — serverless, zero idle ops.

## 5. Should We Go Through AWS Instead?
**Recommendation: Do NOT start on AWS for V1 launch; use Cloudflare Pages + Render + Neon + R2 + Upstash.**

| Factor | Recommended Managed Stack (Render + Neon + R2 + CF Pages) | AWS Stack (Mumbai `ap-south-1`: ECS Fargate/EC2 + ALB + RDS `db.t4g.micro` + S3 + CloudFront + ElastiCache) |
|---|---|---|
| **WebSocket / Socket.IO Fit** | Native on Render Web Service out of the box. | **AWS App Runner does NOT support WebSockets**; requires ECS Fargate + Application Load Balancer (ALB) or EC2 + Nginx. |
| **Baseline Monthly Cost** | **~₹1,800–₹4,200/mo** (Starter/Standard + Neon Launch + R2 free tier). | **~₹4,450–₹6,250+/mo** (including 18% India GST) before adding ALB (~$16–$22/mo) & ElastiCache (~$12/mo), pushing real Socket.IO + Redis AWS cost to **~₹6,500–₹9,000+/mo**. |
| **Operational Complexity** | Low: git-push deploys, automatic TLS, built-in pooling & branching. | High: VPCs, subnets, security groups, IAM roles, ALB target groups, RDS parameter groups, NAT/egress charges. |
| **When AWS Makes Sense** | V1 launch (6,000–8,000 members) & rapid iteration. | Future institutional hosting, AWS Activate credits ($1,000+), or strict Mumbai data-residency mandates. |
