import { useLayoutEffect, useState } from 'react';
import { createCallbackProps } from '../services/callbackProps';
import { sessionBoundary } from '../services/sessionBoundary';

export function useCallbackProps<T extends object>(props: T): T {
  const [bridge] = useState(() => {
    const { signal } = sessionBoundary.capture();
    return createCallbackProps(() => !signal.aborted);
  });
  useLayoutEffect(() => { bridge.commit(props); });
  useLayoutEffect(() => () => bridge.dispose(), [bridge]);
  return bridge.render(props);
}
