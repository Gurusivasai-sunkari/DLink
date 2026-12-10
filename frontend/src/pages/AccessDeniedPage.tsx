import React, { useEffect, useState } from 'react';
import { ArrowLeft, ShieldAlert } from 'lucide-react';

interface AccessDeniedPageProps {
  onRedirectHome: () => void;
  redirectSeconds?: number;
}

export const AccessDeniedPage: React.FC<AccessDeniedPageProps> = ({
  onRedirectHome,
  redirectSeconds = 3,
}) => {
  const [secondsLeft, setSecondsLeft] = useState(redirectSeconds);

  useEffect(() => {
    if (secondsLeft <= 0) {
      onRedirectHome();
      return;
    }
    const timer = window.setTimeout(() => {
      setSecondsLeft((prev) => prev - 1);
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [secondsLeft, onRedirectHome]);

  return (
    <div className="mx-auto max-w-xl py-8">
      <section className="rounded-2xl border border-rose-200 bg-white p-6 sm:p-8 text-center shadow-xs">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 border border-rose-100">
          <ShieldAlert className="h-7 w-7" />
        </div>

        <span className="mt-4 inline-flex items-center rounded-full bg-rose-50 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-rose-700 border border-rose-200">
          403 • Access Denied
        </span>

        <h1 className="mt-3 font-display text-2xl font-bold text-[#20211F]">
          Admin Console Restricted
        </h1>

        <p className="mt-2 text-sm text-[#55544E] leading-relaxed">
          You are signed in with a standard <strong>Student</strong> account. Moderation queues, platform reports, and administrative controls are strictly restricted to authorized campus administrators.
        </p>

        <div className="mt-5 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] px-4 py-3 text-xs text-[#55544E]">
          Redirecting you safely to the Home dashboard in{' '}
          <span className="font-mono font-bold text-[#526457]">{secondsLeft}s</span>...
        </div>

        <div className="mt-6 flex justify-center">
          <button
            type="button"
            onClick={onRedirectHome}
            className="inline-flex items-center gap-2 rounded-xl bg-[#20211F] px-5 py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-[#333532] transition"
          >
            <ArrowLeft className="h-4 w-4" />
            Return to Home Now
          </button>
        </div>
      </section>
    </div>
  );
};
