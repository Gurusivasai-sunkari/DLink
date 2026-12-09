# DLink — Phase 4.5 Product Requirement Changes

## Summary of Approved Product Changes Implemented

1. **Google Authentication Policy Updated** ([google_oauth.py](file:///d:/Programming/Dlink/DLink/backend/app/integrations/authentication/google_oauth.py)):
   - Removed the mandatory `@srmapu.edu.in` domain restriction from Google Sign-In so students can authenticate with **any valid, verified Google account** (`email_verified == True`, valid signature, issuer, audience, and expiry).
   - Google account email (`User.email`) and college email (`User.collegeEmail`) are stored as separate fields.
2. **Mandatory First-Time Student Registration (No College Email OTP)** ([auth.py](file:///d:/Programming/Dlink/DLink/backend/app/api/routes/auth.py), [rbac.py](file:///d:/Programming/Dlink/DLink/backend/app/security/rbac.py), [OnboardingPage.tsx](file:///d:/Programming/Dlink/DLink/frontend/src/pages/OnboardingPage.tsx)):
   - Collects mandatory `collegeEmail`, unique `registrationNumber`, `officialName`, public `displayName`, non-future `dateOfBirth` (age computed dynamically without storing an age column), and Terms acceptance.
   - **College email is NOT verified via OTP or verification links** — it is collected strictly for security-related contact, institutional contact retention, and authorized manual cross-checking when legitimately required.
   - Blocks access to main app endpoints (`get_current_user` in [rbac.py](file:///d:/Programming/Dlink/DLink/backend/app/security/rbac.py)) and frontend views until `onboardingCompleted == True`.
3. **Terms & Conditions and Community Guidelines** ([TermsModal.tsx](file:///d:/Programming/Dlink/DLink/frontend/src/components/TermsModal.tsx), `GET /api/auth/policies`):
   - Readable Terms & Guidelines covering abusive language, harassment, impersonation, bullying, threats, misuse of anonymous posting, and moderation/reporting.
   - Explicitly states DLink is an independent platform (not officially approved by SRM AP).
   - Stores `termsAcceptedVersion` and `termsAcceptedAt` server-side.
4. **Removed Calendar & Campus Events UI**:
   - Removed `CalendarPage.tsx`, `DiscoverPage.tsx`, Search Events tab, and Admin Calendar tab/form.
   - Existing backend `/api/events` routes and `CampusEvent`/`EventInterest`/`EventReminder` database models are **retained temporarily (non-destructive deprecation)** so existing data is not dropped.
5. **Replaced Discover with Fun Zone**:
   - Primary navigation is now strictly 4 items: **Home**, **Communities**, **Study**, **Fun Zone** ([AppLayout.tsx](file:///d:/Programming/Dlink/DLink/frontend/src/layouts/AppLayout.tsx), [roleAccess.ts](file:///d:/Programming/Dlink/DLink/frontend/src/features/auth/roleAccess.ts)).
   - Clicking **Fun Zone** opens [FunZonePage.tsx](file:///d:/Programming/Dlink/DLink/frontend/src/features/fun-zone/FunZonePage.tsx) directly (preserving Question of the Day, Campus Memes, Campus Battles, and Creative Corner).
6. **Removed Visible Admin Portal / Users Portal Entries**:
   - Removed `"Admin Portal Login"` from the student profile dropdown in [AppLayout.tsx](file:///d:/Programming/Dlink/DLink/frontend/src/layouts/AppLayout.tsx).
   - Preserved `/admin`, `/admin/login`, and all Super Admin/Admin/Moderator RBAC endpoints and UI capabilities.
