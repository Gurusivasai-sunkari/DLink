# Portable private release images

GHCR is the preferred candidate because team-owned packages need not follow an individual Azure
subscription. Keep package ownership and recovery under the authorized team. Publication/visibility
changes require explicit authorization; never make proprietary source or images public to simplify pulls.

GitHub currently documents free Container registry storage/bandwidth, while other private Packages
have plan quotas. This is a current policy, not a permanent guarantee; review plan, retention,
Actions/build usage and future pricing before use. [GitHub Packages billing](https://docs.github.com/en/billing/concepts/product-billing/github-packages).

All commands here are **NOT EXECUTED**, for a later approved build/publish phase after FINAL-05C.1.
Use an isolated reviewed checkout of the approved release. A commit tag is traceability, not immutability;
only a manifest digest is accepted by deploy.ps1.

```powershell
$releaseCommit = git rev-parse HEAD
if ($LASTEXITCODE -ne 0) { throw 'Commit lookup failed.' }
$imageRepository = 'ghcr.io/authorized-team/dlink-backend'
$releaseImage = "${imageRepository}:$releaseCommit"
docker build --platform linux/amd64 --file .\backend\Dockerfile --tag $releaseImage .\backend
if ($LASTEXITCODE -ne 0) { throw 'Image build failed.' }
docker scout cves $releaseImage
if ($LASTEXITCODE -ne 0) { throw 'Scan failed.' }
```

Use an approved already-available scanner (Scout example is conditional on availability); export an
SBOM and review findings against release policy. Scanner exit zero alone is not vulnerability acceptance.
Inspect image history/context to confirm no `.env`, credentials or proprietary unrelated files were
included. Existing Dockerfile copies locked requirements, app and Alembic explicitly. Never use build
arguments for credentials. The base image and requirements lock are already pinned in source.

Authenticate privately through a credential helper or `docker login --password-stdin` with a token
obtained securely in the future session. Never pass `--password <value>` or paste tokens into shell
history. Publisher needs authorized `write:packages`; App Service pull identity needs only `read:packages`
and read access to the specific private package (and organization SSO authorization where required).
Use separate pull tokens per hosting environment, with expiry and documented owner. GHCR currently
uses personal access tokens (classic) for external client authentication; do not share student accounts.
[GitHub registry authentication](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry).

After secure login and explicit publication authorization:

```powershell
docker push $releaseImage
if ($LASTEXITCODE -ne 0) { throw 'Image publication failed.' }
docker buildx imagetools inspect $releaseImage
if ($LASTEXITCODE -ne 0) { throw 'Remote manifest inspection failed.' }
```

Record the verified `sha256:...` manifest digest in nonsecret release inventory, together with commit,
architecture, SBOM/scan acceptance, schema compatibility and previous known-good digest. Independently
verify the pulled digest; retain the previous image. Configure the toolkit `image` field as
`ghcr.io/authorized-team/dlink-backend@sha256:<64-lowercase-hex-digest>`.

Classic App Service pulls using DOCKER_REGISTRY_SERVER_URL=https://ghcr.io plus injected username
and read token. Azure managed identity does not replace GHCR authentication. Use secure injection
from README, not `az ... --settings PASSWORD=...`. Confirm restricted package permissions by pulling
under the host identity during later authorized verification. Moving subscriptions reuses the same
digest and a separately granted host pull token; it needs no registry migration or republishing.

To roll back, choose the previous compatible digest and use the rollback/deploy procedure. Retain
read access for the rollback window. After acceptance, revoke the retired host's pull token and remove
its package access, then verify new hosting still pulls. Separate shared R2/JWT credential continuity
from registry-access revocation; never rotate application credentials automatically during host switch.
