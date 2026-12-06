import React from 'react';
import { ArrowLeft, ShieldCheck } from 'lucide-react';

interface DevAdminLoginPageProps {
  onActivateDevAdmin: () => void;
  onBackHome: () => void;
}

/**
 * Strictly development-only, localhost-only mock admin sign-in view.
 * Never linked in the student navigation and blocked on non-local hosts / production builds.
 */
export const DevAdminLoginPage: React.FC<DevAdminLoginPageProps> = ({
  onActivateDevAdmin,
  onBackHome,
}) => {
  return (
    <div className="mx-auto max-w-md py-8">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-indigo-300">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-indigo-600">
              Local Dev Only
            </span>
            <h1 className="font-display text-lg font-bold text-[#17171B]">
              Mock Admin Session
            </h1>
          </div>
        </div>

        <p className="text-xs text-[#525260] leading-relaxed">
          This development-only endpoint is restricted to <code className="font-mono">localhost</code> in <code className="font-mono">DEV</code> mode. Production builds and remote devices cannot access it.
        </p>

        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            onClick={onActivateDevAdmin}
            className="w-full rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition"
          >
            Sign In as Mock Admin
          </button>
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#E4E4EA] px-4 py-2 text-xs font-semibold text-[#525260] hover:bg-slate-50 transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Return to Student Home
          </button>
        </div>
      </section>
    </div>
  );
};
