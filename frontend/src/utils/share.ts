export interface SharePayload {
  title: string;
  text: string;
  url: string;
}

export type ShareOutcome = 'native' | 'fallback' | 'aborted';

/**
 * Invokes the native OS share sheet on supported mobile/desktop browsers
 * (`navigator.share`). Silently ignores user cancellation (`AbortError`), and
 * signals `'fallback'` when native sharing is unavailable.
 */
export async function sharePost(payload: SharePayload): Promise<ShareOutcome> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: payload.title,
        text: payload.text,
        url: payload.url,
      });
      return 'native';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'aborted';
      }
      return 'fallback';
    }
  }
  return 'fallback';
}
