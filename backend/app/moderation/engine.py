import re
import unicodedata
from collections import deque
from dataclasses import dataclass, field

DEFAULT_LEET_MAP: dict[str, str] = {
    "@": "a",
    "4": "a",
    "3": "e",
    "1": "i",
    "!": "i",
    "0": "o",
    "$": "s",
    "5": "s",
    "7": "t",
}

_ZERO_WIDTH_RE = re.compile(r"[\u200B-\u200D\uFEFF]")
_REPEATED_ALPHA_RE = re.compile(r"([a-z])\1+")
_WHITESPACE_RE = re.compile(r"\s+")
_SEPARATED_TOKEN_RE = re.compile(r"\b(?:[a-z0-9](?:[\s._\-*]+)){2,}[a-z0-9]\b")
_SEPARATORS_RE = re.compile(r"[\s._\-*]+")


@dataclass
class ModerationConfig:
    leet_map: dict[str, str] = field(default_factory=lambda: dict(DEFAULT_LEET_MAP))
    safe_words: list[str] = field(default_factory=list)
    max_word_boundary_length: int = 10


@dataclass
class ModerationCheckResult:
    flagged: bool
    matched_words: list[str]
    normalized_text: str


@dataclass
class _TrieNode:
    children: dict[str, int] = field(default_factory=dict)
    fail: int = 0
    outputs: list[str] = field(default_factory=list)


def normalize_for_moderation(
    text: str,
    leet_map: dict[str, str] | None = None,
) -> str:
    active_leet = leet_map if leet_map is not None else DEFAULT_LEET_MAP
    cleaned = _ZERO_WIDTH_RE.sub("", text)
    nfkc = unicodedata.normalize("NFKC", cleaned)
    # Strip combining marks only from Latin characters (preserving Telugu/Hindi matras & virama)
    out_chars: list[str] = []
    for ch in nfkc:
        if ord(ch) < 0x0250:
            decomposed = unicodedata.normalize("NFKD", ch)
            for dch in decomposed:
                if unicodedata.category(dch) != "Mn":
                    out_chars.append(dch)
        else:
            out_chars.append(ch)
    normalized = "".join(out_chars).lower()

    substituted = "".join(active_leet.get(ch, ch) for ch in normalized)
    collapsed = _REPEATED_ALPHA_RE.sub(r"\1", substituted)
    return _WHITESPACE_RE.sub(" ", collapsed).strip()


def collapse_separated_obfuscations(normalized: str) -> str:
    return _SEPARATED_TOKEN_RE.sub(
        lambda m: _SEPARATORS_RE.sub("", m.group(0)),
        normalized,
    )


def _is_word_char(ch: str | None) -> bool:
    if not ch:
        return False
    return ch.isalnum() or ch == "_" or unicodedata.category(ch).startswith("M")


class AhoCorasickModerationTrie:
    def __init__(self, keywords: list[str], config: ModerationConfig | None = None):
        self.config = config or ModerationConfig()
        self._safe_words = {w.lower() for w in self.config.safe_words}
        self._nodes: list[_TrieNode] = [_TrieNode()]

        seen: set[str] = set()
        for raw in keywords:
            pattern = normalize_for_moderation(raw, self.config.leet_map)
            if not pattern or pattern in seen:
                continue
            seen.add(pattern)
            self._insert(pattern)

        self._build_failure_links()

    def _insert(self, pattern: str) -> None:
        state = 0
        for ch in pattern:
            nxt = self._nodes[state].children.get(ch)
            if nxt is None:
                nxt = len(self._nodes)
                self._nodes[state].children[ch] = nxt
                self._nodes.append(_TrieNode())
            state = nxt
        self._nodes[state].outputs.append(pattern)

    def _build_failure_links(self) -> None:
        queue: deque[int] = deque()
        for child_state in self._nodes[0].children.values():
            self._nodes[child_state].fail = 0
            queue.append(child_state)

        while queue:
            current = queue.popleft()
            current_node = self._nodes[current]
            for ch, next_state in current_node.children.items():
                fallback = current_node.fail
                while fallback != 0 and ch not in self._nodes[fallback].children:
                    fallback = self._nodes[fallback].fail
                fail_target = self._nodes[fallback].children.get(ch, 0)
                self._nodes[next_state].fail = fail_target
                if self._nodes[fail_target].outputs:
                    self._nodes[next_state].outputs.extend(self._nodes[fail_target].outputs)
                queue.append(next_state)

    def _scan_normalized(self, normalized: str, matched: set[str]) -> None:
        state = 0
        n = len(normalized)
        for i, ch in enumerate(normalized):
            while state != 0 and ch not in self._nodes[state].children:
                state = self._nodes[state].fail
            state = self._nodes[state].children.get(ch, 0)

            for word in self._nodes[state].outputs:
                start_idx = i - len(word) + 1
                before = normalized[start_idx - 1] if start_idx > 0 else None
                after = normalized[i + 1] if i + 1 < n else None

                if _is_word_char(before) or _is_word_char(after):
                    continue

                if word in self._safe_words:
                    continue

                matched.add(word)

    def scan(self, text: str) -> ModerationCheckResult:
        normalized = normalize_for_moderation(text, self.config.leet_map)
        if not normalized:
            return ModerationCheckResult(flagged=False, matched_words=[], normalized_text="")

        matched: set[str] = set()
        self._scan_normalized(normalized, matched)

        collapsed = _REPEATED_ALPHA_RE.sub(r"\1", collapse_separated_obfuscations(normalized))
        if collapsed != normalized:
            self._scan_normalized(collapsed, matched)

        words = sorted(matched)
        return ModerationCheckResult(
            flagged=len(words) > 0,
            matched_words=words,
            normalized_text=normalized,
        )


_cached_trie: AhoCorasickModerationTrie | None = None
_cached_version_key: str = ""


def check_text_moderation(
    text: str,
    keywords: list[str],
    version_key: str,
    config: ModerationConfig | None = None,
) -> ModerationCheckResult:
    global _cached_trie, _cached_version_key
    if not text or not keywords:
        return ModerationCheckResult(flagged=False, matched_words=[], normalized_text="")
    if _cached_trie is None or _cached_version_key != version_key:
        _cached_trie = AhoCorasickModerationTrie(keywords, config)
        _cached_version_key = version_key
    return _cached_trie.scan(text)
