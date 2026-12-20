import { useEffect, useState, type FormEvent } from 'react';
import { authFetch } from '../lib/firebase.ts';
import { Modal, PrimaryButton, SecondaryButton } from './ui/Primitives.tsx';

interface JoinGroupModalProps {
  open: boolean;
  initialInviteToken?: string | null;
  onClose: () => void;
  onJoined: (groupId: string, groupName: string, alreadyMember: boolean) => void;
}

function extractTokenFromInput(raw: string): { joinCode?: string; inviteToken?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    if (trimmed.includes('invite=')) {
      const url = trimmed.startsWith('http') ? new URL(trimmed) : new URL(`https://local/?${trimmed.replace(/^\?/, '')}`);
      const token = url.searchParams.get('invite');
      if (token) return { inviteToken: token };
    }
  } catch {
    // Fall through to plain token or join code detection.
  }
  if (/^GS-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(trimmed)) {
    return { joinCode: trimmed.toUpperCase() };
  }
  if (trimmed.length >= 20) {
    return { inviteToken: trimmed };
  }
  return { joinCode: trimmed.toUpperCase() };
}

export function JoinGroupModal({
  open,
  initialInviteToken,
  onClose,
  onJoined,
}: JoinGroupModalProps) {
  const [mode, setMode] = useState<'code' | 'invite'>(initialInviteToken ? 'invite' : 'code');
  const [value, setValue] = useState(initialInviteToken ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialInviteToken) {
      setMode('invite');
      setValue(initialInviteToken);
    }
  }, [initialInviteToken]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const payload =
      mode === 'invite'
        ? extractTokenFromInput(value.includes('invite=') ? value : `invite=${value.trim()}`)
        : { joinCode: value.trim().toUpperCase() };

    if (!payload.joinCode && !payload.inviteToken) {
      setError('Enter a valid joining code or invitation link.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authFetch('/api/groups/join', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        groupId?: string;
        groupName?: string;
        alreadyMember?: boolean;
        error?: string;
      };
      if (!res.ok || !data.groupId || !data.groupName) {
        throw new Error(data.error ?? 'Could not join savings group.');
      }
      setValue('');
      onJoined(data.groupId, data.groupName, Boolean(data.alreadyMember));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join savings group.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} title="Join a savings group" onClose={onClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg">
          <button
            type="button"
            onClick={() => {
              setMode('code');
              setError(null);
            }}
            className={`min-h-[36px] px-4 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'code' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Join code
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('invite');
              setError(null);
            }}
            className={`min-h-[36px] px-4 py-1.5 text-xs font-medium rounded-md transition-colors ${
              mode === 'invite' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            Invitation link
          </button>
        </div>

        <div>
          <label htmlFor="join-input" className="block text-sm font-medium text-ink mb-1.5">
            {mode === 'code' ? 'Unique group joining code' : 'Invitation link or token'}
          </label>
          <input
            id="join-input"
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={
              mode === 'code' ? 'GS-ABCD-1234' : 'Paste invitation URL or token'
            }
            required
            className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface font-mono text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-forest-900 focus:ring-1 focus:ring-forest-900"
          />
          <p className="mt-1.5 text-xs text-ink-muted">
            {mode === 'code'
              ? 'Ask your group administrator for the 8-character joining code.'
              : 'Invitation links validate expiration, revocation, and member capacity.'}
          </p>
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-700 font-medium">
            {error}
          </p>
        )}

        <div className="pt-2 flex items-center justify-end gap-3 border-t border-line">
          <SecondaryButton onClick={onClose} disabled={submitting}>
            Cancel
          </SecondaryButton>
          <PrimaryButton type="submit" disabled={submitting}>
            {submitting ? 'Joining...' : 'Join group'}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
}
