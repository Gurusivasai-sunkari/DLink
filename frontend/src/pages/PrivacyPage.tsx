import React from 'react';
import { ArrowLeft, Lock } from 'lucide-react';
import { DLinkLogo } from '../components/DLinkLogo';

interface PrivacyPageProps {
  onBack: () => void;
  onNavigateTerms: () => void;
}

export const PrivacyPage: React.FC<PrivacyPageProps> = ({
  onBack,
  onNavigateTerms,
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
            onClick={onNavigateTerms}
            className="text-xs font-semibold text-[#4F46E5] hover:underline cursor-pointer"
          >
            Terms &amp; Conditions →
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <article className="rounded-3xl border border-[#E2DFD7] bg-[#FDFCFA] p-6 sm:p-10 shadow-xs space-y-8">
          <header className="space-y-3 border-b border-[#E2DFD7] pb-6">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2DFD7] bg-[#F3F1EC] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#374151]">
              <Lock className="h-3.5 w-3.5 text-[#4F46E5]" />
              Data &amp; Privacy
            </span>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#111827]">
              Privacy Policy
            </h1>
            <p className="text-sm text-[#374151] leading-relaxed">
              This Privacy Policy explains what information DLink collects when you sign in and participate in the campus community, how it is used, and how you can manage or delete your data.
            </p>
            <p className="text-xs text-[#6B7280]">
              Effective Date: December 2026 • Version 1.0
            </p>
          </header>

          <section className="space-y-2.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#111827]">
              1. Sign-In Data We Collect
            </h2>
            <p className="text-sm text-[#374151] leading-relaxed">
              When you authenticate with DLink, we collect the core identity details needed to establish your student profile:
            </p>
            <ul className="list-disc pl-5 space-y-1.5 text-sm text-[#374151] leading-relaxed">
              <li>
                <strong>Name &amp; Handle:</strong> Your display name and community handle shown on non-anonymous posts and replies.
              </li>
              <li>
                <strong>Email Address:</strong> Your sign-in email used for account authentication, security verification, and account recovery.
              </li>
              <li>
                <strong>Profile Avatar:</strong> Your profile picture or initials badge displayed alongside your account.
              </li>
            </ul>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#111827]">
              2. User-Uploaded Posts &amp; Media
            </h2>
            <p className="text-sm text-[#374151] leading-relaxed">
              Content you voluntarily create—including Home feed posts, comments, replies, study doubts, community messages, Fun Zone drops, and uploaded images—is stored to display within the DLink platform and deliver core community features. When you post anonymously, your display identity is withheld from regular peer views, while moderation records remain accessible to authorized DLink Governance reviewers for safety enforcement.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#111827]">
              3. Strict No-Selling of User Data
            </h2>
            <p className="text-sm text-[#374151] leading-relaxed">
              DLink does <strong>not</strong> sell, rent, or trade your personal information, email address, or uploaded content to third-party advertisers, marketers, or data brokers. Your data is used strictly to operate and protect the campus platform.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#111827]">
              4. Basic Session &amp; Storage Usage
            </h2>
            <p className="text-sm text-[#374151] leading-relaxed">
              DLink uses essential authentication tokens and browser local storage solely to keep you signed in, remember your interface preferences (such as anonymous posting defaults or seen-post rotation), and maintain responsive session state across pages.
            </p>
          </section>

          <section className="space-y-2.5">
            <h2 className="font-display text-base sm:text-lg font-bold text-[#111827]">
              5. Requesting Account or Data Deletion
            </h2>
            <p className="text-sm text-[#374151] leading-relaxed">
              You can archive or delete individual non-anonymous posts from your profile at any time. To request permanent deletion of your account or associated personal data, use the privacy controls in <strong>Settings &amp; Privacy</strong> when signed in or submit a deletion request to DLink Governance through the platform administration channel. Verified deletion requests are processed promptly, except where brief retention is required for active safety or moderation records.
            </p>
          </section>

          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2DFD7] pt-6 text-xs text-[#6B7280]">
            <span>© {new Date().getFullYear()} DLink</span>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={onNavigateTerms}
                className="font-semibold text-[#4F46E5] hover:underline cursor-pointer"
              >
                Read Terms &amp; Conditions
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
