import React, { useState } from 'react';
import { ArrowLeft, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { DLinkLogo } from '../components/DLinkLogo';

interface AdminLoginPageProps {
  onLogin: (registrationNumber: string, password: string) => Promise<{
    ok: boolean;
    error?: string;
    mustChangePassword?: boolean;
  }>;
  onChangeInitialPassword?: (payload: {
    currentPassword: string;
    newPassword: string;
  }) => Promise<{
    ok: boolean;
    error?: string;
  }>;
  onBackHome: () => void;
}

export const AdminLoginPage: React.FC<AdminLoginPageProps> = ({
  onLogin,
  onChangeInitialPassword,
  onBackHome,
}) => {
  const [regNo, setRegNo] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Forced password change flow for initial bootstrap Super Admin
  const [needsPasswordChange, setNeedsPasswordChange] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!regNo.trim() || !password) {
      setError('Enter your Registration Number and Password.');
      return;
    }
    setLoading(true);
    try {
      const res = await onLogin(regNo.trim(), password);
      if (!res.ok) {
        setError(res.error || 'Invalid credentials or insufficient permissions.');
      } else if (res.mustChangePassword) {
        setPassword('');
        setNeedsPasswordChange(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!currentPassword) {
      setError('Enter your current password.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('New password must be different from the current password.');
      return;
    }
    if (newPassword.length < 10) {
      setError('New password must be at least 10 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!onChangeInitialPassword) return;
    setLoading(true);
    try {
      const res = await onChangeInitialPassword({ currentPassword, newPassword });
      if (!res.ok) {
        setError(res.error || 'Failed to update password.');
      } else {
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0F172A] flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-between">
          <div className="rounded-xl bg-white/95 px-3 py-1.5">
            <DLinkLogo />
          </div>
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/80 px-3.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Student App
          </button>
        </div>

        <section className="rounded-2xl border border-slate-800 bg-white p-6 sm:p-7 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#1B3B82] text-white">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#1B3B82]">
                SRM AP Governance
              </span>
              <h1 className="font-display text-lg font-bold text-[#0F172A]">
                {needsPasswordChange
                  ? 'Update Initial Super Admin Password'
                  : 'Admin & Moderation Sign In'}
              </h1>
            </div>
          </div>

          <p className="text-xs text-[#64748B] leading-relaxed">
            {needsPasswordChange
              ? 'For security, your initial bootstrap password must be changed before entering the Super Admin workspace.'
              : 'Separate credential authentication for authorized SRM AP administrators and moderators. All sessions and actions are audit-logged.'}
          </p>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
            >
              {error}
            </div>
          )}

          {needsPasswordChange ? (
            <form onSubmit={handleChangePassword} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Current Password
                </label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  autoComplete="current-password"
                  className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2.5 text-xs focus:border-[#1B3B82] focus:bg-white focus:outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  New Password (min 10 chars)
                </label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2.5 text-xs focus:border-[#1B3B82] focus:bg-white focus:outline-none"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2.5 text-xs focus:border-[#1B3B82] focus:bg-white focus:outline-none"
                  required
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B3B82] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#152E66] disabled:opacity-50 transition"
              >
                <KeyRound className="h-4 w-4" />
                {loading ? 'Updating...' : 'Save Password & Enter Workspace'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Registration Number
                </label>
                <input
                  type="text"
                  value={regNo}
                  onChange={(e) => setRegNo(e.target.value)}
                  placeholder="Enter admin registration number"
                  autoComplete="username"
                  className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2.5 text-xs focus:border-[#1B3B82] focus:bg-white focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Password
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  autoComplete="current-password"
                  className="w-full rounded-xl border border-[#E5E9F0] bg-[#F7F8FA] px-3.5 py-2.5 text-xs focus:border-[#1B3B82] focus:bg-white focus:outline-none"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B3B82] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#152E66] disabled:opacity-50 transition"
              >
                <Lock className="h-4 w-4" />
                {loading ? 'Verifying...' : 'Sign In to Admin Workspace'}
              </button>
            </form>
          )}
        </section>
      </div>
    </div>
  );
};