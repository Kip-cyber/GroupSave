import { useState, type FormEvent } from 'react';
import { LogOut, Trash2 } from 'lucide-react';
import {
  formatPhoneDisplay,
  normalizeKenyanPhone,
  type ProfileDto,
} from '../shared/format.ts';
import {
  Card,
  DangerButton,
  Modal,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
} from './ui/Primitives.tsx';

interface ProfileViewProps {
  profile: ProfileDto;
  onUpdate: (payload: {
    fullName?: string;
    phoneNumber?: string;
    notificationPrefs?: ProfileDto['notificationPrefs'];
  }) => Promise<void>;
  onDeleteRequest: (reason: string, confirmationText: string) => Promise<void>;
  onSignOut: () => Promise<void>;
}

const PREF_LABELS: Array<{
  key: keyof ProfileDto['notificationPrefs'];
  label: string;
  hint: string;
}> = [
  {
    key: 'hideAmountsOnLockScreen',
    label: 'Hide amounts on lock-screen previews',
    hint: 'Redacts KES values in notification previews for privacy.',
  },
  {
    key: 'contributions',
    label: 'Contribution confirmations',
    hint: 'Alerts when a verified contribution or failed payment updates.',
  },
  {
    key: 'deadlines',
    label: 'Upcoming payment deadlines',
    hint: 'Reminders before a contribution cycle closes.',
  },
  {
    key: 'overdue',
    label: 'Overdue alerts',
    hint: 'Notices when an obligation passes its due date.',
  },
  {
    key: 'invitations',
    label: 'Group invitations',
    hint: 'Alerts when you are invited to join a savings group.',
  },
  {
    key: 'chat',
    label: 'Group chat messages',
    hint: 'Alerts for new messages inside your groups.',
  },
  {
    key: 'announcements',
    label: 'Group announcements',
    hint: 'Updates published by group administrators.',
  },
  {
    key: 'milestones',
    label: 'Savings milestones',
    hint: 'Celebrations at 25%, 50%, 75%, and 100% of group target.',
  },
  {
    key: 'withdrawals',
    label: 'Withdrawal requests & decisions',
    hint: 'Alerts when votes are needed or decisions complete.',
  },
  {
    key: 'emailDigest',
    label: 'Email summaries',
    hint: 'Optional email notifications for key account events.',
  },
];

