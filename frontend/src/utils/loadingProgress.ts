import { sessionBoundary } from '../services/sessionBoundary';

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
    const { signal } = sessionBoundary.capture();
    let ended = false;
    const done = () => {
      if (ended) return;
      ended = true;
      signal.removeEventListener('abort', done);
      activeCount = Math.max(0, activeCount - 1);
      emit();
    };
    signal.addEventListener('abort', done, { once: true });
    return done;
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
