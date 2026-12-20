import { useState, type FormEvent } from 'react';
import { formatKes } from '../shared/format.ts';
import type { ContributionFrequency, FinancialProvider } from '../shared/groups.ts';
import { authFetch } from '../lib/firebase.ts';
import { Modal, PrimaryButton, SecondaryButton } from './ui/Primitives.tsx';

interface CreateGroupModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (groupId: string, joinCode: string) => void;
}

function defaultDateOffset(days: number): string {
  const date = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return date.toISOString().slice(0, 10);
}

export function CreateGroupModal({ open, onClose, onCreated }: CreateGroupModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [name, setName] = useState('');
  const [savingsGoal, setSavingsGoal] = useState('');
  const [description, setDescription] = useState('');
  const [targetAmountKes, setTargetAmountKes] = useState(600000);
  const [targetDate, setTargetDate] = useState(() => defaultDateOffset(365));
  const [memberLimit, setMemberLimit] = useState(10);

  const [contributionAmountKes, setContributionAmountKes] = useState(5000);
  const [frequency, setFrequency] = useState<ContributionFrequency>('monthly');
  const [startDate, setStartDate] = useState(() => defaultDateOffset(0));
  const [endDate, setEndDate] = useState(() => defaultDateOffset(365));

  const [includeAccount, setIncludeAccount] = useState(false);
  const [provider, setProvider] = useState<FinancialProvider>('daraja_paybill');
  const [accountLabel, setAccountLabel] = useState('');
  const [shortcodeOrBankCode, setShortcodeOrBankCode] = useState('');
  const [accountReference, setAccountReference] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const safeMembers = Math.max(2, Math.min(500, Number.isFinite(memberLimit) ? memberLimit : 2));
  const safePerMemberCents = Math.max(0, Math.round((Number.isFinite(contributionAmountKes) ? contributionAmountKes : 0) * 100));
  const expectedCycleCents = safeMembers * safePerMemberCents;

  const resetForm = () => {
    setStep(1);
    setName('');
    setSavingsGoal('');
    setDescription('');
    setTargetAmountKes(600000);
    setTargetDate(defaultDateOffset(365));
    setMemberLimit(10);
    setContributionAmountKes(5000);
    setFrequency('monthly');
    setStartDate(defaultDateOffset(0));
    setEndDate(defaultDateOffset(365));
    setIncludeAccount(false);
    setAccountLabel('');
    setShortcodeOrBankCode('');
    setAccountReference('');
    setError(null);
  };

  const handleClose = () => {
    if (!submitting) {
      resetForm();
      onClose();
    }
  };

  const goNext = () => {
    setError(null);
    if (step === 1) {
      if (name.trim().length < 3) {
        setError('Enter a group name (at least 3 characters).');
        return;
      }
      if (savingsGoal.trim().length < 3) {
        setError('Enter your shared savings goal.');
        return;
      }
      if (!Number.isFinite(targetAmountKes) || targetAmountKes <= 0) {
        setError('Target amount must be greater than zero.');
        return;
      }
      if (!Number.isInteger(memberLimit) || memberLimit < 2 || memberLimit > 500) {
        setError('Member limit must be between 2 and 500.');
        return;
      }
      setStep(2);
    } else if (step === 2) {
      if (!Number.isFinite(contributionAmountKes) || contributionAmountKes <= 0) {
        setError('Contribution amount must be greater than zero.');
        return;
      }
      if (endDate <= startDate) {
        setError('End date must be after start date.');
        return;
      }
      setStep(3);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (includeAccount) {
      if (accountLabel.trim().length < 2 || shortcodeOrBankCode.trim().length < 3 || accountReference.trim().length < 2) {
        setError('Complete all destination account fields or uncheck to add later.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim(),
        savingsGoal: savingsGoal.trim(),
        targetAmountKes,
        targetDate,
        memberLimit,
        contributionAmountKes,
        frequency,
        startDate,
        endDate,
        ...(includeAccount
          ? {
              destinationAccount: {
                provider,
                accountLabel: accountLabel.trim(),
                shortcodeOrBankCode: shortcodeOrBankCode.trim(),
                accountReference: accountReference.trim(),
              },
            }
          : {}),
      };

      const res = await authFetch('/api/groups', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { groupId?: string; joinCode?: string; error?: string };
      if (!res.ok || !data.groupId || !data.joinCode) {
        throw new Error(data.error ?? 'Could not create savings group.');
      }
      const { groupId, joinCode } = data;
      resetForm();
      onCreated(groupId, joinCode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create savings group.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} title={`Create savings group · Step ${step} of 3`} onClose={handleClose}>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
        {/* Step Indicator */}
        <div className="grid grid-cols-3 gap-2 text-xs">
          {[
            { num: 1, label: 'Goal & limits' },
            { num: 2, label: 'Contribution plan' },
            { num: 3, label: 'Group account' },
          ].map((item) => (
            <div
              key={item.num}
              className={`pb-2 border-b-2 font-medium ${
                step >= item.num ? 'border-forest-900 text-forest-900' : 'border-line text-ink-muted'
              }`}
            >
              {item.num}. {item.label}
            </div>
          ))}
        </div>

        {step === 1 && (
          <div className="space-y-4">
            <div>
              <label htmlFor="grp-name" className="block text-sm font-medium text-ink mb-1.5">
                Group name
              </label>
              <input
                id="grp-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Kilimani Land Circle"
                required
                className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900 focus:ring-1 focus:ring-forest-900"
              />
            </div>

            <div>
              <label htmlFor="grp-goal" className="block text-sm font-medium text-ink mb-1.5">
                Savings goal
              </label>
              <input
                id="grp-goal"
                type="text"
                value={savingsGoal}
                onChange={(e) => setSavingsGoal(e.target.value)}
                placeholder="e.g. Deposit for 1/8 acre plot in Kitengela"
                required
                className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900 focus:ring-1 focus:ring-forest-900"
              />
            </div>

            <div>
              <label htmlFor="grp-desc" className="block text-sm font-medium text-ink mb-1.5">
                Description (optional)
              </label>
              <textarea
                id="grp-desc"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Rules, meeting rhythm, or context for members"
                className="w-full p-3 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900 focus:ring-1 focus:ring-forest-900"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="grp-target" className="block text-xs font-medium text-ink mb-1.5">
                  Target (KES)
                </label>
                <input
                  id="grp-target"
                  type="number"
                  min={100}
                  step={100}
                  value={targetAmountKes}
                  onChange={(e) => setTargetAmountKes(Number(e.target.value))}
                  className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink focus:outline-none focus:border-forest-900"
                />
              </div>
              <div>
                <label htmlFor="grp-date" className="block text-xs font-medium text-ink mb-1.5">
                  Target date
                </label>
                <input
                  id="grp-date"
                  type="date"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900"
                />
              </div>
              <div>
                <label htmlFor="grp-limit" className="block text-xs font-medium text-ink mb-1.5">
                  Member limit
                </label>
                <input
                  id="grp-limit"
                  type="number"
                  min={2}
                  max={500}
                  value={memberLimit}
                  onChange={(e) => setMemberLimit(Number(e.target.value))}
                  className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink focus:outline-none focus:border-forest-900"
                />
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="plan-amount" className="block text-sm font-medium text-ink mb-1.5">
                  Equal contribution per member (KES)
                </label>
                <input
                  id="plan-amount"
                  type="number"
                  min={10}
                  step={50}
                  value={contributionAmountKes}
                  onChange={(e) => setContributionAmountKes(Number(e.target.value))}
                  className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink focus:outline-none focus:border-forest-900"
                />
              </div>
              <div>
                <label htmlFor="plan-freq" className="block text-sm font-medium text-ink mb-1.5">
                  Frequency
                </label>
                <select
                  id="plan-freq"
                  value={frequency}
                  onChange={(e) => setFrequency(e.target.value as ContributionFrequency)}
                  className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900"
                >
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="plan-start" className="block text-xs font-medium text-ink mb-1.5">
                  Start date
                </label>
                <input
                  id="plan-start"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900"
                />
              </div>
              <div>
                <label htmlFor="plan-end" className="block text-xs font-medium text-ink mb-1.5">
                  End date
                </label>
                <input
                  id="plan-end"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900"
                />
              </div>
            </div>

            <div className="rounded-xl bg-canvas border border-line px-4 py-3.5 flex items-center justify-between gap-4 text-sm">
              <span className="text-ink-secondary">
                Expected {frequency} total at {safeMembers} members
              </span>
              <span className="font-mono font-semibold text-forest-900 tabular-nums">
                {formatKes(expectedCycleCents)}
              </span>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <p className="text-sm text-ink-secondary leading-relaxed">
              GroupSave uses a group-owned funds model—each group links its own Paybill, Till,
              bank, or licensed PSP account. You can add or verify this later from group settings.
            </p>

            <label className="flex items-start gap-3 p-3.5 rounded-lg bg-canvas border border-line cursor-pointer">
              <input
                type="checkbox"
                checked={includeAccount}
                onChange={(e) => setIncludeAccount(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#0F3D2E]"
              />
              <span className="text-sm text-ink">
                Link a destination account now (starts unverified in Sandbox mode)
              </span>
            </label>

            {includeAccount && (
              <div className="space-y-3 pt-1">
                <div>
                  <label htmlFor="acc-provider" className="block text-xs font-medium text-ink mb-1">
                    Account type
                  </label>
                  <select
                    id="acc-provider"
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as FinancialProvider)}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900"
                  >
                    <option value="daraja_paybill">M-Pesa Paybill</option>
                    <option value="daraja_till">M-Pesa Till</option>
                    <option value="bank">Bank Account</option>
                    <option value="licensed_psp">Licensed PSP Settlement</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="acc-label" className="block text-xs font-medium text-ink mb-1">
                    Account label
                  </label>
                  <input
                    id="acc-label"
                    type="text"
                    value={accountLabel}
                    onChange={(e) => setAccountLabel(e.target.value)}
                    placeholder="e.g. Kilimani Land Chama Account"
                    className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="acc-code" className="block text-xs font-medium text-ink mb-1">
                      Shortcode / Bank code
                    </label>
                    <input
                      id="acc-code"
                      type="text"
                      value={shortcodeOrBankCode}
                      onChange={(e) => setShortcodeOrBankCode(e.target.value)}
                      placeholder="e.g. 522522"
                      className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface font-mono text-sm text-ink focus:outline-none focus:border-forest-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="acc-ref" className="block text-xs font-medium text-ink mb-1">
                      Account number / Ref
                    </label>
                    <input
                      id="acc-ref"
                      type="text"
                      value={accountReference}
                      onChange={(e) => setAccountReference(e.target.value)}
                      placeholder="e.g. 1234567890"
                      className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface font-mono text-sm text-ink focus:outline-none focus:border-forest-900"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-700 font-medium">
            {error}
          </p>
        )}

        <div className="pt-2 flex items-center justify-between gap-3 border-t border-line">
          <div>
            {step > 1 ? (
              <SecondaryButton onClick={() => setStep((s) => (s === 3 ? 2 : 1))} disabled={submitting}>
                Back
              </SecondaryButton>
            ) : (
              <SecondaryButton onClick={handleClose} disabled={submitting}>
                Cancel
              </SecondaryButton>
            )}
          </div>

          {step < 3 ? (
            <PrimaryButton onClick={goNext}>Continue</PrimaryButton>
          ) : (
            <PrimaryButton type="submit" disabled={submitting}>
              {submitting ? 'Creating...' : 'Create group'}
            </PrimaryButton>
          )}
        </div>
      </form>
    </Modal>
  );
}
