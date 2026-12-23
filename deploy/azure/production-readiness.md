# Release gates

**Cloud execution remains gated.** FINAL-05C.1 is reported complete; DB pool size 3 and overflow 5
are measured local rehearsal candidates, not cloud-verified capacity. Remaining performance placeholders and
Azure runtime checks still need evidence. Local startup and rehearsal results are recorded in
[FINAL-05C.3](FINAL-05C.3-REPORT.md); they do not establish Azure readiness.
Execution attestations must remain false until their particular checks are established.

- Confirm authorized Azure subscription/tenant, offer eligibility, remaining credits and destination
  region. No sharing student credentials or assuming credit transfer rights.
- Obtain Azure CLI through an approved future setup; none was installed here. The standalone Bicep
  0.50.24 compiler was integrity-verified and used temporarily, without a global installation. Rerun
  compiler checks against the exact release template; temporary tool availability is not permanent setup.
- Existing resource group, Microsoft.Web registration, Linux B2 offer/SKU access, regional quota and
  capacity must be checked online. The usage endpoint and SKU list cannot reserve capacity. Manual
  `capacityAndQuotaReviewed` attestation is necessary; provisioning can still fail for capacity.
- Confirm exact Git source release and clean/reviewed build context; pin private GHCR digest, scan
  results and dependency/SBOM record. Release digest must be accessible from the destination.
- Confirm current schema revision is compatible with this image and previous rollback image.
  Runtime must use pooled URL; `DIRECT_URL` only belongs in separate migration operations.
- Verify a usable authorized super admin before opening traffic. Normal startup never provisions;
  a new installation requires separate explicit provisioning after approved schema initialization.
  See [provisioning procedure](BOOTSTRAP-SAFETY-PLAN.md). Health readiness does not attest admin usability.
- Preserve intended JWT key and expiry, Google client ID and DB authorization state. Use approved secret
  custody; never put production values into repository files or terminal history.
- Confirm R2 bucket ownership, public/private separation, least-privilege object access and existing
  public-host continuity. Direct browser uploads require R2 CORS for the exact frontend origin.
- Test Azure proxy hop trust, header spoof rejection, HTTPS redirects and per-client rate limiting.
  The source disables Uvicorn proxy parsing; TRUST_PROXY_HEADERS affects only rate-limit middleware.
  Explicit TRUSTED_PROXY_CIDRS must match the immediate trusted peer; do not trust arbitrary XFF or `/0`.
- Approve final pool/image/socket/Uvicorn values from FINAL-05C.1 and retain one authoritative worker.
- Complete local rehearsal, then separately authorized Azure readiness, CORS, OAuth, signed media,
  websocket/polling/reconnect and graceful-shutdown checks. `verify.ps1` alone is insufficient.
- Confirm log access/retention, no forced session recording during secret injection, role scope,
  maintenance window, traffic fencing, rollback owner and cost alerts.

Only then set the corresponding six `attestations` fields true and use an explicit Execute command.
Attestations are operator records, not automatic measurements. Never use them to waive missing evidence.