export function ProfileView({
  profile,
  onUpdate,
  onDeleteRequest,
  onSignOut,
}: ProfileViewProps) {
  const [fullName, setFullName] = useState(profile.fullName);
  const [phoneInput, setPhoneInput] = useState(
    profile.phoneE164 ? formatPhoneDisplay(profile.phoneE164) : '',
  );
  const [prefs, setPrefs] = useState(profile.notificationPrefs);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    const trimmedName = fullName.trim();
    if (trimmedName.length < 2) {
      setProfileError('Enter at least 2 characters for your full name.');
      return;
    }
    const trimmedPhone = phoneInput.trim();
    if (trimmedPhone && normalizeKenyanPhone(trimmedPhone) === null) {
      setProfileError('Enter a valid Kenyan mobile number (e.g. 0712 345 678).');
      return;
    }

    setSavingProfile(true);
    try {
      await onUpdate({ fullName: trimmedName, phoneNumber: trimmedPhone });
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSavePrefs = async () => {
    setSavingPrefs(true);
    try {
      await onUpdate({ notificationPrefs: prefs });
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleConfirmDelete = async (e: FormEvent) => {
    e.preventDefault();
    setDeleteError(null);
    if (deleteConfirm.trim() !== 'DELETE') {
      setDeleteError('Type DELETE in capital letters to confirm.');
      return;
    }
    setDeleting(true);
    try {
      await onDeleteRequest(deleteReason, deleteConfirm.trim());
      setDeleteModalOpen(false);
      await onSignOut();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not request account deletion.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-8">
      <SectionHeader
        title="Profile & Settings"
        description="Manage your GroupSave identity, Kenyan M-Pesa phone number, notification privacy, and account status."
        action={
          <SecondaryButton onClick={() => void onSignOut()}>
            <LogOut className="w-4 h-4" />
            Sign out
          </SecondaryButton>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Account Details */}
        <Card className="lg:col-span-6 p-6">
          <h2 className="text-base font-semibold text-ink">Member details</h2>
          <p className="mt-1 text-xs text-ink-muted">
            Joined{' '}
            {new Date(profile.createdAt).toLocaleDateString('en-KE', {
              dateStyle: 'medium',
            })}
            {' · '}
            Role: {profile.platformRole === 'platform_admin' ? 'Platform Admin' : 'Member'}
            {' · '}
            Status: {profile.accountStatus.replace('_', ' ')}
          </p>

          <form onSubmit={(e) => void handleSaveProfile(e)} className="mt-6 space-y-4">
            <div>
              <label htmlFor="prof-name" className="block text-sm font-medium text-ink mb-1.5">
                Full name
              </label>
              <input
                id="prof-name"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900 focus:ring-1 focus:ring-forest-900"
              />
            </div>

            <div>
              <label htmlFor="prof-email" className="block text-sm font-medium text-ink mb-1.5">
                Email address
              </label>
              <input
                id="prof-email"
                type="email"
                value={profile.email}
                readOnly
                className="w-full h-11 px-3.5 rounded-lg border border-line bg-canvas text-sm text-ink-secondary cursor-not-allowed"
              />
              <p className="mt-1 text-xs text-ink-muted">
                {profile.emailVerified ? 'Verified email' : 'Email verification pending'}
              </p>
            </div>

            <div>
              <label htmlFor="prof-phone" className="block text-sm font-medium text-ink mb-1.5">
                M-Pesa phone number
              </label>
              <input
                id="prof-phone"
                type="tel"
                value={phoneInput}
                onChange={(e) => setPhoneInput(e.target.value)}
                placeholder="0712 345 678"
                className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface font-mono text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-forest-900 focus:ring-1 focus:ring-forest-900"
              />
              <p className="mt-1 text-xs text-ink-muted">
                {profile.phoneE164
                  ? profile.phoneVerified
                    ? 'Verified Kenyan number'
                    : 'Saved — OTP verification pending'
                  : 'Not yet added'}
              </p>
            </div>

            {profileError && (
              <p role="alert" className="text-sm text-red-700 font-medium">
                {profileError}
              </p>
            )}

            <div className="pt-2">
              <PrimaryButton type="submit" disabled={savingProfile}>
                {savingProfile ? 'Saving...' : 'Save profile'}
              </PrimaryButton>
            </div>
          </form>
        </Card>

        {/* Notification Preferences */}
        <Card className="lg:col-span-6 p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-ink">Notification preferences</h2>
              <p className="mt-1 text-xs text-ink-muted">
                Control which alerts appear in your inbox and whether KES values are hidden.
              </p>
            </div>
          </div>

          <div className="mt-5 divide-y divide-line-subtle">
            {PREF_LABELS.map((item) => (
              <label
                key={item.key}
                className="py-3 flex items-start justify-between gap-4 cursor-pointer"
              >
                <div className="min-w-0">
                  <span className="text-sm font-medium text-ink block">{item.label}</span>
                  <span className="text-xs text-ink-secondary block mt-0.5">{item.hint}</span>
                </div>
                <input
                  type="checkbox"
                  checked={prefs[item.key]}
                  onChange={(e) =>
                    setPrefs((current) => ({ ...current, [item.key]: e.target.checked }))
                  }
                  className="mt-1 h-4 w-4 accent-[#0F3D2E] shrink-0"
                />
              </label>
            ))}
          </div>

          <div className="mt-5 pt-4 border-t border-line">
            <PrimaryButton onClick={() => void handleSavePrefs()} disabled={savingPrefs}>
              {savingPrefs ? 'Saving...' : 'Save preferences'}
            </PrimaryButton>
          </div>
        </Card>
      </div>

      {/* Secure Account Deletion Workflow */}
      <Card className="p-6 border-red-200/80">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-ink">Account deletion</h2>
            <p className="mt-1 text-sm text-ink-secondary max-w-2xl">
              Requests are audited and blocked automatically if you are the sole active
              administrator of an open savings group. Financial ledger records remain preserved for
              group reconciliation compliance.
            </p>
          </div>
          <SecondaryButton
            onClick={() => setDeleteModalOpen(true)}
            className="text-red-700 border-red-200 hover:bg-red-50"
          >
            <Trash2 className="w-4 h-4" />
            Request deletion
          </SecondaryButton>
        </div>
      </Card>

      <Modal
        open={deleteModalOpen}
        title="Confirm account deletion request"
        onClose={() => {
          setDeleteModalOpen(false);
          setDeleteError(null);
        }}
      >
        <form onSubmit={(e) => void handleConfirmDelete(e)} className="space-y-4">
          <p className="text-sm text-ink-secondary leading-relaxed">
            Submitting this request marks your GroupSave account as pending deletion and signs you
            out immediately. Transfer group administrator roles first if you lead any active group.
          </p>

          <div>
            <label htmlFor="del-reason" className="block text-sm font-medium text-ink mb-1.5">
              Reason (optional)
            </label>
            <textarea
              id="del-reason"
              rows={3}
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="Optional note for our records"
              className="w-full p-3 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-red-700 focus:ring-1 focus:ring-red-700"
            />
          </div>

          <div>
            <label htmlFor="del-confirm" className="block text-sm font-medium text-ink mb-1.5">
              Type DELETE to confirm
            </label>
            <input
              id="del-confirm"
              type="text"
              value={deleteConfirm}
              onChange={(e) => setDeleteConfirm(e.target.value)}
              placeholder="DELETE"
              className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface font-mono text-sm text-ink focus:outline-none focus:border-red-700 focus:ring-1 focus:ring-red-700"
            />
          </div>

          {deleteError && (
            <p role="alert" className="text-sm text-red-700 font-medium">
              {deleteError}
            </p>
          )}

          <div className="pt-2 flex items-center justify-end gap-3">
            <SecondaryButton onClick={() => setDeleteModalOpen(false)} disabled={deleting}>
              Cancel
            </SecondaryButton>
            <DangerButton type="submit" disabled={deleting}>
              {deleting ? 'Submitting...' : 'Submit deletion request'}
            </DangerButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}
