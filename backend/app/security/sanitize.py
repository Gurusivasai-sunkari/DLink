"""Input sanitization helpers (new file: app/security/sanitize.py).

Policy
------
The API stores user text as PLAIN TEXT and never as HTML. We do not HTML-escape on
the way in (that causes double-encoding and mangles legitimate content such as
`a < b` in a CS discussion). Instead we:

* strip NUL/control characters (PostgreSQL rejects NUL -> would be a 500),
* strip bidi-override and zero-width characters (used for spoofing and for
  bypassing keyword moderation), while KEEPING ZWJ/ZWNJ because Indic scripts
  and emoji sequences need them,
* normalise Unicode to NFC,
* reject '<' and '>' in short identity-like fields (names, categories, tags),
* only accept https URLs on an allow-listed host.

The frontend must still render all text as text (React default, never
dangerouslySetInnerHTML). The CSP/nosniff headers in main.py are the backstop.

All functions raise ValueError with a user-safe message, so they can be used
inside pydantic field validators (which turn them into a 400 response).
"""

import re
import unicodedata
from collections.abc import Iterable
from urllib.parse import urlsplit

# C0 controls (except TAB \x09 and LF \x0a), DEL and C1 controls. CR is normalised first.
_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]")
# ZWSP, bidi embeddings/overrides/isolates, word joiner & invisible operators, BOM.
# ZWNJ (U+200C) and ZWJ (U+200D) are intentionally NOT removed.
_UNSAFE_INVISIBLE_RE = re.compile("[​‪-‮⁠-⁤⁦-⁩﻿]")
_MARKUP_CHARS_RE = re.compile(r"[<>]")

MAX_URL_LENGTH = 2048


def clean_text(value: str, *, max_length: int, multiline: bool = False) -> str:
    """Normalise and strip dangerous characters. Returns possibly-empty text."""
    text = unicodedata.normalize("NFC", value)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = _CONTROL_RE.sub("", text)
    text = _UNSAFE_INVISIBLE_RE.sub("", text)
    if multiline:
        text = re.sub(r"[ \t]+\n", "\n", text)
        text = re.sub(r"\n{3,}", "\n\n", text)
    else:
        text = " ".join(text.split())
    return text.strip()[:max_length]


def require_text(value: str, *, max_length: int, multiline: bool = False) -> str:
    """clean_text, but the result must not be empty."""
    text = clean_text(value, max_length=max_length, multiline=multiline)
    if not text:
        raise ValueError("must not be empty")
    return text


def clean_name(value: str, *, max_length: int, allow_empty: bool = False) -> str:
    """Single-line identity-like text (names, categories, tags): no angle brackets."""
    text = clean_text(value, max_length=max_length)
    if not text and not allow_empty:
        raise ValueError("must not be empty")
    if _MARKUP_CHARS_RE.search(text):
        raise ValueError("must not contain '<' or '>'")
    return text


def validate_https_url(url: str, *, allowed_hosts: Iterable[str]) -> str:
    """Accept only https URLs without credentials whose host is allow-listed."""
    candidate = url.strip()
    if (
        not candidate
        or len(candidate) > MAX_URL_LENGTH
        or _CONTROL_RE.search(candidate)
        or any(ch.isspace() for ch in candidate)
    ):
        raise ValueError("Invalid URL.")
    parts = urlsplit(candidate)
    if parts.scheme != "https":
        raise ValueError("URL must use https.")
    if parts.username or parts.password:
        raise ValueError("URL must not contain credentials.")
    host = (parts.hostname or "").lower()
    allowed = {h.lower() for h in allowed_hosts}
    if not host or host not in allowed:
        raise ValueError("URL host is not allowed.")
    return candidate