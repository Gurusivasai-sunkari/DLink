# Explicit first-administrator provisioning

FINAL-05C.3 removes provisioning from application lifespan. Normal startup and health probes never
create accounts, reset passwords, initialize tables or run Alembic. Legacy SUPER_ADMIN settings are
ignored by startup and excluded from Azure runtime inputs. No development auto-bootstrap remains.

GET /api/health/live reports process liveness. GET /api/health/ready independently checks database
reachability and required table/column compatibility. Empty compatible databases can be ready without
an administrator. Readiness never queries administrator identities or provisions one. The toolkit's
existingSuperAdminConfirmed attestation remains a separate operator launch gate, including checking
that an authorized administrator is usable. A suspended administrator is never silently recovered.

## Authorized operator procedure

Use a private, unrecorded terminal and the reviewed release image/environment. Independently confirm
database ownership and schema compatibility first. Migrations are separate approved operations; this
CLI does not migrate. Securely supply the intended database connection and existing application JWT
configuration through the approved secret channel. Never type credentials into flags, history or
reports. Runtime hosting must not retain provisioning passwords.

From the backend directory, the default invocation is read-only:

```powershell
python -m app.services.bootstrap
```

It reports administration absent/present and a sanitized environment/host/database target. Execution
requires explicit nonsecret identity and audit authority:

```powershell
python -m app.services.bootstrap --execute --reg-no $approvedRegistration --email $approvedEmail --handle $approvedHandle --actor $approvedOperator --reason $approvedReason
```

Review the displayed target. Type the exact PROVISION environment:host/database confirmation.
Enter the password twice at hidden prompts. There is no password argument, password environment
fallback, generated-password output or public bootstrap endpoint. Existing bcrypt policy applies
(12 rounds, minimum 10 characters, maximum 72 UTF-8 bytes). Cancellation or refusal commits nothing.
Do not use --execute merely to inspect status.

The PostgreSQL service takes transaction-scoped advisory lock 520220503, rechecks any SUPER_ADMIN,
checks case-insensitive identity collisions, then commits the user and
INITIAL_SUPER_ADMIN_PROVISIONED audit together. Different concurrent operator identities serialize
on the same lock. An existing administrator, including a suspended one, is preserved without reset.
An ordinary account collision is refused; it is never promoted. Existing-admin recovery remains a
separate authorized operation. The SQLite local lock exists for unit tests, not distributed safety.

Log in through the existing administrator login flow and change the temporary password through
POST /api/auth/admin/change-password. Until then, privileged HTTP operations and Socket.IO connections
are denied with PASSWORD_CHANGE_REQUIRED; only self-identification, logout and password change are
allowed. Password change and its audit commit atomically. Student Google/onboarding rules remain.

JWT remains the existing stateless HS256 system. Password change does not add global token revocation
or invalidate all previously signed tokens. Live database role, suspension and forced-change checks
apply to HTTP/socket authorization; sockets also enforce token expiry. Preserve JWT_SECRET across
hosting replacement. Deliberate key rotation invalidates old-key tokens and requires renewed login.

## Evidence and limits

Permanent regressions cover empty/existing/suspended/multiple administrators, identity collisions,
failed-audit rollback, hidden input/confirmation, all portal roles, HTTP/socket restrictions and
sanitized failures. The owned PostgreSQL rehearsal exercises three independent provisioning processes
with different identities. See [FINAL-05C.3 report](FINAL-05C.3-REPORT.md) for actual results and limits.

## Future FINAL-06B clean launch prerequisites

No production cleanup or executable wipe mechanism is included. A later separately authorized plan
must inventory ownership, retention requirements, backup/recovery and rollback; approve a maintenance
window and fence all writers. Define and verify zero historical student/admin accounts, posts/comments,
chat, notifications, user media and demo content while preserving schema, migration history and required
reference configuration. Coordinate DB/object-store obligations, including pending uploads and cleanup.
Reconcile counts and object references before explicit provisioning of one new legitimate SUPER_ADMIN,
password change and controlled reopening. Retain independent operator recovery and acceptance evidence.
Never infer approval to erase data from this plan.
