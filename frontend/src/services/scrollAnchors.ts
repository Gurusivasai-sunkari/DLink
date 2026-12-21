// DOM references are refreshed only when anchor-bearing content changes. Layout
// is always read fresh, so image decoding and variable card heights stay safe.
export function createScrollAnchors(surface: HTMLElement) {
  let dirty = true;
  let nodes: HTMLElement[] = [];
  const byId = new Map<string, HTMLElement>();
  let observer: MutationObserver | undefined;
  function refresh() {
    if (!dirty) return;
    nodes = Array.from(surface.querySelectorAll<HTMLElement>('[data-scroll-anchor]'));
    byId.clear();
    for (const node of nodes) if (node.dataset.scrollAnchor) byId.set(node.dataset.scrollAnchor, node);
    dirty = false;
  }
  if (typeof MutationObserver !== 'undefined') {
    const carriesAnchor = (node: Node) => node instanceof Element &&
      (node.matches('[data-scroll-anchor]') || Boolean(node.querySelector('[data-scroll-anchor]')));
    observer = new MutationObserver((records) => {
      if (records.some((record) => record.type === 'attributes' ||
        [...record.addedNodes, ...record.removedNodes].some(carriesAnchor))) dirty = true;
    });
    observer.observe(surface, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-scroll-anchor'] });
  }
  return {
    find(id: string) { refresh(); return byId.get(id); },
    visible(height: number, inset = 80) {
      refresh();
      // Anchor rows follow document order (including row-major card grids).
      // Binary search avoids a full layout scan and reaches arbitrarily late pages.
      let low = 0; let high = nodes.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (nodes[middle].getBoundingClientRect().bottom <= inset) low = middle + 1;
        else high = middle;
      }
      for (let i = low; i < Math.min(nodes.length, low + 6); i++) {
        const node = nodes[i]; const rect = node.getBoundingClientRect();
        if (rect.height === 0 && rect.width === 0) continue;
        if (rect.bottom > inset && rect.top < height) return { anchor: node.dataset.scrollAnchor, offset: rect.top };
      }
      return undefined;
    },
    invalidate() { dirty = true; },
    dispose() { observer?.disconnect(); nodes = []; byId.clear(); },
  };
}
