import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import type { UserProfile } from '../types';
import { apiClient } from '../services/api';
import { DLinkLogo } from '../components/DLinkLogo';
import { TermsModal } from '../components/TermsModal';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { Input } from '../components/ui/Input';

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
    <div className="min-h-screen bg-[#F5F2EC] flex items-center justify-center p-4 sm:p-6">
      <Card padding="lg" className="w-full max-w-lg space-y-5">
        <div className="flex items-center justify-between">
          <DLinkLogo />
          <Button variant="ghost" size="sm" onClick={onSignOut}>
            Sign Out
          </Button>
        </div>

        <div className="space-y-1.5">
          <Badge variant="sage">
            <ShieldCheck className="h-3.5 w-3.5" /> First-Time Student Registration
          </Badge>
          <h1 className="font-editorial text-2xl font-semibold text-[#20211F]">
            Complete your DLink profile
          </h1>
          <p className="text-xs text-[#77766F] leading-relaxed">
            Signed in as <span className="font-semibold text-[#20211F]">{user.email}</span>.
            Your official name, registration number, college email, and date of birth are kept private.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-[#E6C7BE] bg-[#FDF5F3] px-3.5 py-2.5 text-xs text-[#9E4735]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            id="onboarding-college-email"
            label="College Email"
            type="email"
            required
            value={collegeEmail}
            onChange={(e) => setCollegeEmail(e.target.value)}
            placeholder="name@srmapu.edu.in"
            hint="Used for institutional contact only; no OTP verification required."
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Input
              id="onboarding-reg-no"
              label="Registration Number"
              type="text"
              required
              value={registrationNumber}
              onChange={(e) => setRegistrationNumber(e.target.value)}
              placeholder="AP23110010..."
            />

            <Input
              id="onboarding-dob"
              label="Date of Birth"
              type="date"
              required
              value={dateOfBirth}
              onChange={(e) => setDateOfBirth(e.target.value)}
            />
          </div>

          <Input
            id="onboarding-official-name"
            label="Official Name (as in college portal)"
            type="text"
            required
            value={officialName}
            onChange={(e) => setOfficialName(e.target.value)}
            placeholder="Full portal name (kept private)"
          />

          <Input
            id="onboarding-display-name"
            label="Custom Display Name (public identity)"
            type="text"
            required
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="How peers see you on DLink"
          />

          <label className="flex items-start gap-2.5 rounded-xl border border-[#E7E3DC] bg-[#F5F2EC] p-3.5 text-xs text-[#55544E] cursor-pointer">
            <input
              type="checkbox"
              checked={termsAccepted}
              onChange={(e) => setTermsAccepted(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[#D4CFC5] accent-[#526457]"
            />
            <span>
              I have read and agree to the{' '}
              <button
                type="button"
                onClick={() => setTermsOpen(true)}
                className="font-semibold text-[#526457] underline cursor-pointer"
              >
                DLink Terms &amp; Conditions and Community Guidelines
              </button>
              .
            </span>
          </label>

          <Button type="submit" variant="primary" size="lg" loading={loading} className="w-full">
            {loading ? 'Submitting Registration...' : 'Complete Registration'}
          </Button>
        </form>
      </Card>

      <TermsModal open={termsOpen} onClose={() => setTermsOpen(false)} />
    </div>
  );
};
