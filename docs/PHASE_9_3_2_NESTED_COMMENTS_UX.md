# DLink — Phase 9.3.2: Nested Comments & Expand/Collapse UX Improvement

**Date:** 2026-12-11  
**Phase Status:** **COMPLETE (Code, TypeScript & Vite Build Verified; Live Browser QA Not Run)**

---

## 1. Files Modified

- `DLink/frontend/src/components/PostCard.tsx`
- `DLink/docs/PHASE_9_3_2_NESTED_COMMENTS_UX.md`

---

## 2. Expand/Collapse Behaviour Implemented

1. **Collapsed by Default:** Every comment thread with nested replies now initializes collapsed (`expandedCommentIds = {}` in `PostCard`), displaying `View 1 reply` / `View N replies` alongside a rotating `ChevronDown` icon.
2. **Independent Per-Thread Toggling:** `CommentNode` reads `Boolean(expandedIds[comment.id])` and invokes `onToggleExpand(comment.id)`. Expanding one comment thread does not expand any other comment or sibling thread.
3. **Recursive Multi-Level Support:** Nested `CommentNode` children at any depth retain their own `View X replies` / `Hide replies` toggle. Collapsing a parent visually hides and unmounts its descendant DOM nodes; expanding it again restores the nested tree with its previous per-child expand/collapse states intact.
4. **Auto-Expand on Reply Submission:** Submitting a reply via `handleReplySubmit` automatically sets `expandedCommentIds[replyTarget.parentCommentId] = true` so the newly submitted reply appears immediately inside its parent thread.
5. **Collapsible Comments Section:** Tapping the post's Comment action/count toggles `showComments` (with `aria-expanded={showComments}` and a subtle rotating `ChevronDown` beside `totalCommentCount`). Drafts (`commentText`, `replyText`) and `expandedCommentIds` are preserved in `PostCard` state when collapsing and reopening.
6. **Mobile-First & Accessibility:**
   - Capped nested indentation (`depth < 2 ? 'pl-2.5 sm:pl-3' : 'pl-2'`) and added `min-w-0 break-words` on comment text and `min-w-0` on reply inputs to prevent horizontal overflow at `320px–430px`.
   - Added `aria-expanded` and descriptive `aria-label` attributes to both the per-thread `View/Hide replies` toggle and the post-level comments toggle.

---

## 3. How Nested State Is Managed

- `PostCard` holds `expandedCommentIds: Record<string, boolean>` (default `{}`), `showComments` (default `false`), `commentText`, `replyText`, and `replyTarget`.
- Because `expandedCommentIds` lives in `PostCard` rather than inside each `CommentNode`, collapsing a parent thread or collapsing the entire comments section (`showComments = false`) does not discard thread expansion state or draft text, and never triggers extra API requests.
- Backend persistence, `replaceCommentIdRecursive`, `insertNestedReply`, `toggleCommentLikeRecursive`, comment likes, anonymous identity rules, and moderation filtering (`published` vs. `removed`) remain untouched.

---

## 4. Existing Functionality Preserved

- Comment creation, replies, nested replies, comment likes, anonymous comment/reply toggle (`IdentitySelectorPill`), author click navigation, `totalCommentCount` recursive calculation, and `App.tsx` API integration (`addComment`, `toggleCommentLike`) are all preserved without changes to backend APIs or schemas.

---

## 5. Tests Executed & Actual Results

| Check | Result | Details |
| --- | --- | --- |
| `npx tsc --noEmit` (`DLink/frontend`) | **PASSED** | `0` TypeScript errors |
| `npm run build` (`tsc -b && vite build`) | **PASSED** | `2114` modules transformed, built in `4.60s` (`VITE_API_URL=https://dlink-staging-api.onrender.com`, `VITE_ENABLE_DEMO_MODE=false`) |
| Live browser / mobile viewport tests (`320px–430px`) | **NOT VERIFIED** | No Playwright or headless browser runner is configured in `DLink/frontend`; responsive indentation, wrapping, and state logic were verified by code inspection and build checks. |

---

## 6. Known Limitations

- Live interactive browser verification of the 12 comment/reply scenarios across `320px–430px` viewports remains pending until a browser E2E pass is executed.
