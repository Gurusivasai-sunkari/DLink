import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AhoCorasickModerationTrie,
  normalizeForModeration,
} from './moderationEngine.js';

const SAMPLE_DICTIONARY = [
  'doxx',
  'harass',
  'scam link',
  'ass',
  'badword',
  'spammer',
  'threaten',
  'idiot',
];

const BYPASS_CASES: Array<{ label: string; input: string; shouldFlag: boolean }> = [
  { label: 'direct match', input: 'Do not doxx students here', shouldFlag: true },
  { label: 'uppercase + mixed case', input: 'Stop trying to HaRaSs freshmen', shouldFlag: true },
  { label: 'zero-width chars', input: 'd\u200Bo\u200Bx\u200Bxing? no, d\u200Box\u200Bx', shouldFlag: true },
  { label: 'unicode diacritics + fullwidth', input: 'ｈａｒａｓｓ and dòxx', shouldFlag: true },
  { label: 'punctuation obfuscation (dots)', input: 'Check this d.o.x.x info', shouldFlag: true },
  { label: 'punctuation obfuscation (hyphens)', input: 'Dont h-a-r-a-s-s peers', shouldFlag: true },
  { label: 'spacing obfuscation', input: 'Report this d o x x thread', shouldFlag: true },
  { label: 'repeated characters', input: 'Stooop haaaaraaaassss', shouldFlag: true },
  { label: 'leetspeak substitutions', input: 'Beware of $c@m l1nk and d0xx', shouldFlag: true },
  { label: 'leetspeak badword', input: 'You are an 1d107 and b4dw0rd', shouldFlag: true },
];

const BENIGN_CASES: Array<{ label: string; input: string; shouldFlag: boolean }> = [
  { label: 'substring trap: assessment', input: 'DBMS assessment is scheduled for Friday', shouldFlag: false },
  { label: 'substring trap: classic', input: 'That is a classic graph problem', shouldFlag: false },
  { label: 'substring trap: pass', input: 'Hope everyone can pass the midsem', shouldFlag: false },
  { label: 'substring trap: scamper', input: 'Squirrels scamper across the SRM AP quad', shouldFlag: false },
  { label: 'substring trap: document', input: 'Upload the PDF document to Study Hub', shouldFlag: false },
  { label: 'substring trap: analytics', input: 'Data analytics club meets at 5 PM', shouldFlag: false },
  { label: 'normal academic discussion', input: 'Anyone free in Library Floor 3 for OS revision?', shouldFlag: false },
  { label: 'normal hostel discussion', input: 'Vedavati mess has filter coffee today', shouldFlag: false },
];

test('normalizeForModeration handles Unicode, leetspeak, and repeated chars', () => {
  assert.equal(normalizeForModeration('D\u200B0\u200Bx\u200BX'), 'dox');
  assert.equal(normalizeForModeration('H4R4$$'), 'haras');
  assert.equal(normalizeForModeration('baaaadw0rd'), 'badword');
});

test('Aho-Corasick detects bypass attempts and avoids benign false positives', () => {
  const trie = new AhoCorasickModerationTrie(SAMPLE_DICTIONARY);

  let bypassDetected = 0;
  for (const tc of BYPASS_CASES) {
    const res = trie.scan(tc.input);
    if (res.flagged === tc.shouldFlag) bypassDetected++;
    assert.equal(res.flagged, tc.shouldFlag, `Bypass case failed: ${tc.label} (${tc.input})`);
  }

  let falsePositives = 0;
  for (const tc of BENIGN_CASES) {
    const res = trie.scan(tc.input);
    if (res.flagged) falsePositives++;
    assert.equal(res.flagged, tc.shouldFlag, `Benign case flagged: ${tc.label} (${res.matchedWords.join(', ')})`);
  }

  const detectionRate = ((bypassDetected / BYPASS_CASES.length) * 100).toFixed(1);
  const falsePositiveRate = ((falsePositives / BENIGN_CASES.length) * 100).toFixed(1);
  console.log(
    `[moderation-benchmark] bypass_cases=${BYPASS_CASES.length} detected=${bypassDetected} (${detectionRate}%) | benign_cases=${BENIGN_CASES.length} false_positives=${falsePositives} (${falsePositiveRate}%)`
  );
});

test('Aho-Corasick scales to 6,000 restricted keywords within milliseconds', () => {
  const largeDict = [
    ...SAMPLE_DICTIONARY,
    ...Array.from({ length: 6000 }, (_, i) => `blockedterm${i}`),
  ];

  const t0 = performance.now();
  const trie = new AhoCorasickModerationTrie(largeDict);
  const compileMs = performance.now() - t0;

  const t1 = performance.now();
  const hit = trie.scan('Checking post with blockedterm4999 inside');
  const clean = trie.scan('Normal SRM AP campus post about hackathons and DBMS');
  const scanMs = performance.now() - t1;

  assert.equal(hit.flagged, true);
  assert.equal(clean.flagged, false);
  assert.ok(compileMs < 2000, `Expected compile < 2000ms, got ${compileMs.toFixed(1)}ms`);
  assert.ok(scanMs < 50, `Expected scan < 50ms, got ${scanMs.toFixed(1)}ms`);
  console.log(
    `[moderation-scale] keywords=${largeDict.length} compileMs=${compileMs.toFixed(1)} scanMs=${scanMs.toFixed(2)}`
  );
});
