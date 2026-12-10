import bcrypt

BCRYPT_ROUNDS = 12
MIN_PASSWORD_LENGTH = 10
MAX_PASSWORD_BYTES = 72  # bcrypt ignores or rejects anything beyond this

# Used to burn equal CPU time when the user does not exist (prevents timing-based enumeration).
DUMMY_HASH = bcrypt.hashpw(
    b"dummy-password-for-timing", bcrypt.gensalt(rounds=BCRYPT_ROUNDS)
).decode("utf-8")


def validate_password_strength(plain: str) -> None:
    if len(plain) < MIN_PASSWORD_LENGTH:
        raise ValueError(f"Password must be at least {MIN_PASSWORD_LENGTH} characters.")
    if len(plain.encode("utf-8")) > MAX_PASSWORD_BYTES:
        raise ValueError(f"Password must be at most {MAX_PASSWORD_BYTES} bytes.")


def hash_password(plain: str) -> str:
    validate_password_strength(plain)
    return bcrypt.hashpw(
        plain.encode("utf-8"), bcrypt.gensalt(rounds=BCRYPT_ROUNDS)
    ).decode("utf-8")


def verify_password(plain: str, hashed: str | None) -> bool:
    encoded = plain.encode("utf-8")
    if not hashed:
        # Unknown user: still do a bcrypt comparison so response time matches.
        try:
            bcrypt.checkpw(encoded[:MAX_PASSWORD_BYTES], DUMMY_HASH.encode("utf-8"))
        except Exception:
            pass
        return False
    if len(encoded) > MAX_PASSWORD_BYTES:
        return False
    try:
        return bcrypt.checkpw(encoded, hashed.encode("utf-8"))
    except Exception:
        return False