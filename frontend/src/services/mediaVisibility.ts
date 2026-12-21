// One observer for mounted, distant private-image placeholders. Native image
// lazy-loading cannot defer the signed-URL lookup that precedes an img src.
export function createMediaVisibility() {
  const waiting = new Map<Element, () => void>();
  let observer: IntersectionObserver | undefined;
  function release(target: Element) {
    waiting.delete(target); observer?.unobserve(target);
    if (!waiting.size) { observer?.disconnect(); observer = undefined; }
  }
  return {
    observe(target: Element, ready: () => void) {
      if (typeof IntersectionObserver === 'undefined') { ready(); return () => {}; }
      const rect = target.getBoundingClientRect();
      if (rect.height > 0 && rect.bottom >= -600 && rect.top <= window.innerHeight + 600) { ready(); return () => {}; }
      if (!observer) observer = new IntersectionObserver((entries) => {
        for (const entry of entries) if (entry.isIntersecting) {
          const callback = waiting.get(entry.target);
          if (callback) { release(entry.target); callback(); }
        }
      }, { rootMargin: '600px', threshold: 0 });
      waiting.set(target, ready); observer.observe(target);
      return () => { if (waiting.get(target) === ready) release(target); };
    },
    size: () => waiting.size,
  };
}
export const mediaVisibility = createMediaVisibility();
