type Listener = (activeCount: number) => void;

let activeCount = 0;
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) {
    listener(activeCount);
  }
}

export const loadingProgress = {
  start(): () => void {
    activeCount += 1;
    emit();
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      activeCount = Math.max(0, activeCount - 1);
      emit();
    };
  },
  pulse(durationMs = 260): void {
    const done = this.start();
    window.setTimeout(done, durationMs);
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    listener(activeCount);
    return () => {
      listeners.delete(listener);
    };
  },
};
