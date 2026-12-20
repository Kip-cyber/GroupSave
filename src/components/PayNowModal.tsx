import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatKes, formatPhoneDisplay } from '../shared/format.ts';
import type { ContributionRowDto } from '../shared/ledger.ts';
import type { DarajaStatus } from '../services/payments/darajaProvider.ts';
import { Modal, PrimaryButton, SecondaryButton } from './ui/Primitives.tsx';

interface PayNowModalProps {
  open: boolean;
  contribution: ContributionRowDto | null;
  defaultPhoneE164?: string | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

interface PendingSession {
  transactionId: string;
  internalReference: string;
  checkoutRequestId: string;
  environment: 'sandbox' | 'production';
  customerMessage: string;
}

export function PayNowModal({
  open,
  contribution,
  defaultPhoneE164,
  onClose,
  onSuccess,
}: PayNowModalProps) {
  const [amountKes, setAmountKes] = useState(0);
  const [phone, setPhone] = useState('');
  const [daraja, setDaraja] = useState<DarajaStatus | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingSession | null>(null);
  const [simResult, setSimResult] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    if (open && contribution) {
      setAmountKes(Math.max(1, (contribution.remainingCents || contribution.obligationCents) / 100));
      setPhone(defaultPhoneE164 ? formatPhoneDisplay(defaultPhoneE164) : '');
      setPending(null);
      setError(null);
      setSimResult(null);
      void authFetch('/api/payments/daraja/status')
        .then(async (res) => {
          if (res.ok) {
            const data = (await res.json()) as { status: DarajaStatus };
            setDaraja(data.status);
          }
        })
        .catch(() => {});
    }
  }, [open, contribution, defaultPhoneE164]);

  if (!contribution) return null;

  const initiate = async (mode: 'live_daraja' | 'sandbox_flow', e?: FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await authFetch('/api/payments/stk-push', {
        method: 'POST',
        body: JSON.stringify({
          contributionId: contribution.id,
          amountKes,
          phoneNumber: phone.trim(),
          mode,
        }),
      });
      const data = (await res.json()) as Partial<PendingSession> & { error?: string };
      if (!res.ok || !data.transactionId || !data.internalReference) {
        throw new Error(data.error ?? 'Could not initiate M-Pesa payment.');
      }
      setPending({
        transactionId: data.transactionId,
        internalReference: data.internalReference,
        checkoutRequestId: data.checkoutRequestId ?? '',
        environment: data.environment ?? 'sandbox',
        customerMessage: data.customerMessage ?? 'Awaiting confirmation.',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Initiation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const simulateCallback = async (
    outcome: 'success' | 'cancelled' | 'insufficient_funds' | 'timeout',
  ) => {
    if (!pending) return;
    setError(null);
    setVerifying(true);
    try {
      const res = await authFetch('/api/payments/sandbox/simulate-callback', {
        method: 'POST',
        body: JSON.stringify({ transactionId: pending.transactionId, outcome }),
      });
      const data = (await res.json()) as {
        processed?: { outcome: string; status?: string; receiptNumber?: string };
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? 'Callback test failed.');

      const result = data.processed;
      if (result?.outcome === 'duplicate') {
        setSimResult(
          `Idempotency confirmed: duplicate callback ignored safely (transaction remains ${result.status}).`,
        );
      } else if (result?.outcome === 'processed_success') {
        setSimResult(
          `Sandbox callback confirmed! Receipt ${result.receiptNumber} credited to the append-only ledger. Click any button again to verify duplicate-callback protection.`,
        );
        onSuccess(`Sandbox payment ${result.receiptNumber} confirmed.`);
      } else {
        setSimResult(
          `Sandbox callback recorded status: ${result?.status ?? outcome}. Prior verified balances were preserved.`,
        );
        onSuccess(`Payment ended as ${result?.status ?? outcome}.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Callback failed.');
    } finally {
      setVerifying(false);
    }
  };

  const verifyStatus = async () => {
    if (!pending) return;
    setError(null);
    setVerifying(true);
    try {
      const res = await authFetch(`/api/payments/${pending.transactionId}/verify`, {
        method: 'POST',
      });
      const data = (await res.json()) as { status?: string; message?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Verification failed.');
      setSimResult(data.message ?? `Current status: ${data.status}`);
      if (data.status === 'completed') {
        onSuccess('Payment verified and ledger updated.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status check failed.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <Modal open={open} title="Pay via M-Pesa (Daraja)" onClose={onClose}>
      {!pending ? (
        <form onSubmit={(e) => void initiate(daraja?.configured ? 'live_daraja' : 'sandbox_flow', e)} className="space-y-4">
          <div className="p-3.5 rounded-lg bg-canvas border border-line text-sm space-y-1">
            <div className="flex items-center justify-between">
              <span className="text-ink-secondary">Cycle #{contribution.cycleNumber} · {contribution.memberName}</span>
              <span className="font-mono text-xs text-ink-muted">
                {daraja?.environment === 'production' ? 'Production' : 'Sandbox'}
              </span>
            </div>
            <p className="font-mono text-xs text-ink-muted tabular-nums">
              Remaining obligation: {formatKes(contribution.remainingCents)}
            </p>
          </div>

          <div>
            <label htmlFor="mpesa-phone" className="block text-sm font-medium text-ink mb-1.5">
              M-Pesa phone number
            </label>
            <input
              id="mpesa-phone"
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0712 345 678"
              className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface font-mono text-sm text-ink focus:outline-none focus:border-forest-900"
            />
          </div>

          <div>
            <label htmlFor="mpesa-amount" className="block text-sm font-medium text-ink mb-1.5">
              Amount to pay (KES) — partial payments supported
            </label>
            <input
              id="mpesa-amount"
              type="number"
              required
              min={1}
              max={150000}
              step={1}
              value={amountKes}
              onChange={(e) => setAmountKes(Number(e.target.value))}
              className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink focus:outline-none focus:border-forest-900"
            />
          </div>

          <div className="flex items-start gap-2 text-xs text-ink-muted">
            <ShieldCheck className="w-4 h-4 text-forest-900 shrink-0 mt-0.5" />
            <span>
              You enter your M-Pesa PIN solely on Safaricom&apos;s SIM prompt. GroupSave never
              requests, receives, or stores your PIN and never marks initiated payments as paid
              until verified by callback.
            </span>
          </div>

          {!daraja?.configured && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              Server `DARAJA_*` secrets are not yet configured. You can initiate a clearly labelled{' '}
              <strong>Sandbox test flow</strong> below to verify callback processing, receipts, and
              idempotency end-to-end.
            </p>
          )}

          {error && <p className="text-sm text-red-700 font-medium">{error}</p>}

          <div className="pt-2 flex flex-col-reverse sm:flex-row sm:justify-end gap-3 border-t border-line">
            <SecondaryButton onClick={onClose} disabled={submitting}>
              Cancel
            </SecondaryButton>
            {daraja?.configured ? (
              <PrimaryButton type="submit" disabled={submitting}>
                <Smartphone className="w-4 h-4" />
                {submitting ? 'Sending STK Push...' : 'Send M-Pesa prompt'}
              </PrimaryButton>
            ) : (
              <PrimaryButton type="submit" disabled={submitting}>
                <Smartphone className="w-4 h-4" />
                {submitting ? 'Initiating...' : 'Start Sandbox test flow'}
              </PrimaryButton>
            )}
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="p-4 rounded-xl bg-forest-50 border border-forest-100 space-y-2">
            <div className="flex items-center gap-2 text-forest-900 font-semibold text-sm">
              <CheckCircle2 className="w-4 h-4" />
              Payment initiated ({pending.environment === 'sandbox' ? 'Sandbox' : 'Live'})
            </div>
            <p className="text-xs text-ink-secondary leading-relaxed">
              {pending.customerMessage}
            </p>
            <p className="text-xs font-mono text-ink-muted">
              Ref: {pending.internalReference}
            </p>
          </div>

          {pending.environment === 'sandbox' && (
            <div className="space-y-2.5 p-4 rounded-xl border border-line bg-canvas">
              <p className="text-xs font-semibold text-ink">
                Test Safaricom callback outcome (Sandbox only)
              </p>
              <div className="grid grid-cols-2 gap-2">
                <SecondaryButton
                  onClick={() => void simulateCallback('success')}
                  disabled={verifying}
                  className="text-xs min-h-[38px]"
                >
                  Confirm paid (0)
                </SecondaryButton>
                <SecondaryButton
                  onClick={() => void simulateCallback('cancelled')}
                  disabled={verifying}
                  className="text-xs min-h-[38px]"
                >
                  Cancel (1032)
                </SecondaryButton>
                <SecondaryButton
                  onClick={() => void simulateCallback('insufficient_funds')}
                  disabled={verifying}
                  className="text-xs min-h-[38px]"
                >
                  Insufficient (1)
                </SecondaryButton>
                <SecondaryButton
                  onClick={() => void simulateCallback('timeout')}
                  disabled={verifying}
                  className="text-xs min-h-[38px]"
                >
                  Timeout (1037)
                </SecondaryButton>
              </div>
            </div>
          )}

          {simResult && (
            <p className="text-xs text-ink bg-surface border border-line rounded-lg p-3 leading-relaxed">
              {simResult}
            </p>
          )}

          {error && <p className="text-sm text-red-700 font-medium">{error}</p>}

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-line">
            <SecondaryButton onClick={() => void verifyStatus()} disabled={verifying}>
              <RefreshCw className={`w-4 h-4 ${verifying ? 'animate-spin' : ''}`} />
              Verify status
            </SecondaryButton>
            <PrimaryButton onClick={onClose}>Done</PrimaryButton>
          </div>
        </div>
      )}
    </Modal>
  );
}
