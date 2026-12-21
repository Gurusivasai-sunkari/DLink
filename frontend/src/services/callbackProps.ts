// Stable event bridges, with the implementation replaced only after a React
// commit. Ordinary props still participate in React.memo's default comparison.
export function createCallbackProps(owns: () => boolean = () => true) {
  const bridges = new Map<string, (...args: unknown[]) => unknown>();
  let committed: Record<string, unknown> | undefined;
  return {
    render<T extends object>(props: T): T {
      const next = { ...props } as Record<string, unknown>;
      for (const key of Object.keys(next)) {
        if (typeof next[key] !== 'function') continue;
        let bridge = bridges.get(key);
        if (!bridge) {
          bridge = (...args) => {
            const action = committed?.[key];
            if (owns() && typeof action === 'function') return action(...args);
          };
          bridges.set(key, bridge);
        }
        next[key] = bridge;
      }
      return next as T;
    },
    commit(props: object) { committed = props as Record<string, unknown>; },
    dispose() { committed = undefined; },
  };
}
