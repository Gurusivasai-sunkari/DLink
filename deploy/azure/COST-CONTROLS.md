# Cost controls

No cloud resource, budget or alert was created. No current price is hardcoded. Check the destination
region, currency, education offer and tax using [Linux App Service pricing](https://azure.microsoft.com/en-us/pricing/details/app-service/linux/)
and the [Azure pricing calculator](https://azure.microsoft.com/en-us/pricing/calculator/) before authorization.

| Resource | Default quantity | Recurring cost exposure |
|---|---|---|
| Linux Basic B2 plan | 1, capacity 1 | Allocated compute; Always On and stopped web apps do not remove plan billing. |
| Container web app | 1 on that plan | Consumes plan capacity; outbound traffic/optional features may have separate charges. |
| Resource group | Pre-existing, not created | Organizational container, not compute; inspect all its resources. |
| Neon PostgreSQL Singapore | Existing external service | Provider plan, storage, compute/connection/egress limits; not provisioned here. |
| Cloudflare R2 | Existing two buckets | Storage, operation/plan and associated delivery terms; preserve ownership. |
| GHCR | Existing team-controlled registry | Check current package billing/plan and policy before publication/pulls. |
| Cloudflare Pages / future domains | External | Plan, builds, domain registration/renewal and optional services. |

There are no default Azure SQL/PostgreSQL/MySQL, Redis, storage accounts, ACR, Front Door/CDN,
AKS, Key Vault, paid monitoring workspace, NAT/public-IP/VNet/load-balancer, slots or extra apps/plans.
Optional Key Vault can centralize secret lifecycle but adds operations/costs and integration; optional
Log Analytics adds retained/ingested data charges; optional ACR adds registry charges. None is needed here.

App Service plans can continue charging with every web app stopped or even deleted. Retiring unused
infrastructure needs a separate resource-level review/approval, including any other apps on the plan.
[Microsoft App Service cost guidance](https://learn.microsoft.com/en-us/azure/app-service/overview-manage-costs).

Before deployment, confirm education-credit expiration and remaining balance for this particular
subscription. Do not assume renewal, eligibility, credit transfers or that another student's account
can be used. Keep each owner's credentials private. Preserve independent external-service access
and an approved replacement plan well before credit expiration.

Plan alerts at 50%, 75%, 90% credit consumption and an owner-chosen low remaining-balance threshold.
Also alert before expiration; budgets normally track spending, not the exact balance of every credit.
Budgets/notifications can lag and are **not hard spending caps**. Check whether this offer has an
enabled spending limit and what resources may still incur charges. Do not remove that protection
without explicit approval. [Azure spending limits](https://learn.microsoft.com/en-us/azure/cost-management-billing/manage/spending-limit).

Approximate runway days = usable remaining credits / estimated daily eligible Azure cost.
Estimated daily cost = B2 hourly region/offer rate × 24 × active plan instances + daily egress and
other eligible services. Real runway is the smaller of that estimate and days until credit expiry;
keep an incident/cutover reserve. External services and ineligible charges need separate cash budgets.

Inventory by subscription/RG/tag before and after any replacement. Two plans, even for a short
validation period, cost more than one. Avoid scale-out, unused image registries, unbounded diagnostic
ingestion and unnecessary inter-region DB/media transfers. Review egress routes and quotas rather
than assuming all traffic or private registry use is permanently free.
