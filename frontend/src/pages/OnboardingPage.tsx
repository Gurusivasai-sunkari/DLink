import React, { useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { UserProfile } from '../types';
import { apiClient } from '../services/api';
import {
  COLLEGE_EMAIL_DOMAIN,
  isValidCollegeEmailDomain,
  normalizeCollegeEmail,
} from '../utils/collegeEmail';
import { TermsModal } from '../components/TermsModal';
import LabelInput from '../components/ui/LabelInput';
import { GlassDateReel } from '../components/ui/GlassDateReel';
import { LiquidCheckbox } from '../components/ui/LiquidCheckbox';
import { GlassActionButton } from '../components/ui/GlassActionButton';

interface OnboardingPageProps {
  user: UserProfile;
  onCompleted: (updatedUser: UserProfile) => void;
  onSignOut: () => void;
}

const INPUT_COLORS = {
  text: '#18181B',
  label: '#71717A',
  line: 'rgba(24,24,27,0.16)',
  focus: '#3F4E42',
  error: '#DC2626',
};

export const OnboardingPage: React.FC<OnboardingPageProps> = ({
  user,
  onCompleted,
  onSignOut,
}) => {
  const [collegeEmail, setCollegeEmail] = useState(user.collegeEmail || '');
  const [registrationNumber, setRegistrationNumber] = useState(
    user.registrationNumber || ''
  );
  const [dateOfBirth, setDateOfBirth] = useState(user.dateOfBirth || '');
  const [officialName, setOfficialName] = useState(user.officialName || '');
  const [displayName, setDisplayName] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);

  const [submitStatus, setSubmitStatus] = useState<'idle' | 'loading' | 'success'>('idle');
  const [error, setError] = useState<string | null>(null);

  const regNoRef = useRef<HTMLInputElement | null>(null);
  const dobRef = useRef<HTMLDivElement | null>(null);
  const officialNameRef = useRef<HTMLInputElement | null>(null);
  const displayNameRef = useRef<HTMLInputElement | null>(null);
  const termsBtnRef = useRef<HTMLButtonElement | null>(null);

  const submitRegistration = async () => {
    if (submitStatus !== 'idle') return;
    setError(null);

    const normalizedCollegeEmail = normalizeCollegeEmail(collegeEmail);
    if (
      !normalizedCollegeEmail ||
      !registrationNumber.trim() ||
      !officialName.trim() ||
      !displayName.trim() ||
      !dateOfBirth
    ) {
      setError('All registration fields are mandatory.');
      return;
    }
    if (!isValidCollegeEmailDomain(normalizedCollegeEmail)) {
      setError(`College email must be an @${COLLEGE_EMAIL_DOMAIN} address.`);
      return;
    }
    if (!termsAccepted) {
      setError('You must accept the DLink Terms & Conditions and Community Guidelines.');
      return;
    }

    setSubmitStatus('loading');
    try {
      const res = await apiClient.completeOnboarding({
        collegeEmail: normalizedCollegeEmail,
        registrationNumber: registrationNumber.trim(),
        officialName: officialName.trim(),
        displayName: displayName.trim(),
        dateOfBirth,
        termsAccepted: true,
        termsVersion: 'v1.0',
      });
      setSubmitStatus('success');
      window.setTimeout(() => {
        onCompleted(res.user);
      }, 550);
    } catch (err) {
      setSubmitStatus('idle');
      setError(err instanceof Error ? err.message : 'Registration failed.');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitRegistration();
  };

  return (
    <div className="min-h-[100dvh] bg-[#F5F2EB] flex items-center justify-center px-3 py-5 sm:px-6">
      <div className="w-full max-w-[440px] bg-white rounded-[28px] border border-black/[0.07] shadow-[0_12px_40px_rgba(24,24,27,0.06)] px-5 py-6 sm:px-8 sm:py-8 space-y-5">
        {/* Top Header Bar */}
        <div className="relative flex items-center justify-between h-9">
          <button
            type="button"
            onClick={onSignOut}
            aria-label="Go back"
            className="w-9 h-9 rounded-full hover:bg-black/5 flex items-center justify-center text-[#18181B] transition cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>

          <span className="absolute left-1/2 -translate-x-1/2 text-[19px] font-extrabold tracking-tight text-[#18181B] select-none">
            DLink
          </span>

          <div className="w-9" aria-hidden="true" />
        </div>

        {/* Title & Signed-in Pill */}
        <div className="flex flex-col items-center text-center">
          <h1 className="text-[22px] sm:text-[25px] font-bold tracking-tight text-[#18181B] leading-tight">
            Complete your registration
          </h1>
          <p className="text-[13px] font-medium text-[#71717A] mt-1">
            to enter in
          </p>
          <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F5F2EB] text-[12px] text-[#52525B] max-w-full">
            <span className="truncate">
              Signed in as <span className="font-semibold text-[#18181B]">{user.email}</span>
            </span>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-[#E6C7BE] bg-[#FDF5F3] px-3.5 py-2.5 text-xs text-[#9E4735]"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-2.5">
          <LabelInput
            label="College Email"
            kind="email"
            requireCollegeDomain
            value={collegeEmail}
            onChange={setCollegeEmail}
            corner={14}
            colors={INPUT_COLORS}
            enterKeyHint="next"
            onEnterPress={() => regNoRef.current?.focus()}
            required
          />

          <LabelInput
            inputRef={regNoRef}
            label="Registration Number"
            kind="text"
            value={registrationNumber}
            onChange={setRegistrationNumber}
            corner={14}
            colors={INPUT_COLORS}
            enterKeyHint="next"
            onEnterPress={() => dobRef.current?.focus()}
            required
          />

          <div className="pt-1">
            <GlassDateReel
              containerRef={dobRef}
              value={dateOfBirth}
              onChange={setDateOfBirth}
              onEnterPress={() => officialNameRef.current?.focus()}
            />
          </div>

          <LabelInput
            inputRef={officialNameRef}
            label="Official Name"
            kind="text"
            value={officialName}
            onChange={setOfficialName}
            corner={14}
            colors={INPUT_COLORS}
            enterKeyHint="next"
            onEnterPress={() => displayNameRef.current?.focus()}
            required
          />

          <LabelInput
            inputRef={displayNameRef}
            label="Display Name"
            kind="text"
            value={displayName}
            onChange={setDisplayName}
            corner={14}
            colors={INPUT_COLORS}
            enterKeyHint="done"
            onEnterPress={() => {
              if (termsAccepted) {
                void submitRegistration();
              } else {
                termsBtnRef.current?.focus();
              }
            }}
            required
          />

          <div className="pt-1.5">
            <LiquidCheckbox
              buttonRef={termsBtnRef}
              checked={termsAccepted}
              onChange={setTermsAccepted}
              onEnterPress={() => {
                if (termsAccepted) {
                  void submitRegistration();
                } else {
                  setTermsAccepted(true);
                }
              }}
            >
              I have read and agree to the{' '}
              <button
                type="button"
                onClick={() => setTermsOpen(true)}
                className="font-semibold text-[#3F4E42] underline cursor-pointer"
              >
                DLink Terms &amp; Conditions and Community Guidelines
              </button>
              .
            </LiquidCheckbox>
          </div>

          <div className="pt-2">
            <GlassActionButton status={submitStatus} type="submit" />
          </div>
        </form>
      </div>

      <TermsModal open={termsOpen} onClose={() => setTermsOpen(false)} />
    </div>
  );
};
