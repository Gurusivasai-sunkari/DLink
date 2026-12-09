import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { UserProfile } from '../types';
import { apiClient } from '../services/api';
import { DLinkLogo } from '../components/DLinkLogo';
import { TermsModal } from '../components/TermsModal';

interface OnboardingPageProps {
  user: UserProfile;
  onCompleted: (updatedUser: UserProfile) => void;
  onSignOut: () => void;
}

export const OnboardingPage: React.FC<OnboardingPageProps> = ({
  user,
  onCompleted,
  onSignOut,
}) => {
  const [collegeEmail, setCollegeEmail] = useState(user.collegeEmail || '');
  const [registrationNumber, setRegistrationNumber] = useState(
    user.registrationNumber || ''
  );
  const [officialName, setOfficialName] = useState(user.officialName || '');
  const [displayName, setDisplayName] = useState(user.displayName || '');
  const [dateOfBirth, setDateOfBirth] = useState(user.dateOfBirth || '');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (
      !collegeEmail.trim() ||
      !registrationNumber.trim() ||
      !officialName.trim() ||
      !displayName.trim() ||
      !dateOfBirth
    ) {
      setError('All registration fields are mandatory.');
      return;
    }
    if (!termsAccepted) {
      setError('You must accept the DLink Terms & Conditions and Community Guidelines.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiClient.completeOnboarding({
        collegeEmail: collegeEmail.trim(),
        registrationNumber: registrationNumber.trim(),
        officialName: officialName.trim(),
        displayName: displayName.trim(),
        dateOfBirth,
        termsAccepted: true,
        termsVersion: 'v1.0',
      });
      onCompleted(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-[#E5E9F0] bg-white p-6 shadow-sm space-y-5">
        <div className="flex items-center justify-between">
          <DLinkLogo />
          <button
            type="button"
            onClick={onSignOut}
            className="text-xs font-medium text-[#64748B] hover:text-[#0F172A]"
          >
            Sign Out
          </button>
        </div>

        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EEF3FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#1B3B82]">
            <ShieldCheck className="h-3.5 w-3.5" /> First-Time Student Registration
          </span>
          <h1 className="mt-2 font-display text-xl font-bold text-[#0F172A]">
            Complete your DLink profile
          </h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Your Google account (<span className="font-semibold text-[#0F172A]">{user.email}</span>) is verified. Complete your student registration details to continue.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#0F172A] mb-1">
              College Email <span className="text-rose-500">*</span>
            </label>
            <input
              type="email"
              required
              value={collegeEmail}
              onChange={(e) => setCollegeEmail(e.target.value)}
              placeholder="name@srmapu.edu.in"
              className="w-full rounded-xl border border-[#E5E9F0] px-3 py-2 text-xs focus:border-[#1B3B82] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                Registration Number <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
                placeholder="AP23110010..."
                className="w-full rounded-xl border border-[#E5E9F0] px-3 py-2 text-xs focus:border-[#1B3B82] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                Date of Birth <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                required
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                className="w-full rounded-xl border border-[#E5E9F0] px-3 py-2 text-xs focus:border-[#1B3B82] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0F172A] mb-1">
              Official Name (as in college portal) <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={officialName}
              onChange={(e) => setOfficialName(e.target.value)}
              placeholder="Full portal name (kept private)"
              className="w-full rounded-xl border border-[#E5E9F0] px-3 py-2 text-xs focus:border-[#1B3B82] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#0F172A] mb-1">
              Custom Display Name (public identity) <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="How peers see you on DLink"
              className="w-full rounded-xl border border-[#E5E9F0] px-3 py-2 text-xs focus:border-[#1B3B82] focus:outline-none"
            />
          </div>

          <label className="flex items-start gap-2 rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] p-3 text-xs text-[#334155]">
            <input
              type="checkbox"
              checked={termsAccepted}
              onChange={(e) => setTermsAccepted(e.target.checked)}
              className="mt-0.5 rounded border-slate-300"
            />
            <span>
              I have read and agree to the{' '}
              <button
                type="button"
                onClick={() => setTermsOpen(true)}
                className="font-semibold text-[#1B3B82] underline"
              >
                DLink Terms &amp; Conditions and Community Guidelines
              </button>
              .
            </span>
          </label>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-[#1B3B82] py-2.5 text-xs font-semibold text-white hover:bg-[#152f69] disabled:opacity-60"
          >
            {loading ? 'Submitting Registration...' : 'Complete Registration'}
          </button>
        </form>
      </div>

      <TermsModal open={termsOpen} onClose={() => setTermsOpen(false)} />
    </div>
  );
};
