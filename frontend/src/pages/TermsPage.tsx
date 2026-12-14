import React from 'react';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { DLinkLogo } from '../components/DLinkLogo';

interface TermsPageProps {
  onBack: () => void;
  onNavigatePrivacy: () => void;
}

export const TermsPage: React.FC<TermsPageProps> = ({
  onBack,
  onNavigatePrivacy,
}) => {
  return (
    <div className="min-h-screen bg-[#F3F1EC] text-[#111827]">
      <header className="sticky top-0 z-20 border-b border-[#E2DFD7] bg-[#FDFCFA]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E2DFD7] bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] hover:bg-[#F3F1EC] transition cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back
            </button>
            <DLinkLogo compact showCampusTag={false} />
          </div>

          <button
            type="button"
            onClick={onNavigatePrivacy}
            className="text-xs font-semibold text-[#4F46E5] hover:underline cursor-pointer"
          >
            Privacy Policy →
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <article className="rounded-3xl border border-[#E2DFD7] bg-[#FDFCFA] p-6 sm:p-10 shadow-xs space-y-8">
          <header className="space-y-3 border-b border-[#E2DFD7] pb-6">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2DFD7] bg-[#F3F1EC] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#374151]">
              <ShieldCheck className="h-3.5 w-3.5 text-[#4F46E5]" />
              Platform Governance
            </span>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#111827]">
              Terms &amp; Conditions
            </h1>
            <p className="text-sm text-[#374151] leading-relaxed">
              These Terms &amp; Conditions govern your access to and participation in DLink, a campus student community platform for discussions, study collaboration, communities, and campus life.
            </p>
            <p className="text-xs text-[#6B7280]">
              Effective Date: December 2026 • Version 1.0
            </p>
          </header>

          <section className="space-y-2.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#111827]">
              1. Account Eligibility &amp; Authentic Identity
            </h2>
            <p className="text-sm text-[#374151] leading-relaxed">
              DLink is built for campus students and authorized platform staff. When creating an account, you agree to provide accurate registration details and maintain only one personal account.
            </p>
            <ul className="list-disc pl-5 space-y-1.5 text-sm text-[#374151] leading-relaxed">
              <li>You must sign in using your own verified credentials and must not impersonate another student, faculty member, or organization.</li>
              <li>You are responsible for safeguarding your active session and any activity carried out from your account.</li>
            </ul>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#111827]">
              2. Community Safety Rules
            </h2>
            <p className="text-sm text-[#374151] leading-relaxed">
              Every member is expected to keep DLink constructive, respectful, and safe across feeds, comments, study threads, Fun Zone drops, and community chats. The following are strictly prohibited:
            </p>
            <ul className="list-disc pl-5 space-y-1.5 text-sm text-[#374151] leading-relaxed">
              <li>
                <strong>Hate Speech &amp; Harassment:</strong> Slurs, targeted harassment, bullying, intimidation, or threats against any individual or group.
              </li>
              <li>
                <strong>Doxxing &amp; Privacy Violations:</strong> Sharing another person&apos;s private contact details, residential information, or non-consensual photos.
              </li>
              <li>
                <strong>Illegal or NSFW Media:</strong> Uploading sexually explicit material, graphic violence, illegal content, spam, or malicious links.
              </li>
            </ul>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#111827]">
              3. User Responsibility for Posts &amp; Anonymous Mode
            </h2>
            <p className="text-sm text-[#374151] leading-relaxed">
              You retain responsibility for all text, images, polls, and replies you submit to DLink. Where anonymous posting is offered (such as confessions or select campus threads), your identity is hidden from peers in the public interface, but anonymous posts remain subject to platform safety standards and moderation review.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#111827]">
              4. DLink Governance &amp; Moderation Rights
            </h2>
            <p className="text-sm text-[#374151] leading-relaxed">
              To protect the campus community, DLink Governance and authorized Administrators reserve the right to review reported or flagged content and take enforcement action when these Terms are violated.
            </p>
            <ul className="list-disc pl-5 space-y-1.5 text-sm text-[#374151] leading-relaxed">
              <li>Content that breaches community safety rules may be hidden or removed without prior notice.</li>
              <li>Accounts involved in repeated or severe violations may receive strikes, temporary posting restrictions, or permanent suspension, subject to internal appeal review.</li>
            </ul>
          </section>

          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2DFD7] pt-6 text-xs text-[#6B7280]">
            <span>© {new Date().getFullYear()} DLink</span>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={onNavigatePrivacy}
                className="font-semibold text-[#4F46E5] hover:underline cursor-pointer"
              >
                Read Privacy Policy
              </button>
              <button
                type="button"
                onClick={onBack}
                className="font-semibold text-[#111827] hover:underline cursor-pointer"
              >
                Return to DLink
              </button>
            </div>
          </footer>
        </article>
      </main>
    </div>
  );
};
