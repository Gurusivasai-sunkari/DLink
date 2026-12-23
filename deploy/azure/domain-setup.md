# Generated hosts now, custom hosts later

Use actual Azure `defaultHostName` output rather than guessing the app hostname suffix. Begin with
`https://<actual-azure-generated-host>` and `https://<project>.pages.dev`. No domain ownership is assumed.
`example.in`, `api.example.in` and `media.example.in` below are placeholders only.
`customApiHostname` in parameters is an inventory tag, not a DNS record, binding or TLS certificate.

| Change | Required action | Frontend rebuild? |
|---|---|---|
| Frontend origin → https://example.in | Backend FRONTEND_URL controls both API and Socket.IO exact-origin CORS. Update Google authorized JS origin, R2 CORS on both buckets, Pages domain/TLS and any hosting CSP/allowed-origin controls. | Domain binding itself need not alter JS; rebuild if any Vite values or bundled allowed hosts change. Browser storage is a new origin. |
| API generated hostname changes | Set VITE_API_URL to HTTPS origin (no `/api` suffix; source appends `/api/...`). Re-release Pages. Socket.IO derives the same base; no independent socket URL setting. Set API hostname/TLS/traffic controls. | Yes. Old frontend bundles still call old host; fence it during cutover. |
| Replacement behind stable api.example.in | Manually bind/validate domain and certificate on replacement, fence A, then switch routing and verify. Maintain same frontend origin/config. | No API URL rebuild if stable origin stays the same. |
| Media → https://media.example.in | Configure R2 custom domain/TLS, S3_PUBLIC_URL for future URLs, R2 bucket CORS if frontend changes, and VITE_MEDIA_HOSTS if configured. Preserve old public hostname. | Yes if VITE_MEDIA_HOSTS changes; no if an already-allowed stable hostname remains. |

Current Google flow uses Google Identity Services in `GoogleSignInButton.tsx`, submits the ID token
to backend, and verifies its audience using GOOGLE_CLIENT_ID. There is no backend OAuth callback
endpoint or runtime redirect-URI setting to update. If a redirect flow is added later, register its
exact redirect URI separately; do not invent one now. Keep VITE_GOOGLE_CLIENT_ID aligned.

JWT tokens are bearer tokens in frontend localStorage/sessionStorage (`dlink_auth_token`, with
legacy key handling), rather than domain cookies. Changing only backend host can preserve tokens
when frontend origin, signing key, DB validity/revocations, issuer/audience and expiry remain compatible.
Changing frontend origin creates separate browser storage; users usually need to sign in again.
Do not transfer tokens in query strings or disable origin protections to carry sessions across domains.

R2 uses absolute public URLs stored on media/content/variant records, plus relative private API
access paths. Changing S3_PUBLIC_URL affects newly produced links and does not rewrite stored
absolute public URLs. Retain the old media hostname indefinitely or authorize a separately tested
record migration with rollback. Private access endpoints mint fresh expiring R2 signatures using
existing bucket/object keys; old signatures live only until expiry and can fail after key revocation.

Source backend CSP is `default-src 'none'; frame-ancestors 'none'` on API responses. It is not the
Pages document CSP. No frontend `_headers` file was found in this audit; inspect actual Pages/Cloudflare
dashboard headers and DNS proxy/TLS policies during authorized deployment. Ensure future frontend
CSP `connect-src` permits HTTPS/WSS API and R2 uploads, and `img-src` permits intended media hosts.

Future manual order: acquire an authorized domain → validate ownership → prepare DNS and TLS
bindings → update exact origins/allowed hosts → release frontend if required → verify → fence old
backend → cut over under maintenance. Do not use DNS propagation as proof that A stopped serving.
