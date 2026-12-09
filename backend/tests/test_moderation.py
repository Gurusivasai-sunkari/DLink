import time

from app.moderation.engine import (
    AhoCorasickModerationTrie,
    ModerationConfig,
    normalize_for_moderation,
)

SAMPLE_KEYWORDS = [
    "spam",
    "scam",
    "abuse",
    "badword",
    "phishing",
    "harass",
    "cheating",
    "ass",
]


def test_normalize_for_moderation():
    assert normalize_for_moderation("  H\u200bÉll0   W@rld!! ") == "helo warldi"
    assert normalize_for_moderation("spppaaammm") == "spam"
    assert normalize_for_moderation("$c@m") == "scam"


def test_bypass_detection_cases():
    trie = AhoCorasickModerationTrie(SAMPLE_KEYWORDS)

    bypass_cases = [
        ("exact match", "This is spam content", "spam"),
        ("case insensitive", "Do NOT fall for SCAM links", "scam"),
        ("leetspeak", "Total $c@mmer alert, pure $c@m", "scam"),
        ("repeated characters", "Stop this spppaaammm now", "spam"),
        ("zero-width characters", "Avoid this ph\u200bi\u200cshing attempt", "phishing"),
        ("unicode diacritics", "This is ábuse of rules", "abuse"),
        ("space obfuscation", "Report s p a m immediately", "spam"),
        ("dot obfuscation", "Click s.c.a.m link", "scam"),
        ("hyphen obfuscation", "No c-h-e-a-t-i-n-g in exams", "cheating"),
        ("mixed punctuation obfuscation", "b_a_d_w_o_r_d", "badword"),
    ]

    for label, text, expected_word in bypass_cases:
        res = trie.scan(text)
        assert res.flagged is True, f"Failed to flag {label}: {text!r}"
        assert expected_word in res.matched_words, f"Expected {expected_word} for {label}, got {res.matched_words}"


def test_benign_false_positive_protection():
    trie = AhoCorasickModerationTrie(
        SAMPLE_KEYWORDS,
        ModerationConfig(safe_words=["safeword"], max_word_boundary_length=10),
    )

    benign_cases = [
        "This is a classic textbook example",
        "She has a passion for coding",
        "Continuous assessment starts next week",
        "Walk on the green grass near hostel",
        "Hello world from SRM AP campus",
        "Scunthorpe problem test sentence",
        "Talk to a campus therapist if needed",
        "Data analyst internship opening",
    ]

    for text in benign_cases:
        res = trie.scan(text)
        assert res.flagged is False, f"False positive on {text!r}: matched={res.matched_words}"


def test_aho_corasick_6008_keyword_scale():
    keywords = list(SAMPLE_KEYWORDS) + [f"restrictedterm{i:04d}" for i in range(6000)]
    assert len(keywords) == 6008

    t0 = time.perf_counter()
    trie = AhoCorasickModerationTrie(keywords)
    build_ms = (time.perf_counter() - t0) * 1000.0

    t1 = time.perf_counter()
    flagged_res = trie.scan("Testing restrictedterm4242 inside a normal campus post")
    clean_res = trie.scan("Looking for Data Structures and Algorithms notes for Sem 3")
    scan_ms = (time.perf_counter() - t1) * 1000.0

    assert flagged_res.flagged is True
    assert normalize_for_moderation("restrictedterm4242") in flagged_res.matched_words
    assert clean_res.flagged is False
    assert build_ms < 5000
    assert scan_ms < 500
