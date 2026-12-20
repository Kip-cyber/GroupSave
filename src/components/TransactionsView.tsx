import { useCallback, useEffect, useState } from 'react';
import { ReceiptText, RefreshCw, ShieldCheck } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatKes } from '../shared/format.ts';
import type { PaymentTransactionDto } from '../shared/ledger.ts';
import type { DarajaStatus } from '../services/payments/darajaProvider.ts';
import { ReceiptModal } from './ReceiptModal.tsx';
import { Card, EmptyState, SecondaryButton, SectionHeader, SkeletonRow } from './ui/Primitives.tsx';

export function TransactionsView() {
  const [filter, setFilter] = useState<'all' | 'completed' | 'pending' | 'sandbox'>('all');
  const [daraja, setDaraja] = useState<DarajaStatus | null>(null);
  const [transactions, setTransactions] = useState<PaymentTransactionDto[]>([]);
  const [loadingTx, setLoadingTx] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [receiptTxId, setReceiptTxId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoadingTx(true);
    setLoadError(null);
    try {
      const [statusRes, txRes] = await Promise.all([
        authFetch('/api/payments/daraja/status'),
        authFetch('/api/transactions/my'),
      ]);
      if (statusRes.ok) {
        const sData = (await statusRes.json()) as { status: DarajaStatus };
        setDaraja(sData.status);
      }
      if (!txRes.ok) {
        throw new Error('Could not load transaction history.');
      }
      const tData = (await txRes.json()) as { transactions: PaymentTransactionDto[] };
      setTransactions(tData.transactions ?? []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load payment records.');
    } finally {
      setLoadingTx(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleVerify = async (txId: string) => {
    setVerifyingId(txId);
    setStatusMessage(null);
    setLoadError(null);
    try {
      const res = await authFetch(`/api/payments/${txId}/verify`, { method: 'POST' });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Verification failed.');
      setStatusMessage(data.message ?? 'Transaction status checked.');
      await loadAll();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to verify status.');
    } finally {
      setVerifyingId(null);
    }
  };

  const filtered = transactions.filter((tx) => {
    if (filter === 'all') return true;
    if (filter === 'completed') return tx.status === 'completed';
    if (filter === 'pending') return tx.status === 'initiated' || tx.status === 'pending_callback';
    return tx.environment === 'sandbox';
  });

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Transactions & Ledger"
        description="Track verified M-Pesa Daraja payments, Sandbox test entries, receipts, and immutable ledger history in Kenyan Shillings (KES)."
        action={
          <SecondaryButton onClick={() => void loadAll()} disabled={loadingTx}>
            Refresh
          </SecondaryButton>
        }
      />

      {/* Daraja Sandbox Readiness Panel */}
      <Card className="p-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-ink">
              Safaricom Daraja API ({daraja?.environment === 'production' ? 'Production' : 'Sandbox'})
            </h2>
            <p className="mt-1 text-sm text-ink-secondary max-w-2xl">
              Server-side STK Push initiation, status query verification, and idempotent callbacks
              keep secrets strictly on the server. M-Pesa PINs are never captured or stored.
            </p>
          </div>
          <span
            className={`text-xs font-medium shrink-0 ${
              daraja?.configured ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {daraja ? (daraja.configured ? 'Sandbox credentials set' : 'Sandbox keys not set') : 'Checking...'}
          </span>
        </div>

        {statusMessage && (
          <p className="mt-3 text-sm text-forest-900 bg-forest-50 border border-forest-100 rounded-lg p-3">
            {statusMessage}
          </p>
        )}
        {loadError && <p className="mt-3 text-sm text-red-700">{loadError}</p>}

        {daraja && (
          <div className="mt-5 pt-5 border-t border-line grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs">
            {[
              { label: 'Consumer key', ok: daraja.hasConsumerKey },
              { label: 'Consumer secret', ok: daraja.hasConsumerSecret },
              { label: 'Shortcode', ok: daraja.hasShortcode },
              { label: 'Passkey', ok: daraja.hasPasskey },
              { label: 'Callback URL', ok: daraja.hasCallbackUrl },
            ].map((item) => (
              <div key={item.label} className="space-y-1">
                <p className="text-ink-muted">{item.label}</p>
                <p className={item.ok ? 'font-medium text-emerald-700' : 'font-medium text-ink-secondary'}>
                  {item.ok ? 'Configured' : 'Missing'}
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Filter Tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg overflow-x-auto max-w-full">
        {(['all', 'completed', 'pending', 'sandbox'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={`min-h-[36px] px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 capitalize ${
              filter === tab
                ? 'bg-surface text-ink shadow-xs'
                : 'text-ink-secondary hover:text-ink'
            }`}
          >
            {tab === 'all' ? `All (${transactions.length})` : tab}
          </button>
        ))}
      </div>

      <Card className="overflow-hidden">
        {loadingTx ? (
          <div>
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ) : filtered.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-canvas border-b border-line text-xs text-ink-muted">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Reference</th>
                  <th className="py-2.5 px-5 font-medium">Group / Member</th>
                  <th className="py-2.5 px-5 font-medium">Mode</th>
                  <th className="py-2.5 px-5 font-medium">Status</th>
                  <th className="py-2.5 px-5 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-subtle">
                {filtered.map((tx) => {
                  const isPending =
                    tx.status === 'initiated' || tx.status === 'pending_callback';
                  return (
                    <tr key={tx.id} className="hover:bg-canvas/60">
                      <td className="py-3 px-5">
                        <p className="font-mono text-xs font-medium text-ink">
                          {tx.mpesaReceiptNumber || tx.internalReference}
                        </p>
                        <p className="text-xs text-ink-muted font-mono">
                          {tx.phoneE164} ·{' '}
                          {new Date(tx.createdAt).toLocaleDateString('en-KE')}
                        </p>
                      </td>
                      <td className="py-3 px-5">
                        <p className="font-medium text-ink">{tx.groupName}</p>
                        <p className="text-xs text-ink-muted">{tx.memberName}</p>
                      </td>
                      <td className="py-3 px-5 text-xs text-ink-secondary capitalize">
                        {tx.environment === 'sandbox' ? 'Sandbox test' : 'Live'}
                      </td>
                      <td
                        className={`py-3 px-5 text-xs font-medium capitalize ${
                          tx.status === 'completed'
                            ? 'text-emerald-700'
                            : tx.status === 'failed' || tx.status === 'cancelled' || tx.status === 'timeout'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {tx.status.replace('_', ' ')}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums font-medium text-ink">
                        {formatKes(tx.amountCents)}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap space-x-3">
                        {isPending && (
                          <button
                            type="button"
                            disabled={verifyingId === tx.id}
                            onClick={() => void handleVerify(tx.id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-amber-800 hover:underline"
                          >
                            <RefreshCw className={`w-3 h-3 ${verifyingId === tx.id ? 'animate-spin' : ''}`} />
                            Verify
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setReceiptTxId(tx.id)}
                          className="text-xs font-medium text-forest-900 hover:underline"
                        >
                          Receipt
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={<ReceiptText className="w-5 h-5" />}
            title="No recorded transactions yet"
            description="Open any savings group's Schedule tab and select Pay Now to initiate an M-Pesa Daraja payment or Sandbox test flow."
          />
        )}
      </Card>

      <div className="flex items-start gap-2.5 text-xs text-ink-muted px-1">
        <ShieldCheck className="w-4 h-4 text-forest-900 shrink-0 mt-0.5" />
        <span>
          Every ledger row stores integer KES cents and forbids silent edits or deletions;
          reversals and refunds generate compensating entries linked to the original record.
        </span>
      </div>

      <ReceiptModal
        transactionId={receiptTxId}
        onClose={() => setReceiptTxId(null)}
        onNotify={(msg) => setStatusMessage(msg)}
      />
    </div>
  );
}
