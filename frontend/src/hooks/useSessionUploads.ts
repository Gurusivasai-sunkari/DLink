import { useEffect, useRef } from 'react';
import { sessionBoundary } from '../services/sessionBoundary';

export function useSessionUploads() {
  const controllers = useRef(new Set<AbortController>());
  const previews = useRef(new Set<string>());
  useEffect(() => {
    const { signal } = sessionBoundary.capture();
    const dispose = () => {
      controllers.current.forEach((controller) => controller.abort());
      controllers.current.clear();
      previews.current.forEach((url) => URL.revokeObjectURL(url));
      previews.current.clear();
    };
    signal.addEventListener('abort', dispose, { once: true });
    return () => {
      signal.removeEventListener('abort', dispose);
      dispose();
    };
  }, []);
  return { controllers: controllers.current, previews: previews.current };
}
