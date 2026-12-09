# DLink — Phase 5 Database Changes (`0004_phase5_persistence`)

Added 9 new SQLAlchemy models in [entities.py](file:///d:/Programming/Dlink/DLink/backend/app/models/entities.py) and explicit Alembic migration [0004_phase5_persistence.py](file:///d:/Programming/Dlink/DLink/backend/alembic/versions/0004_phase5_persistence.py) (`down_revision = "0003_remove_college_email_otp"`):

| Table | Purpose | Unique Constraints & Key Indexes |
|---|---|---|
| `PollVote` | Persistent poll votes | `Unique("postId", "userId")`, `Index("PollVote_postId_optionId_idx")` |
| `CommentLike` | Persistent comment/reply likes | `Unique("commentId", "userId")`, `Index("CommentLike_commentId_idx")` |
| `DailyQuestion` | Question of the Day prompts | `isActive` flag |
| `DailyQuestionResponse` | QOTD student answers | `Unique("questionId", "authorId")`, `Index("DailyQuestionResponse_questionId_createdAt_idx")` |
| `CampusMeme` | Fun Zone meme submissions | `Index("CampusMeme_moderationStatus_createdAt_idx")` |
| `CampusMemeReaction` | Meme reactions (`laugh`/`fire`/`skull`) | `Unique("memeId", "userId")`, `Index("CampusMemeReaction_memeId_idx")` |
| `CampusBattle` | This-or-That battle prompts | `isActive` flag |
| `CampusBattleVote` | Battle votes (`left`/`right`) | `Unique("battleId", "userId")`, `Index("CampusBattleVote_battleId_side_idx")` |
| `CreativeEntry` | Creative Corner submissions | `Index("CreativeEntry_moderationStatus_createdAt_idx")` |
| `CreativeEntryLike` | Creative Corner likes | `Unique("entryId", "userId")`, `Index("CreativeEntryLike_entryId_idx")` |

*(Total: 10 new tables created in `0004_phase5_persistence.py`.)*

## Migration Verification
- **Online SQLite (`0001 -> 0002 -> 0003 -> 0004`)**: Passed.
- **Offline PostgreSQL DDL (`alembic upgrade head --sql`)**: Passed (`583` lines of SQL).
- **Live PostgreSQL Execution**: Not tested (no PostgreSQL instance provisioned locally).
