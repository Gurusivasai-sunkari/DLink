/**
 * Modular Node.js Aho-Corasick Multi-Pattern Moderation Engine.
 * Supports 5,000–6,000+ restricted keywords with:
 * - Lowercase & NFKC/diacritic/zero-width Unicode normalization
 * - Configurable leetspeak substitutions
 * - Repeated-character collapsing
 * - Punctuation/spacing obfuscation handling
 * - Word-boundary & safe-context false-positive protection
 */

export interface ModerationConfig {
  leetMap?: Record<string, string>;
  safeWords?: string[];
  maxWordBoundaryLength?: number;
}

export interface ModerationCheckResult {
  flagged: boolean;
  matchedWords: string[];
  normalizedText: string;
}

const DEFAULT_LEET_MAP: Record<string, string> = {
  '@': 'a',
  '4': 'a',
  '3': 'e',
  '1': 'i',
  '!': 'i',
  '0': 'o',
  '$': 's',
  '5': 's',
  '7': 't',
};

interface TrieNode {
  children: Map<string, number>;
  fail: number;
  outputs: string[];
}

export function normalizeForModeration(
  input: string,
  leetMap: Record<string, string> = DEFAULT_LEET_MAP
): string {
  // Strip zero-width/invisible characters and combining diacritics
  let text = input
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .normalize('NFKC')
    .toLowerCase();

  // Apply configurable leetspeak substitutions
  let substituted = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    substituted += leetMap[ch] ?? ch;
  }

  // Collapse 2+ consecutive identical letters to 1 (e.g., "baaaad" -> "bad")
  // while keeping normal whitespace separation
  return substituted
    .replace(/([a-z])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Collapses separator obfuscations between single letters (e.g. "d.o.x.x" -> "doxx",
 * "h-a-r-a-s-s" -> "harass", "d o x x" -> "doxx") without merging whole normal words.
 */
export function collapseSeparatedObfuscations(normalized: string): string {
  return normalized.replace(
    /\b(?:[a-z0-9](?:[\s._\-*]+)){2,}[a-z0-9]\b/g,
    (match) => match.replace(/[\s._\-*]+/g, '')
  );
}

function isWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[a-z0-9_]/i.test(ch);
}

export class AhoCorasickModerationTrie {
  private nodes: TrieNode[] = [{ children: new Map(), fail: 0, outputs: [] }];
  private config: Required<ModerationConfig>;

  constructor(keywords: string[], config: ModerationConfig = {}) {
    this.config = {
      leetMap: config.leetMap ?? DEFAULT_LEET_MAP,
      safeWords: (config.safeWords ?? []).map((w) => w.toLowerCase()),
      maxWordBoundaryLength: config.maxWordBoundaryLength ?? 10,
    };

    const seen = new Set<string>();
    for (const raw of keywords) {
      const pattern = normalizeForModeration(raw, this.config.leetMap);
      if (!pattern || seen.has(pattern)) continue;
      seen.add(pattern);
      this.insert(pattern);
    }
    this.buildFailureLinks();
  }

  private insert(pattern: string): void {
    let state = 0;
    for (let i = 0; i < pattern.length; i++) {
      const ch = pattern[i];
      let next = this.nodes[state].children.get(ch);
      if (next === undefined) {
        next = this.nodes.length;
        this.nodes[state].children.set(ch, next);
        this.nodes.push({ children: new Map(), fail: 0, outputs: [] });
      }
      state = next;
    }
    this.nodes[state].outputs.push(pattern);
  }

  private buildFailureLinks(): void {
    const queue: number[] = [];
    for (const childState of this.nodes[0].children.values()) {
      this.nodes[childState].fail = 0;
      queue.push(childState);
    }

    let head = 0;
    while (head < queue.length) {
      const current = queue[head++];
      const currentNode = this.nodes[current];

      for (const [ch, nextState] of currentNode.children.entries()) {
        let fallback = currentNode.fail;
        while (fallback !== 0 && !this.nodes[fallback].children.has(ch)) {
          fallback = this.nodes[fallback].fail;
        }
        const failTarget = this.nodes[fallback].children.get(ch) ?? 0;
        this.nodes[nextState].fail = failTarget;
        if (this.nodes[failTarget].outputs.length > 0) {
          this.nodes[nextState].outputs.push(...this.nodes[failTarget].outputs);
        }
        queue.push(nextState);
      }
    }
  }

  private scanNormalized(normalized: string, matchedSet: Set<string>): void {
    let state = 0;
    for (let i = 0; i < normalized.length; i++) {
      const ch = normalized[i];
      while (state !== 0 && !this.nodes[state].children.has(ch)) {
        state = this.nodes[state].fail;
      }
      state = this.nodes[state].children.get(ch) ?? 0;

      const outputs = this.nodes[state].outputs;
      for (let k = 0; k < outputs.length; k++) {
        const word = outputs[k];
        const startIdx = i - word.length + 1;
        const before = startIdx > 0 ? normalized[startIdx - 1] : undefined;
        const after = i + 1 < normalized.length ? normalized[i + 1] : undefined;

        // Enforce word boundaries on single-token patterns up to maxWordBoundaryLength
        // to prevent substring false positives (e.g., "ass" in "assessment" or "class").
        if (!word.includes(' ') && word.length <= this.config.maxWordBoundaryLength) {
          if (isWordChar(before) || isWordChar(after)) {
            continue;
          }
        }

        // Context check: ignore if the surrounding token is in safeWords
        if (this.config.safeWords.includes(word)) {
          continue;
        }

        matchedSet.add(word);
      }
    }
  }

  scan(text: string): ModerationCheckResult {
    const normalized = normalizeForModeration(text, this.config.leetMap);
    if (!normalized) {
      return { flagged: false, matchedWords: [], normalizedText: '' };
    }

    const matchedSet = new Set<string>();
    this.scanNormalized(normalized, matchedSet);

    const collapsed = collapseSeparatedObfuscations(normalized).replace(
      /([a-z])\1+/g,
      '$1'
    );
    if (collapsed !== normalized) {
      this.scanNormalized(collapsed, matchedSet);
    }

    const matchedWords = Array.from(matchedSet);
    return {
      flagged: matchedWords.length > 0,
      matchedWords,
      normalizedText: normalized,
    };
  }
}

let cachedTrie: AhoCorasickModerationTrie | null = null;
let cachedVersionKey = '';

export function checkTextModeration(
  text: string,
  keywords: string[],
  versionKey: string,
  config?: ModerationConfig
): ModerationCheckResult {
  if (!text || keywords.length === 0) {
    return { flagged: false, matchedWords: [], normalizedText: '' };
  }
  if (!cachedTrie || cachedVersionKey !== versionKey) {
    cachedTrie = new AhoCorasickModerationTrie(keywords, config);
    cachedVersionKey = versionKey;
  }
  return cachedTrie.scan(text);
}
