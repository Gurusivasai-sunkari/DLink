/**
 * Fast Aho-Corasick multi-pattern string matching engine for DLink content moderation.
 * Designed to evaluate text against 5,000–6,000+ blocked keywords in milliseconds.
 */

export interface ModerationCheckResult {
  flagged: boolean;
  matchedWords: string[];
}

interface TrieNode {
  children: Map<string, number>;
  fail: number;
  outputs: string[];
}

function normalizeForModeration(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();
}

function isWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[a-z0-9_]/i.test(ch);
}

export class AhoCorasickModerationTrie {
  private nodes: TrieNode[] = [{ children: new Map(), fail: 0, outputs: [] }];

  constructor(keywords: string[]) {
    const seenPatterns = new Set<string>();

    for (const raw of keywords) {
      const pattern = normalizeForModeration(raw);
      if (!pattern || seenPatterns.has(pattern)) continue;
      seenPatterns.add(pattern);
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

  scan(text: string): ModerationCheckResult {
    const normalized = normalizeForModeration(text);
    if (!normalized) {
      return { flagged: false, matchedWords: [] };
    }

    const matchedSet = new Set<string>();
    let state = 0;

    for (let i = 0; i < normalized.length; i++) {
      const ch = normalized[i];
      while (state !== 0 && !this.nodes[state].children.has(ch)) {
        state = this.nodes[state].fail;
      }
      state = this.nodes[state].children.get(ch) ?? 0;

      const outputs = this.nodes[state].outputs;
      if (outputs.length > 0) {
        for (let k = 0; k < outputs.length; k++) {
          const word = outputs[k];
          // Enforce whole-token boundaries for very short patterns (<= 3 chars)
          // to avoid noisy substring false positives on common words.
          if (word.length <= 3) {
            const startIdx = i - word.length + 1;
            const before = startIdx > 0 ? normalized[startIdx - 1] : undefined;
            const after = i + 1 < normalized.length ? normalized[i + 1] : undefined;
            if (isWordChar(before) || isWordChar(after)) {
              continue;
            }
          }
          matchedSet.add(word);
        }
      }
    }

    const matchedWords = Array.from(matchedSet);
    return {
      flagged: matchedWords.length > 0,
      matchedWords,
    };
  }
}

let cachedKeywordsRef: string[] | null = null;
let cachedKeywordsLength = -1;
let cachedTrie: AhoCorasickModerationTrie | null = null;

function getOrCompileTrie(keywords: string[]): AhoCorasickModerationTrie {
  if (
    cachedTrie &&
    cachedKeywordsRef === keywords &&
    cachedKeywordsLength === keywords.length
  ) {
    return cachedTrie;
  }
  const trie = new AhoCorasickModerationTrie(keywords);
  cachedKeywordsRef = keywords;
  cachedKeywordsLength = keywords.length;
  cachedTrie = trie;
  return trie;
}

/**
 * Checks input text against a list of blocked moderation keywords using Aho-Corasick.
 */
export function checkContentModeration(
  text: string,
  keywords: string[]
): ModerationCheckResult {
  if (!text || keywords.length === 0) {
    return { flagged: false, matchedWords: [] };
  }
  const trie = getOrCompileTrie(keywords);
  return trie.scan(text);
}
