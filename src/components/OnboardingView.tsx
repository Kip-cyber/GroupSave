import { useState, type FormEvent } from 'react';
import { ShieldCheck } from 'lucide-react';
import { formatPhoneDisplay, normalizeKenyanPhone } from '../shared/format.ts';
import type { ProfileDto } from '../shared/format.ts';
import { BrandMark } from './ui/BrandMark.tsx';
import { Card, PrimaryButton, SecondaryButton } from './ui/Primitives.tsx';

interface OnboardingViewProps {
  profile: ProfileDto;
  onComplete: (payload: {
    fullName: string;
    phoneNumber: string;
    onboardingCompleted: boolean;
    notificationPrefs: ProfileDto['notificationPrefs'];
  }) => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function OnboardingView({ profile, onComplete, onSignOut }: OnboardingViewProps) {
  const [fullName, setFullName] = useState(profile.fullName);
  const [phoneInput, setPhoneInput] = useState(
    profile.phoneE164 ? formatPhoneDisplay(profile.phoneE164) : '',
  );
  const [hideAmounts, setHideAmounts] = useState(
    profile.notificationPrefs.hideAmountsOnLockScreen,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const trimmedName = fullName.trim();
    if (trimmedName.length < 2) {
      setError('Please enter your full name.');
      return;
    }

    const trimmedPhone = phoneInput.trim();
    if (trimmedPhone && normalizeKenyanPhone(trimmedPhone) === null) {
      setError('Enter a valid Kenyan mobile number (e.g. 0712 345 678 or +254712345678).');
      return;
    }

    setSaving(true);
    try {
      await onComplete({
        fullName: trimmedName,
        phoneNumber: trimmedPhone,
        onboardingCompleted: true,
        notificationPrefs: {
          ...profile.notificationPrefs,
          hideAmountsOnLockScreen: hideAmounts,
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg">
        <div className="flex items-center gap-2.5 mb-6">
          <BrandMark size={28} />
          <span
            className="text-lg font-bold tracking-tight text-ink"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            GroupSave
          </span>
        </div>

        <Card className="p-6 sm:p-8">
          <h1 className="text-2xl font-bold tracking-tight text-ink">
            Complete your member profile
          </h1>
          <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
            Confirm how you appear to savings group members and add your M-Pesa number for
            future Daraja contributions.
          </p>

          <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-5">
            <div>
              <label htmlFor="onb-name" className="block text-sm font-medium text-ink mb-1.5">
                Full name
              </label>
              <input
                id="onb-name"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Wanjiku Mwangi"
                required
                className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-forest-900 focus:ring-1 focus:ring-forest-900"
              />
            </div>

            <div>
              <label htmlFor="onb-email" className="block text-sm font-medium text-ink mb-1.5">
                Email address
              </label>
              <input
                id="onb-email"
                type="email"
                value={profile.email}
                readOnly
                className="w-full h-11 px-3.5 rounded-lg border border-line bg-canvas text-sm text-ink-secondary cursor-not-allowed"
              />
              <p className="mt-1.5 text-xs text-ink-muted">
                {profile.emailVerified ? 'Verified via sign-in provider' : 'Pending email verification'}
              </p>
            </div>

            <div>
              <label htmlFor="onb-phone" className="block text-sm font-medium text-ink mb-1.5">
                M-Pesa phone number (Kenya)
              </label>
              <input
                id="onb-phone"
                type="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="0712 345 678"
                className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface font-mono text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-forest-900 focus:ring-1 focus:ring-forest-900"
              />
              <p className="mt-1.5 text-xs text-ink-muted">
                Optional during setup. Required before initiating M-Pesa STK Push payments.
                GroupSave never requests or stores your M-Pesa PIN.
              </p>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-lg bg-canvas border border-line cursor-pointer">
              <input
                type="checkbox"
                checked={hideAmounts}
                onChange={(e) => setHideAmounts(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#0F3D2E] rounded"
              />
              <div className="text-sm">
                <span className="font-medium text-ink block">
                  Hide financial amounts in notification previews
                </span>
                <span className="text-xs text-ink-secondary mt-0.5 block">
                  Recommended so exact KES balances are not exposed on lock screens.
                </span>
              </div>
            </label>

            {error && (
              <p role="alert" className="text-sm text-red-700 font-medium">
                {error}
              </p>
            )}

            <div className="pt-2 flex flex-col-reverse sm:flex-row sm:items-center justify-between gap-3">
              <SecondaryButton onClick={() => void onSignOut()} disabled={saving}>
                Sign out
              </SecondaryButton>
              <PrimaryButton type="submit" disabled={saving}>
                {saving ? 'Saving...' : 'Enter GroupSave'}
              </PrimaryButton>
            </div>
          </form>

          <div className="mt-6 pt-5 border-t border-line flex items-center gap-2 text-xs text-ink-muted">
            <ShieldCheck className="w-4 h-4 text-forest-900 shrink-0" />
            <span>Your account starts with a clean empty state and zero simulated balances.</span>
          </div>
        </Card>
      </div>
    </div>
  );
}
