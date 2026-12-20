import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CalendarDays, RefreshCw, Scale, ScrollText } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatKes } from '../shared/format.ts';
import type { GroupDetailDto } from '../shared/groups.ts';
import type {
  ContributionRowDto,
  CycleDto,
  LedgerEntryDto,
  ReconciliationDto,
} from '../shared/ledger.ts';
import {
  Card,
  EmptyState,
  Modal,
  PrimaryButton,
  SecondaryButton,
  SkeletonRow,
} from './ui/Primitives.tsx';
import { PayNowModal } from './PayNowModal.tsx';

function statusColor(status: ContributionRowDto['status']): string {
  switch (status) {
    case 'paid':
      return 'text-emerald-700';
    case 'partial':
    case 'processing':
      return 'text-amber-700';
    case 'overdue':
    case 'failed':
      return 'text-red-700';
    default:
      return 'text-ink-secondary';
  }
}

export function GroupScheduleTab({
  groupId,
  canManage,
  onNotify,
  onChanged,
}: {
  groupId: string;
  canManage: boolean;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  onChanged: () => void;
}) {
  const [cycles, setCycles] = useState<CycleDto[]>([]);
  const [rows, setRows] = useState<ContributionRowDto[]>([]);
  const [selectedCycleId, setSelectedCycleId] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);

  // Sandbox payment test modal
  const [payTarget, setPayTarget] = useState<ContributionRowDto | null>(null);
  const [mpesaTarget, setMpesaTarget] = useState<ContributionRowDto | null>(null);
  const [payAmountKes, setPayAmountKes] = useState<number>(0);
  const [payPhone, setPayPhone] = useState('');
  const [payNote, setPayNote] = useState('');
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/contributions`);
      const data = (await res.json()) as {
        cycles?: CycleDto[];
        contributions?: ContributionRowDto[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? 'Could not load contribution schedule.');
      setCycles(data.cycles ?? []);
      setRows(data.contributions ?? []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load schedule.', 'error');
    } finally {
      setLoading(false);
    }
  }, [groupId, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/cycles/generate`, { method: 'POST' });
      const data = (await res.json()) as {
        cyclesCreated?: number;
        obligationsCreated?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? 'Could not generate schedule.');
      onNotify(
        `Schedule synced: ${data.cyclesCreated ?? 0} new cycles, ${data.obligationsCreated ?? 0} new obligations.`,
      );
      await load();
      onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not generate schedule.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const openPayModal = (row: ContributionRowDto) => {
    setPayTarget(row);
    setPayAmountKes(Math.max(1, (row.remainingCents || row.obligationCents) / 100));
    setPayPhone('');
    setPayNote('');
    setPayError(null);
  };

  const submitSandboxPay = async (e: FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setPayError(null);
    setPaying(true);
    try {
      const res = await authFetch(
        `/api/groups/${groupId}/contributions/${payTarget.id}/record-sandbox`,
        {
          method: 'POST',
          body: JSON.stringify({
            amountKes: payAmountKes,
            phoneNumber: payPhone.trim() || undefined,
            note: payNote.trim() || undefined,
          }),
        },
      );
      const data = (await res.json()) as { reference?: string; newStatus?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not record Sandbox payment.');
      onNotify(`Sandbox payment ${data.reference} recorded (${data.newStatus}).`);
      setPayTarget(null);
      await load();
      onChanged();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Payment recording failed.');
    } finally {
      setPaying(false);
    }
  };

  const visibleRows =
    selectedCycleId === 'all' ? rows : rows.filter((r) => r.cycleId === selectedCycleId);

  return (
    <div className="space-y-6">
      <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-ink">Equal contribution schedule</h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Generating or syncing creates cycles and member obligations idempotently without
            duplicating existing records.
          </p>
        </div>
        {canManage && (
          <PrimaryButton onClick={() => void handleGenerate()} disabled={generating}>
            <RefreshCw className={`w-4 h-4 ${generating ? 'animate-spin' : ''}`} />
            {generating ? 'Syncing...' : 'Generate / sync schedule'}
          </PrimaryButton>
        )}
      </Card>

      {loading ? (
        <Card>
          <SkeletonRow />
          <SkeletonRow />
        </Card>
      ) : cycles.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CalendarDays className="w-5 h-5" />}
            title="No contribution cycles generated yet"
            description="Activate your equal contribution schedule to generate due dates and individual obligations for every active member."
            primaryAction={
              canManage ? (
                <PrimaryButton onClick={() => void handleGenerate()} disabled={generating}>
                  Generate schedule
                </PrimaryButton>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <label htmlFor="cycle-filter" className="text-xs font-medium text-ink-muted">
              Cycle filter
            </label>
            <select
              id="cycle-filter"
              value={selectedCycleId}
              onChange={(e) => setSelectedCycleId(e.target.value)}
              className="h-9 px-3 rounded-lg border border-line bg-surface text-xs text-ink"
            >
              <option value="all">All cycles ({cycles.length})</option>
              {cycles.map((c) => (
                <option key={c.id} value={c.id}>
                  Cycle #{c.cycleNumber} · Due {c.dueDate} ({formatKes(c.collectedCents)} /{' '}
                  {formatKes(c.expectedTotalCents)})
                </option>
              ))}
            </select>
          </div>

          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-canvas border-b border-line text-xs text-ink-muted">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Cycle</th>
                    <th className="py-2.5 px-5 font-medium">Member</th>
                    <th className="py-2.5 px-5 font-medium text-right">Obligation</th>
                    <th className="py-2.5 px-5 font-medium text-right">Paid</th>
                    <th className="py-2.5 px-5 font-medium text-right">Remaining</th>
                    <th className="py-2.5 px-5 font-medium">Status</th>
                    <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-subtle">
                  {visibleRows.slice(0, 60).map((row) => (
                    <tr key={row.id} className="hover:bg-canvas/60">
                      <td className="py-3 px-5 font-mono text-xs text-ink tabular-nums whitespace-nowrap">
                        #{row.cycleNumber} · {row.dueDate}
                      </td>
                      <td className="py-3 px-5">
                        <p className="font-medium text-ink">{row.memberName}</p>
                        <p className="text-xs text-ink-muted">{row.memberEmail}</p>
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-ink">
                        {formatKes(row.obligationCents)}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-ink">
                        {formatKes(row.paidCents)}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-ink-secondary">
                        {formatKes(row.remainingCents)}
                      </td>
                      <td className={`py-3 px-5 text-xs font-medium capitalize ${statusColor(row.status)}`}>
                        {row.status}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap space-x-3">
                        {row.remainingCents > 0 ? (
                          <>
                            <button
                              type="button"
                              onClick={() => setMpesaTarget(row)}
                              className="text-xs font-semibold text-forest-900 hover:underline"
                            >
                              Pay Now
                            </button>
                            {canManage && (
                              <button
                                type="button"
                                onClick={() => openPayModal(row)}
                                className="text-xs font-medium text-ink-secondary hover:underline"
                              >
                                Test entry
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="text-xs text-ink-muted">Settled</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}

      <Modal
        open={Boolean(payTarget)}
        title="Record Sandbox test contribution"
        onClose={() => setPayTarget(null)}
      >
        {payTarget && (
          <form onSubmit={(e) => void submitSandboxPay(e)} className="space-y-4">
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              Sandbox test record only. This is not a live M-Pesa transaction and is permanently
              tagged as Sandbox in the financial ledger. Live Daraja STK Push arrives in Phase 4.
            </p>
            <div className="text-sm text-ink-secondary">
              Member: <strong className="text-ink">{payTarget.memberName}</strong> · Cycle #
              {payTarget.cycleNumber} · Remaining:{' '}
              <span className="font-mono tabular-nums">{formatKes(payTarget.remainingCents)}</span>
            </div>
            <div>
              <label htmlFor="sbx-amt" className="block text-xs font-medium text-ink mb-1">
                Amount (KES) — partial payments supported
              </label>
              <input
                id="sbx-amt"
                type="number"
                min={1}
                step={0.01}
                required
                value={payAmountKes}
                onChange={(e) => setPayAmountKes(Number(e.target.value))}
                className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink"
              />
            </div>
            <div>
              <label htmlFor="sbx-phone" className="block text-xs font-medium text-ink mb-1">
                Test phone number (optional)
              </label>
              <input
                id="sbx-phone"
                type="tel"
                value={payPhone}
                onChange={(e) => setPayPhone(e.target.value)}
                placeholder="0712 345 678"
                className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm text-ink"
              />
            </div>
            <div>
              <label htmlFor="sbx-note" className="block text-xs font-medium text-ink mb-1">
                Reference note (optional)
              </label>
              <input
                id="sbx-note"
                type="text"
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                placeholder="e.g. Partial instalment 1 of 2"
                className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
              />
            </div>
            {payError && <p className="text-sm text-red-700 font-medium">{payError}</p>}
            <div className="flex justify-end gap-3 pt-2 border-t border-line">
              <SecondaryButton onClick={() => setPayTarget(null)} disabled={paying}>
                Cancel
              </SecondaryButton>
              <PrimaryButton type="submit" disabled={paying}>
                {paying ? 'Posting...' : 'Post Sandbox entry'}
              </PrimaryButton>
            </div>
          </form>
        )}
      </Modal>

      <PayNowModal
        open={Boolean(mpesaTarget)}
        contribution={mpesaTarget}
        onClose={() => {
          setMpesaTarget(null);
          void load();
          onChanged();
        }}
        onSuccess={(msg) => {
          onNotify(msg);
          void load();
          onChanged();
        }}
      />
    </div>
  );
}

export function GroupLedgerTab({
  groupId,
  canManage,
  onNotify,
  onChanged,
}: {
  groupId: string;
  canManage: boolean;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  onChanged: () => void;
}) {
  const [balanceCents, setBalanceCents] = useState(0);
  const [entries, setEntries] = useState<LedgerEntryDto[]>([]);
  const [loading, setLoading] = useState(true);

  const [revTarget, setRevTarget] = useState<LedgerEntryDto | null>(null);
  const [revReason, setRevReason] = useState('');
  const [reversing, setReversing] = useState(false);
  const [revError, setRevError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/ledger`);
      const data = (await res.json()) as {
        ledgerBalanceCents?: number;
        entries?: LedgerEntryDto[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? 'Could not load ledger.');
      setBalanceCents(data.ledgerBalanceCents ?? 0);
      setEntries(data.entries ?? []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load ledger.', 'error');
    } finally {
      setLoading(false);
    }
  }, [groupId, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const submitReversal = async (e: FormEvent) => {
    e.preventDefault();
    if (!revTarget) return;
    setRevError(null);
    setReversing(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/ledger/${revTarget.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: revReason.trim() }),
      });
      const data = (await res.json()) as { referenceCode?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not post reversal.');
      onNotify(`Compensating reversal ${data.referenceCode} posted.`);
      setRevTarget(null);
      setRevReason('');
      await load();
      onChanged();
    } catch (err) {
      setRevError(err instanceof Error ? err.message : 'Reversal failed.');
    } finally {
      setReversing(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-ink-muted">Net recorded ledger balance</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-ink tabular-nums">
            {loading ? '—' : formatKes(balanceCents)}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">
            Append-only entries. Corrections always create new compensating reversal entries.
          </p>
        </div>
        <SecondaryButton onClick={() => void load()} disabled={loading}>
          Refresh ledger
        </SecondaryButton>
      </Card>

      <Card className="overflow-hidden">
        {loading ? (
          <SkeletonRow />
        ) : entries.length === 0 ? (
          <EmptyState
            icon={<ScrollText className="w-5 h-5" />}
            title="No ledger entries yet"
            description="Every verified contribution, withdrawal, refund, adjustment, and reversal generates an immutable entry here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-canvas border-b border-line text-xs text-ink-muted">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Reference</th>
                  <th className="py-2.5 px-5 font-medium">Type</th>
                  <th className="py-2.5 px-5 font-medium">Mode</th>
                  <th className="py-2.5 px-5 font-medium text-right">Amount</th>
                  <th className="py-2.5 px-5 font-medium text-right">Running balance</th>
                  <th className="py-2.5 px-5 font-medium">Recorded</th>
                  {canManage && <th className="py-2.5 px-5 font-medium text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-line-subtle">
                {entries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-canvas/60">
                    <td className="py-3 px-5">
                      <p className="font-mono text-xs font-medium text-ink">{entry.referenceCode}</p>
                      {entry.notes && (
                        <p className="text-xs text-ink-muted mt-0.5 max-w-xs truncate">{entry.notes}</p>
                      )}
                    </td>
                    <td className="py-3 px-5 text-xs capitalize text-ink-secondary">
                      {entry.entryType} ({entry.direction})
                    </td>
                    <td className="py-3 px-5 text-xs text-ink-secondary">
                      {entry.isSandbox ? 'Sandbox test' : 'Live'}
                    </td>
                    <td
                      className={`py-3 px-5 text-right font-mono tabular-nums font-medium ${
                        entry.direction === 'credit' ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {entry.direction === 'credit' ? '+' : '-'}
                      {formatKes(entry.amountCents)}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums text-ink">
                      {formatKes(entry.runningBalanceCents ?? 0)}
                    </td>
                    <td className="py-3 px-5 text-xs font-mono tabular-nums text-ink-muted whitespace-nowrap">
                      {new Date(entry.createdAt).toLocaleString('en-KE', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </td>
                    {canManage && (
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        {entry.entryType === 'reversal' ? (
                          <span className="text-xs text-ink-muted">Compensating</span>
                        ) : entry.alreadyReversed ? (
                          <span className="text-xs text-ink-muted">Reversed</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setRevTarget(entry);
                              setRevReason('');
                              setRevError(null);
                            }}
                            className="text-xs font-medium text-red-700 hover:underline"
                          >
                            Reverse
                          </button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(revTarget)}
        title="Post compensating reversal"
        onClose={() => setRevTarget(null)}
      >
        {revTarget && (
          <form onSubmit={(e) => void submitReversal(e)} className="space-y-4">
            <p className="text-sm text-ink-secondary leading-relaxed">
              The original entry <span className="font-mono text-ink">{revTarget.referenceCode}</span>{' '}
              will remain preserved in the audit log. A new opposite entry for{' '}
              <span className="font-mono text-ink tabular-nums">
                {formatKes(revTarget.amountCents)}
              </span>{' '}
              will be appended.
            </p>
            <div>
              <label htmlFor="rev-reason" className="block text-xs font-medium text-ink mb-1">
                Reason for reversal
              </label>
              <textarea
                id="rev-reason"
                rows={3}
                required
                minLength={5}
                value={revReason}
                onChange={(e) => setRevReason(e.target.value)}
                placeholder="Explain why this entry is being reversed..."
                className="w-full p-3 rounded-lg border border-line bg-surface text-sm text-ink"
              />
            </div>
            {revError && <p className="text-sm text-red-700 font-medium">{revError}</p>}
            <div className="flex justify-end gap-3 pt-2 border-t border-line">
              <SecondaryButton onClick={() => setRevTarget(null)} disabled={reversing}>
                Cancel
              </SecondaryButton>
              <PrimaryButton type="submit" disabled={reversing}>
                {reversing ? 'Posting...' : 'Post reversal entry'}
              </PrimaryButton>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

export function GroupReconcileTab({
  groupId,
  accounts,
  canManage,
  onNotify,
}: {
  groupId: string;
  accounts: GroupDetailDto['accounts'];
  canManage: boolean;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}) {
  const [records, setRecords] = useState<ReconciliationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [periodEnd, setPeriodEnd] = useState(() => new Date().toISOString().slice(0, 10));
  const [externalBalanceKes, setExternalBalanceKes] = useState<number>(0);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [resolveTarget, setResolveTarget] = useState<ReconciliationDto | null>(null);
  const [resolveNotes, setResolveNotes] = useState('');
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    if (!accountId && accounts[0]?.id) {
      setAccountId(accounts[0].id);
    }
  }, [accountId, accounts]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/reconciliations`);
      const data = (await res.json()) as { reconciliations?: ReconciliationDto[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not load reconciliations.');
      setRecords(data.reconciliations ?? []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load reconciliations.', 'error');
    } finally {
      setLoading(false);
    }
  }, [groupId, onNotify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/reconciliations`, {
        method: 'POST',
        body: JSON.stringify({
          accountId,
          periodEnd,
          externalBalanceKes,
          notes: notes.trim() || undefined,
        }),
      });
      const data = (await res.json()) as { reconciliation?: { status: string }; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not record reconciliation.');
      onNotify(
        data.reconciliation?.status === 'matched'
          ? 'Reconciliation matched external account balance.'
          : 'Discrepancy logged for investigation.',
      );
      setNotes('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Reconciliation failed.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResolve = async (e: FormEvent) => {
    e.preventDefault();
    if (!resolveTarget) return;
    setResolving(true);
    try {
      const res = await authFetch(
        `/api/groups/${groupId}/reconciliations/${resolveTarget.id}/resolve`,
        {
          method: 'POST',
          body: JSON.stringify({ notes: resolveNotes.trim() }),
        },
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not resolve discrepancy.');
      onNotify('Discrepancy marked resolved.');
      setResolveTarget(null);
      setResolveNotes('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Resolution failed.', 'error');
    } finally {
      setResolving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {canManage && (
        <Card className="lg:col-span-5 p-6">
          <h2 className="text-base font-semibold text-ink">Compare external balance</h2>
          <p className="mt-1 text-xs text-ink-secondary">
            Verify that GroupSave&apos;s recorded ledger balance matches your group&apos;s actual
            Paybill, Till, or bank statement balance.
          </p>
          {accounts.length === 0 ? (
            <p className="mt-4 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              Link a destination account in the Manage tab before running reconciliations.
            </p>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
              <div>
                <label htmlFor="rec-acc" className="block text-xs font-medium text-ink mb-1">
                  Destination account
                </label>
                <select
                  id="rec-acc"
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.accountLabel} ({a.shortcodeOrBankCode})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="rec-date" className="block text-xs font-medium text-ink mb-1">
                    Period end
                  </label>
                  <input
                    id="rec-date"
                    type="date"
                    value={periodEnd}
                    onChange={(e) => setPeriodEnd(e.target.value)}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="rec-bal" className="block text-xs font-medium text-ink mb-1">
                    Statement balance (KES)
                  </label>
                  <input
                    id="rec-bal"
                    type="number"
                    min={0}
                    step={0.01}
                    value={externalBalanceKes}
                    onChange={(e) => setExternalBalanceKes(Number(e.target.value))}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="rec-notes" className="block text-xs font-medium text-ink mb-1">
                  Notes (optional)
                </label>
                <textarea
                  id="rec-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Statement reference or explanation"
                  className="w-full p-3 rounded-lg border border-line bg-surface text-sm text-ink"
                />
              </div>
              <PrimaryButton type="submit" disabled={submitting || !accountId}>
                {submitting ? 'Checking...' : 'Record reconciliation'}
              </PrimaryButton>
            </form>
          )}
        </Card>
      )}

      <Card className={`${canManage ? 'lg:col-span-7' : 'lg:col-span-12'} overflow-hidden`}>
        <div className="px-6 py-4 border-b border-line flex items-center justify-between">
          <h2 className="text-base font-semibold text-ink">Reconciliation history</h2>
          <Scale className="w-4 h-4 text-ink-muted" />
        </div>
        {loading ? (
          <SkeletonRow />
        ) : records.length === 0 ? (
          <EmptyState
            icon={<Scale className="w-5 h-5" />}
            title="No reconciliations recorded yet"
            description="Regular balance checks keep ledger totals aligned with your external bank or M-Pesa statement."
          />
        ) : (
          <div className="divide-y divide-line-subtle">
            {records.map((rec) => (
              <div key={rec.id} className="px-6 py-4 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-ink">
                    {rec.accountLabel} · {rec.periodEnd}
                  </p>
                  <span
                    className={`text-xs font-medium capitalize ${
                      rec.status === 'matched'
                        ? 'text-emerald-700'
                        : rec.status === 'discrepancy'
                          ? 'text-red-700'
                          : 'text-ink-secondary'
                    }`}
                  >
                    {rec.status}
                  </span>
                </div>
                <p className="text-xs font-mono tabular-nums text-ink-secondary">
                  Ledger: {formatKes(rec.ledgerBalanceCents)} · External:{' '}
                  {formatKes(rec.externalBalanceCents)} · Diff:{' '}
                  {formatKes(rec.discrepancyCents)}
                </p>
                {rec.notes && <p className="text-xs text-ink-muted">{rec.notes}</p>}
                {canManage && rec.status === 'discrepancy' && (
                  <button
                    type="button"
                    onClick={() => {
                      setResolveTarget(rec);
                      setResolveNotes('');
                    }}
                    className="text-xs font-medium text-forest-900 hover:underline pt-1"
                  >
                    Mark resolved
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(resolveTarget)}
        title="Resolve discrepancy"
        onClose={() => setResolveTarget(null)}
      >
        <form onSubmit={(e) => void handleResolve(e)} className="space-y-4">
          <p className="text-sm text-ink-secondary">
            Record how this discrepancy was investigated and resolved for audit traceability.
          </p>
          <textarea
            rows={3}
            required
            minLength={5}
            value={resolveNotes}
            onChange={(e) => setResolveNotes(e.target.value)}
            placeholder="Resolution details..."
            className="w-full p-3 rounded-lg border border-line bg-surface text-sm text-ink"
          />
          <div className="flex justify-end gap-3 pt-2 border-t border-line">
            <SecondaryButton onClick={() => setResolveTarget(null)} disabled={resolving}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={resolving}>
              {resolving ? 'Saving...' : 'Confirm resolved'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}
