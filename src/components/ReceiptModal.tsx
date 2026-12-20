import { useEffect, useState } from 'react';
import { Copy, Printer } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatKes } from '../shared/format.ts';
import { Modal, PrimaryButton, SecondaryButton } from './ui/Primitives.tsx';

interface ReceiptDto {
  id: string;
  groupName: string;
  memberName: string;
  amountCents: number;
  phoneDisplay: string;
  internalReference: string;
  mpesaReceiptNumber: string | null;
  environment: string;
  status: string;
  resultDesc: string | null;
  destinationAccount: string;
  verifiedAt: string | null;
  createdAt: string;
}

export function ReceiptModal({
  transactionId,
  onClose,
  onNotify,
}: {
  transactionId: string | null;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}) {
  const [receipt, setReceipt] = useState<ReceiptDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!transactionId) {
      setReceipt(null);
      return;
    }
    setLoading(true);
    setError(null);
    authFetch(`/api/payments/${transactionId}/receipt`)
      .then(async (res) => {
        const data = (await res.json()) as { receipt?: ReceiptDto; error?: string };
        if (!res.ok || !data.receipt) throw new Error(data.error ?? 'Could not load receipt.');
        setReceipt(data.receipt);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load receipt.'))
      .finally(() => setLoading(false));
  }, [transactionId]);

  const copyReceipt = async () => {
    if (!receipt) return;
    const code = receipt.mpesaReceiptNumber || receipt.internalReference;
    try {
      await navigator.clipboard.writeText(code);
      onNotify?.('Receipt reference copied.');
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <Modal open={Boolean(transactionId)} title="Payment receipt" onClose={onClose}>
      {loading ? (
        <p className="text-sm text-ink-secondary py-6 text-center">Loading receipt...</p>
      ) : error ? (
        <p className="text-sm text-red-700 py-4">{error}</p>
      ) : receipt ? (
        <div className="space-y-5">
          <div className="rounded-xl border border-line bg-canvas p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-ink-muted">
                  {receipt.environment === 'sandbox' ? 'Sandbox test receipt' : 'Verified M-Pesa receipt'}
                </p>
                <p className="mt-1 font-mono text-2xl font-semibold text-ink tabular-nums">
                  {formatKes(receipt.amountCents)}
                </p>
              </div>
              <span
                className={`text-xs font-medium capitalize ${
                  receipt.status === 'completed' ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {receipt.status.replace('_', ' ')}
              </span>
            </div>

            <div className="pt-3 border-t border-line divide-y divide-line-subtle text-sm">
              <div className="py-2 flex justify-between gap-3">
                <span className="text-ink-muted">Group</span>
                <span className="font-medium text-ink text-right">{receipt.groupName}</span>
              </div>
              <div className="py-2 flex justify-between gap-3">
                <span className="text-ink-muted">Member</span>
                <span className="text-ink text-right">{receipt.memberName}</span>
              </div>
              <div className="py-2 flex justify-between gap-3">
                <span className="text-ink-muted">Phone</span>
                <span className="font-mono text-xs text-ink">{receipt.phoneDisplay}</span>
              </div>
              <div className="py-2 flex justify-between gap-3">
                <span className="text-ink-muted">M-Pesa receipt</span>
                <span className="font-mono text-xs font-semibold text-ink">
                  {receipt.mpesaReceiptNumber || '—'}
                </span>
              </div>
              <div className="py-2 flex justify-between gap-3">
                <span className="text-ink-muted">Internal ref</span>
                <span className="font-mono text-xs text-ink">{receipt.internalReference}</span>
              </div>
              <div className="py-2 flex justify-between gap-3">
                <span className="text-ink-muted">Destination</span>
                <span className="text-xs text-ink text-right">{receipt.destinationAccount}</span>
              </div>
              <div className="py-2 flex justify-between gap-3">
                <span className="text-ink-muted">Timestamp</span>
                <span className="font-mono text-xs text-ink">
                  {new Date(receipt.verifiedAt || receipt.createdAt).toLocaleString('en-KE', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3">
            <SecondaryButton onClick={() => void copyReceipt()}>
              <Copy className="w-4 h-4" />
              Copy code
            </SecondaryButton>
            <SecondaryButton onClick={() => window.print()}>
              <Printer className="w-4 h-4" />
              Print
            </SecondaryButton>
            <PrimaryButton onClick={onClose}>Close</PrimaryButton>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
