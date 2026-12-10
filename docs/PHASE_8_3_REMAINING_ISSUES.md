# DLink — Phase 8.3 Remaining Issues & External Dependencies

## Remaining Issues
1. **Missing `favicon.ico` (Low / Cosmetic):**
   - Browser console logged `1` 404 error for `/favicon.ico` on `http://localhost:5174`. Adding a `favicon.ico` or `<link rel="icon">` in `DLink/frontend/index.html` will eliminate this console message.
2. **Real Google OAuth Flow (`Blocked by external credentials`):**
   - `VITE_GOOGLE_CLIENT_ID` and backend `GOOGLE_CLIENT_ID` are intentionally unset in local QA; the login modal correctly displays the missing-configuration notice and blocks fake authentication. Full end-to-end Google Sign-In + first-time student onboarding requires real OAuth credentials during infrastructure setup.
3. **Production Infrastructure (`Blocked by external credentials`):**
   - Managed PostgreSQL and Cloudflare R2 presigned uploads require production environment variables and credentials in a later deployment phase.
