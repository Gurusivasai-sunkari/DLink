import React, { useEffect, useRef, useState } from 'react';

interface GoogleSignInButtonProps {
  onCredential: (idToken: string) => Promise<void> | void;
}

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();

export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  onCredential,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID || !containerRef.current) return;

    const renderGsi = () => {
      const gsi = (window as any).google?.accounts?.id;
      if (!gsi || !containerRef.current) return;
      try {
        gsi.initialize({
          client_id: GOOGLE_CLIENT_ID,
          hosted_domain: 'srmapu.edu.in',
          callback: (resp: { credential?: string }) => {
            if (resp?.credential) {
              onCredential(resp.credential);
            } else {
              setStatusError('Google Sign-In did not return an ID token.');
            }
          },
        });
        containerRef.current.innerHTML = '';
        gsi.renderButton(containerRef.current, {
          theme: 'outline',
          size: 'medium',
          width: 216,
          text: 'signin_with',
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
  }, [onCredential]);

  if (!GOOGLE_CLIENT_ID) {
    return (
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-[11px] text-slate-600">
        Google Sign-In (`@srmapu.edu.in`) requires <code className="font-mono">VITE_GOOGLE_CLIENT_ID</code>.
      </div>
    );
  }

  return (
    <div className="px-1 py-1">
      <div ref={containerRef} className="min-h-[36px] flex justify-center" />
      {statusError && (
        <p className="mt-1 text-[10px] text-rose-600 text-center">{statusError}</p>
      )}
    </div>
  );
};
