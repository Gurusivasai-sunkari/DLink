export const PEEP_COUNT = 20;

export const GARMENT_PALETTE = [
  '#82EDA7', // mint
  '#FDCDDD', // blush
  '#F5BBFC', // lavender
  '#AEFBFE', // cyan
  '#FFFF95', // warm yellow
];

let _LOADED_PEEPS: string[] | null = null;
let _LOAD_PROMISE: Promise<string[]> | null = null;
const _BLOB_CACHE = new Map<string, string>();

/**
 * Dynamically load all 20 Open Peeps SVGs in a single async chunk so they are
 * excluded from the initial LandingPage JavaScript bundle.
 * Shares one in-flight promise to avoid duplicate requests.
 */
export function loadPeeps(): Promise<string[]> {
  if (_LOADED_PEEPS) return Promise.resolve(_LOADED_PEEPS);
  if (!_LOAD_PROMISE) {
    _LOAD_PROMISE = import('./peepData')
      .then((m) => {
        _LOADED_PEEPS = m.RAW_PEEPS;
        return _LOADED_PEEPS;
      })
      .catch((err) => {
        _LOAD_PROMISE = null;
        throw err;
      });
  }
  return _LOAD_PROMISE;
}

export function arePeepsLoaded(): boolean {
  return _LOADED_PEEPS !== null;
}

/**
 * Selectively recolour a local Open Peeps SVG:
 * - Ink (#000000 / black) -> #03594E (deep teal)
 * - Body garment 🎨-Background -> garmentColor (mint, blush, lavender, cyan, warm yellow)
 * - Head 🎨-Background -> #FAF8F4 (opaque cream so background people never show through faces)
 * - White sticker outline flood-color -> #FAF8F4
 */
export function getRecolouredPeepBlobUrl(peepIdx: number, garmentColor: string): string {
  if (!_LOADED_PEEPS || _LOADED_PEEPS.length === 0) return '';
  const safeIdx = ((peepIdx % _LOADED_PEEPS.length) + _LOADED_PEEPS.length) % _LOADED_PEEPS.length;
  const key = `${safeIdx}|${garmentColor}`;
  const cached = _BLOB_CACHE.get(key);
  if (cached) return cached;

  let svg = _LOADED_PEEPS[safeIdx];
  svg = svg
    .replace(/#000000|#000(?![0-9a-fA-F])/gi, '#03594E')
    .replace(/flood-color="#FFFFFF"/gi, 'flood-color="#FAF8F4"');

  let bgIndex = 0;
  svg = svg.replace(/(id="🎨-Background"\s+fill=")#FFFFFF(")/gi, (_m, p1, p2) => {
    bgIndex += 1;
    return bgIndex === 1 ? `${p1}${garmentColor}${p2}` : `${p1}#FAF8F4${p2}`;
  });
  if (bgIndex === 0) {
    svg = svg.replace(/(fill=")#FFFFFF("(?=\s+id="🎨-Background"))/gi, (_m, p1, p2) => {
      bgIndex += 1;
      return bgIndex === 1 ? `${p1}${garmentColor}${p2}` : `${p1}#FAF8F4${p2}`;
    });
  }

  const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  _BLOB_CACHE.set(key, blobUrl);
  return blobUrl;
}

/**
 * Revoke all cached Blob URLs when the crowd scene unmounts so memory is
 * released cleanly. Safe under React StrictMode repeated mount/unmount.
 */
export function releasePeepBlobs(): void {
  for (const url of _BLOB_CACHE.values()) {
    URL.revokeObjectURL(url);
  }
  _BLOB_CACHE.clear();
}
