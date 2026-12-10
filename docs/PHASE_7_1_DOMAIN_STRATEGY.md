# DLink — Phase 7.1: Custom Domain Strategy

**Date:** 2026-12-10  
**Policy Note:** DLink is an independent student platform. Do **not** register or imply official SRM University-AP ownership or endorsement.

---

## 1. Registrar Comparison: Vercel vs. Independent Registrar

| Factor | Buying Through Vercel | Independent Registrar (Cloudflare Registrar / Namecheap / Porkbun) |
|---|---|---|
| **Pricing** | Standard retail markup on renewals | **Cloudflare Registrar:** At-cost wholesale pricing (no markup); **Porkbun:** Low transparent pricing |
| **WHOIS Privacy** | Included for supported TLDs | Free WHOIS privacy included on Cloudflare / Porkbun / Namecheap |
| **Portability & Lock-in** | Tied to Vercel account billing | Full independent ownership; easy DNS/hosting changes without touching registrar |
| **DNS Speed & R2 Integration** | Uses Vercel DNS | **Cloudflare DNS** integrates seamlessly with Cloudflare R2 custom media domains (`cdn.<domain>`) + edge caching |

**Recommendation:** Register the domain via an **independent registrar** (**Cloudflare Registrar** or **Porkbun**) and manage DNS on **Cloudflare DNS** (free DNS + edge TLS/CDN for R2 media).

---

## 2. Domain Extension Comparison (`.com`, `.in`, `.app`, `.social`)

*Indicative pricing in INR (approximate; varies with USD/INR rate and registrar promos, plus 18% GST where applicable):*

| Extension | Typical Year-1 Registration | Typical Annual Renewal | Notes for DLink |
|---|---|---|---|
| **`.com`** | ~₹900 – ₹1,100 | ~₹1,050 – ₹1,300 | Most universally recognized and trusted; best if short name is available |
| **`.in`** | ~₹450 – ₹650 | ~₹600 – ₹800 | Strong India-first identity, lowest renewal cost |
| **`.app`** | ~₹1,200 – ₹1,500 | ~₹1,300 – ₹1,700 | HSTS-preloaded (HTTPS mandatory by browsers); great fit for web apps |
| **`.social`** | ~₹2,200 – ₹3,000 | ~₹2,600 – ₹3,500 | Descriptive for a community platform, higher annual renewal |

---

## 3. Recommended Subdomain Architecture

Using `<domain>` as an example placeholder (do not purchase until availability is checked):

| Hostname | Target Service | Purpose |
|---|---|---|
| `<domain>` & `www.<domain>` | Frontend Host (Cloudflare Pages / Vercel) | Public Landing Page & React SPA (`CNAME` / `A` record) |
| `api.<domain>` | Backend Host (Render / Railway) | FastAPI REST API + Socket.IO WebSockets (`CNAME` to Render/Railway custom domain) |
| `cdn.<domain>` | Cloudflare R2 Public Bucket | Cached image/PDF delivery (`_thumb.webp`, `_feed.webp`) with zero egress fees |

---

## 4. HTTPS, DNS & Auth Alignment

- All three hostnames must use **HTTPS** (`Full (strict)` SSL mode if proxied through Cloudflare).
- Set backend `FRONTEND_URL=https://<domain>` and frontend `VITE_API_URL=https://api.<domain>` and `VITE_MEDIA_HOSTS=cdn.<domain>`.
- Add `https://<domain>` to Google Cloud OAuth Authorized JavaScript Origins.
- Configure R2 bucket CORS to allow `PUT` and `GET` exclusively from `https://<domain>`.
