import React, { useEffect, useRef, useState } from 'react';

interface GoogleSignInButtonProps {
  onCredential: (idToken: string) => Promise<void> | void;
  size?: 'small' | 'medium' | 'large';
  shape?: 'rectangular' | 'pill';
  text?: 'signin_with' | 'signup_with' | 'continue_with';
  width?: number;
}

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '')
  .trim()
  .replace(/^["']|["']$/g, '');

let gsiInitialized = false;
let activeCredentialHandler: ((idToken: string) => Promise<void> | void) | null = null;

export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  onCredential,
  size = 'medium',
  shape = 'rectangular',
  text = 'signin_with',
  width = 216,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [unconfiguredNotice, setUnconfiguredNotice] = useState(false);

  const handlerRef = useRef(onCredential);
  handlerRef.current = onCredential;

  useEffect(() => {
    activeCredentialHandler = async (token: string) => {
      setStatusError(null);
      setSubmitting(true);
      try {
        await handlerRef.current(token);
      } catch (err) {
        setStatusError(
          err instanceof Error ? err.message : 'Google Sign-In failed.'
        );
      } finally {
        setSubmitting(false);
      }
    };
  }, [onCredential]);

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID || !containerRef.current) return;

    const renderGsi = () => {
      const gsi = (window as any).google?.accounts?.id;
      if (!gsi || !containerRef.current) return;
      try {
        if (!gsiInitialized) {
          gsi.initialize({
            client_id: GOOGLE_CLIENT_ID,
            callback: async (resp: { credential?: string }) => {
              if (!resp?.credential) {
                setStatusError('Google Sign-In was cancelled or did not return an ID token.');
                return;
              }
              if (activeCredentialHandler) {
                await activeCredentialHandler(resp.credential);
              }
            },
          });
          gsiInitialized = true;
        }
        containerRef.current.innerHTML = '';
        gsi.renderButton(containerRef.current, {
          theme: 'outline',
          size,
          shape,
          width,
          text,
        });
      } catch {
        setStatusError('Unable to initialize Google Sign-In.');
      }
    };

    if ((window as any).google?.accounts?.id) {
      renderGsi();
      return;
    }

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', renderGsi);
      return () => existing.removeEventListener('load', renderGsi);
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = renderGsi;
    script.onerror = () => setStatusError('Failed to load Google Sign-In script.');
    document.head.appendChild(script);
  }, []);

  if (!GOOGLE_CLIENT_ID) {
    return (
      <div className="space-y-2.5">
        <button
          type="button"
          onClick={() => setUnconfiguredNotice(true)}
          className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-[#E7E3DC] bg-white px-4 py-2.5 text-xs font-semibold text-[#20211F] shadow-xs transition hover:bg-[#F5F2EC] cursor-pointer"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#4285F4"
              d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
            />
            <path
              fill="#34A853"
              d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
            />
            <path
              fill="#FBBC05"
              d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
            />
            <path
              fill="#EA4335"
              d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
            />
          </svg>
          Continue with Google
        </button>
        {unconfiguredNotice && (
          <div
            role="alert"
            className="rounded-xl border border-[#E6C7BE] bg-[#FDF5F3] px-3.5 py-2.5 text-left text-[11px] leading-relaxed text-[#9E4735]"
          >
            Google authentication is not configured yet. Set{' '}
            <code className="rounded bg-white px-1 py-0.5 font-mono text-[10px] text-[#20211F] border border-[#E7E3DC]">
              VITE_GOOGLE_CLIENT_ID
            </code>{' '}
            in <code className="font-mono text-[10px]">frontend/.env</code> to sign in with Google.
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="px-1 py-1">
      <div ref={containerRef} className="min-h-[36px] flex justify-center" />
      {submitting && (
        <p className="mt-1.5 text-[11px] text-[#77766F] text-center">
          Signing in with Google...
        </p>
      )}
      {statusError && (
        <p role="alert" className="mt-1.5 text-[11px] text-[#9E4735] text-center">
          {statusError}
        </p>
      )}
    </div>
  );
};
