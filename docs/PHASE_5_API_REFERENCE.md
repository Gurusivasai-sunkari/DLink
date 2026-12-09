# DLink — Phase 5 API Reference

All endpoints below require `Authorization: Bearer <jwt>` and enforce `get_current_user` (active, non-suspended, onboarded student or staff).

## Posts & Study Hub Additions

- `POST /api/posts/{post_id}/poll/vote`
  - Body: `{"optionId": "..."}`
  - Returns `200`: `{"poll": {"question", "endsIn", "options": [{"id", "text", "votes", "percentage"}], "totalVotes", "votedOptionId"}}`
  - Errors: `400` (invalid option/not a poll), `404` (post not found), `409` (duplicate vote).
- `POST /api/posts/{post_id}/comments/{comment_id}/like`
  - Returns `200`: `{"liked": bool, "likes": int}`
- `PATCH /api/study/doubts/{doubt_id}/solved`
  - Permissions: Doubt author or `MODERATOR` / `ADMIN` / `SUPER_ADMIN` (`403` otherwise)
  - Returns `200`: `{"id": str, "solved": bool}`

## Fun Zone (`/api/fun-zone`)

- `GET /api/fun-zone/qotd` -> `{"question": {"id", "prompt"}, "responseCount", "responses"}`
- `POST /api/fun-zone/qotd/responses` (`{"text", "isAnonymous"}`) -> `201` (`409` duplicate response)
- `GET /api/fun-zone/memes` -> `{"memes": [...]}`
- `POST /api/fun-zone/memes` (`{"tag", "caption", "imageUrl?", "isAnonymous"}`) -> `201`
- `POST /api/fun-zone/memes/{meme_id}/react` (`{"type": "laugh" | "fire" | "skull"}`) -> `200`
- `GET /api/fun-zone/battles` -> `{"battles": [...]}`
- `POST /api/fun-zone/battles/{battle_id}/vote` (`{"side": "left" | "right"}`) -> `200` (`409` duplicate vote)
- `GET /api/fun-zone/creative` -> `{"entries": [...]}`
- `POST /api/fun-zone/creative` (`{"kind", "title", "content", "imageUrl?", "isAnonymous"}`) -> `201`
- `POST /api/fun-zone/creative/{entry_id}/like` -> `200` `{"liked": bool, "likes": int}`
