# DLink — Phase 8.5 Feature Gap Log

| # | Gap Identified | Classification Before | Resolution in Phase 8.5 | Files Changed |
|---|---|---|---|---|
| 1 | `POST /api/users/appeals` and `apiClient.submitAppeal` existed in backend and `api.ts`, and `AdminPage` had an Appeals queue, but students had **no UI** to submit an appeal. | 3. UI missing / Backend available | Added **Moderation Appeals** form in `SettingsPage.tsx` with validation (`minLength=10`), loading state, success/error feedback, wired to `apiClient.submitAppeal` in `App.tsx`. | `DLink/frontend/src/pages/SettingsPage.tsx`, `DLink/frontend/src/App.tsx` |
| 2 | `ProfilePage` `onUpdateProfile` in `App.tsx` did not roll back `prevUser` on API error and showed a success toast before backend confirmation (unlike `SettingsPage`). | 2. Partially consistent | Updated `ProfilePage` `onUpdateProfile` in `App.tsx` to snapshot `prevUser`, roll back on `.catch()`, and notify only after backend confirmation. | `DLink/frontend/src/App.tsx` |
| 3 | `Audio Spaces` (Communities) and `Guess Campus Spot` (Fun Zone) | 4. Placeholder / Coming Soon | Intentionally preserved as `Coming Soon` / `Local Daily Puzzle` per V1 product scope. | None |
| 4 | 1:1 Direct Messages, Campus Events nav, Discover nav | 6. Intentionally deferred | Explicitly excluded from V1 scope. | None |
