import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, FileCheck2, ShieldAlert, XCircle } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatKes } from '../shared/format.ts';
import type { GroupDetailDto } from '../shared/groups.ts';
import type {
  ApprovalModel,
  WithdrawalOverviewDto,
  WithdrawalRequestDto,
} from '../shared/withdrawals.ts';
import {
  Card,
  EmptyState,
  PrimaryButton,
  SecondaryButton,
  SkeletonRow,
} from './ui/Primitives.tsx';

interface GroupWithdrawalsTabProps {
  groupId: string;
  accounts: GroupDetailDto['accounts'];
  isAdmin: boolean;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
  onChanged: () => void;
}

const MODEL_LABELS: Record<ApprovalModel, string> = {
  admin_only: 'Admin only',
  majority: 'Simple majority (>50%)',
  unanimous: 'Unanimous (100%)',
  threshold: 'Custom percentage threshold',
};

function formatRuleSummary(rule: {
  approvalModel: ApprovalModel;
  thresholdPercent: number | null;
  minApprovers: number | null;
}) {
  if (rule.approvalModel === 'threshold') {
    return `${rule.thresholdPercent ?? 60}% threshold (min ${rule.minApprovers ?? 1})`;
  }
  if (rule.approvalModel === 'admin_only') {
    return `Admin only (min ${rule.minApprovers ?? 1} admin)`;
  }
  if (rule.approvalModel === 'unanimous') {
    return 'Unanimous (all active members)';
  }
  return `Majority (min ${rule.minApprovers ?? 1})`;
}

export function GroupWithdrawalsTab({
  groupId,
  accounts,
  isAdmin,
  onNotify,
  onChanged,
}: GroupWithdrawalsTabProps) {
  const [data, setData] = useState<WithdrawalOverviewDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Rule editor state (admin only)
  const [ruleModel, setRuleModel] = useState<ApprovalModel>('majority');
  const [ruleThreshold, setRuleThreshold] = useState(60);
  const [ruleMinApprovers, setRuleMinApprovers] = useState(1);
  const [savingRule, setSavingRule] = useState(false);
  const [showRuleForm, setShowRuleForm] = useState(false);

  // Withdrawal request form state
  const [reqAccountId, setReqAccountId] = useState('');
  const [reqAmountKes, setReqAmountKes] = useState('');
  const [reqReason, setReqReason] = useState('');
  const [submittingReq, setSubmittingReq] = useState(false);

  // Voting comments keyed by request ID
  const [voteComments, setVoteComments] = useState<Record<string, string>>({});
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/groups/${groupId}/withdrawals`);
      const json = (await res.json()) as { overview?: WithdrawalOverviewDto; error?: string };
      if (!res.ok || !json.overview) {
        throw new Error(json.error ?? 'Could not load withdrawals.');
      }
      setData(json.overview);
      if (json.overview.activeRule) {
        setRuleModel(json.overview.activeRule.approvalModel);
        setRuleThreshold(json.overview.activeRule.thresholdPercent ?? 60);
        setRuleMinApprovers(json.overview.activeRule.minApprovers ?? 1);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load withdrawals.');
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!reqAccountId && accounts.length > 0) {
      const primary = accounts.find((a) => a.isPrimary) ?? accounts[0];
      setReqAccountId(primary.id);
    }
  }, [accounts, reqAccountId]);

  const handleSaveRule = async (e: FormEvent) => {
    e.preventDefault();
    setSavingRule(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/withdrawal-rules`, {
        method: 'POST',
        body: JSON.stringify({
          approvalModel: ruleModel,
          thresholdPercent: ruleModel === 'threshold' ? ruleThreshold : null,
          minApprovers: ruleMinApprovers,
        }),
      });
      const json = (await res.json()) as { version?: number; error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not update withdrawal rule.');
      onNotify(`Withdrawal rule v${json.version} saved.`);
      setShowRuleForm(false);
      await load();
      onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save rule.', 'error');
    } finally {
      setSavingRule(false);
    }
  };

  const handleCreateRequest = async (e: FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(reqAmountKes);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      onNotify('Enter a valid withdrawal amount in KES.', 'error');
      return;
    }
    setSubmittingReq(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/withdrawals`, {
        method: 'POST',
        body: JSON.stringify({
          destinationAccountId: reqAccountId,
          amountKes: numericAmount,
          reason: reqReason.trim(),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not submit withdrawal request.');
      setReqAmountKes('');
      setReqReason('');
      onNotify('Withdrawal request submitted for approval.');
      await load();
      onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not submit request.', 'error');
    } finally {
      setSubmittingReq(false);
    }
  };

  const handleVote = async (req: WithdrawalRequestDto, decision: 'approve' | 'reject') => {
    setBusyRequestId(req.id);
    try {
      const res = await authFetch(`/api/groups/${groupId}/withdrawals/${req.id}/vote`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          comment: voteComments[req.id]?.trim() || undefined,
        }),
      });
      const json = (await res.json()) as { status?: string; error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not record your vote.');
      setVoteComments((prev) => ({ ...prev, [req.id]: '' }));
      onNotify(
        json.status === 'approved'
          ? 'Quorum reached — withdrawal approved.'
          : json.status === 'rejected'
            ? 'Withdrawal request rejected.'
            : 'Your vote has been recorded.',
      );
      await load();
      onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not record vote.', 'error');
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleCancel = async (requestId: string) => {
    setBusyRequestId(requestId);
    try {
      const res = await authFetch(`/api/groups/${groupId}/withdrawals/${requestId}/cancel`, {
        method: 'POST',
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not cancel request.');
      onNotify('Withdrawal request cancelled and funds released.');
      await load();
      onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not cancel request.', 'error');
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleExecute = async (requestId: string) => {
    setBusyRequestId(requestId);
    try {
      const res = await authFetch(`/api/groups/${groupId}/withdrawals/${requestId}/execute`, {
        method: 'POST',
      });
      const json = (await res.json()) as { paymentReference?: string; error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not execute withdrawal.');
      onNotify(`Withdrawal executed (${json.paymentReference ?? 'posted'}).`);
      await load();
      onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Execution failed.', 'error');
    } finally {
      setBusyRequestId(null);
    }
  };

  if (loading && !data) {
    return (
      <Card className="overflow-hidden">
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </Card>
    );
  }

  if (error || !data) {
    return (
      <Card className="p-6 text-sm text-red-700">
        {error ?? 'Could not load withdrawal governance details.'}
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Balance Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 border border-line rounded-xl bg-surface divide-y sm:divide-y-0 sm:divide-x divide-line">
        <div className="p-5">
          <p className="text-xs font-medium text-ink-muted">Ledger balance</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-ink tabular-nums">
            {formatKes(data.balance.ledgerBalanceCents)}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">Net immutable credits minus debits</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-ink-muted">Reserved by open requests</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-ink tabular-nums">
            {formatKes(data.balance.reservedCents)}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">Pending and approved payouts</p>
        </div>
        <div className="p-5">
          <p className="text-xs font-medium text-ink-muted">Available to withdraw</p>
          <p className="mt-1.5 font-mono text-2xl font-semibold text-forest-900 tabular-nums">
            {formatKes(data.balance.availableBalanceCents)}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">After reserved requests</p>
        </div>
      </div>

      {/* Discrepancy Hold Notice */}
      {data.balance.openDiscrepancyCount > 0 && (
        <Card className="p-4 border-amber-300 bg-amber-50/60 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
          <div className="text-sm text-amber-900">
            <p className="font-semibold">
              Payout execution paused — {data.balance.openDiscrepancyCount} open reconciliation{' '}
              {data.balance.openDiscrepancyCount === 1 ? 'discrepancy' : 'discrepancies'}
            </p>
            <p className="mt-0.5 text-xs text-amber-800">
              Resolve account variances in the Reconcile tab before executing approved withdrawals.
            </p>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Rule Governance + Request Form */}
        <div className="lg:col-span-5 space-y-6">
          {/* Active Withdrawal Rule */}
          <Card className="p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-ink">Withdrawal rule</h2>
                <p className="mt-1 text-xs text-ink-secondary">
                  Changes create a new version. Existing requests keep the rule they started under.
                </p>
              </div>
              {isAdmin && (
                <SecondaryButton onClick={() => setShowRuleForm((v) => !v)}>
                  {showRuleForm ? 'Cancel' : data.activeRule ? 'New version' : 'Configure'}
                </SecondaryButton>
              )}
            </div>

            {data.activeRule ? (
              <div className="p-4 rounded-lg border border-line bg-canvas/60 text-sm space-y-1">
                <p className="font-semibold text-ink">
                  Version {data.activeRule.version} · {MODEL_LABELS[data.activeRule.approvalModel]}
                </p>
                <p className="text-xs text-ink-secondary">
                  {formatRuleSummary(data.activeRule)} · Set by {data.activeRule.createdByName}
                </p>
                <p className="text-xs text-ink-muted font-mono tabular-nums">
                  {data.activeMemberCount} active members · {data.activeAdminCount} active admins
                </p>
              </div>
            ) : (
              <div className="p-4 rounded-lg border border-amber-200 bg-amber-50/40 text-xs text-amber-900">
                No withdrawal rule configured yet. A group administrator must set an approval rule
                before requests can be submitted.
              </div>
            )}

            {isAdmin && showRuleForm && (
              <form onSubmit={(e) => void handleSaveRule(e)} className="space-y-3 pt-2 border-t border-line">
                <div>
                  <label htmlFor="wr-model" className="block text-xs font-medium text-ink mb-1">
                    Approval model
                  </label>
                  <select
                    id="wr-model"
                    value={ruleModel}
                    onChange={(e) => setRuleModel(e.target.value as ApprovalModel)}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                  >
                    <option value="admin_only">Admin only</option>
                    <option value="majority">Simple majority (&gt;50% of active members)</option>
                    <option value="unanimous">Unanimous (all active members)</option>
                    <option value="threshold">Custom percentage threshold</option>
                  </select>
                </div>

                {ruleModel === 'threshold' && (
                  <div>
                    <label htmlFor="wr-pct" className="block text-xs font-medium text-ink mb-1">
                      Required approval percentage (1–100%)
                    </label>
                    <input
                      id="wr-pct"
                      type="number"
                      min={1}
                      max={100}
                      value={ruleThreshold}
                      onChange={(e) => setRuleThreshold(Number(e.target.value))}
                      className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="wr-min" className="block text-xs font-medium text-ink mb-1">
                    Minimum approvers floor
                  </label>
                  <input
                    id="wr-min"
                    type="number"
                    min={1}
                    max={100}
                    value={ruleMinApprovers}
                    onChange={(e) => setRuleMinApprovers(Number(e.target.value))}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink"
                  />
                </div>

                <PrimaryButton type="submit" disabled={savingRule}>
                  {savingRule ? 'Saving rule...' : 'Publish rule version'}
                </PrimaryButton>
              </form>
            )}

            {data.ruleHistory.length > 1 && (
              <div className="pt-2 border-t border-line space-y-2">
                <p className="text-xs font-medium text-ink-muted">Previous versions</p>
                <div className="space-y-1.5">
                  {data.ruleHistory.slice(1, 5).map((r) => (
                    <p key={r.id} className="text-xs text-ink-secondary font-mono tabular-nums">
                      v{r.version} · {formatRuleSummary(r)} ·{' '}
                      {new Date(r.createdAt).toLocaleDateString('en-KE')}
                    </p>
                  ))}
                </div>
              </div>
            )}
          </Card>

          {/* Submit Withdrawal Request */}
          <Card className="p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-ink">Request a withdrawal</h2>
              <p className="mt-1 text-xs text-ink-secondary">
                Requests reserve funds immediately and require quorum before execution. Sandbox
                accounts post simulated payout debits to the ledger; live disbursements require
                verified accounts.
              </p>
            </div>

            {!data.activeRule ? (
              <p className="text-xs text-ink-muted">
                Configure a withdrawal rule above first.
              </p>
            ) : accounts.length === 0 ? (
              <p className="text-xs text-ink-muted">
                Link a destination account in the Manage tab before requesting a withdrawal.
              </p>
            ) : !data.canRequestWithdrawal ? (
              <p className="text-xs text-ink-muted">
                Under admin-only rules, only group administrators or treasurers can submit
                withdrawal requests.
              </p>
            ) : (
              <form onSubmit={(e) => void handleCreateRequest(e)} className="space-y-3">
                <div>
                  <label htmlFor="wq-acct" className="block text-xs font-medium text-ink mb-1">
                    Destination account
                  </label>
                  <select
                    id="wq-acct"
                    required
                    value={reqAccountId}
                    onChange={(e) => setReqAccountId(e.target.value)}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                  >
                    {accounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.accountLabel} ({acc.isSandbox ? 'Sandbox' : 'Live'} ·{' '}
                        {acc.shortcodeOrBankCode})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="wq-amt" className="block text-xs font-medium text-ink mb-1">
                    Amount (KES)
                  </label>
                  <input
                    id="wq-amt"
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={reqAmountKes}
                    onChange={(e) => setReqAmountKes(e.target.value)}
                    placeholder="e.g. 5000"
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink"
                  />
                </div>

                <div>
                  <label htmlFor="wq-reason" className="block text-xs font-medium text-ink mb-1">
                    Purpose / reason
                  </label>
                  <textarea
                    id="wq-reason"
                    rows={2}
                    required
                    minLength={5}
                    value={reqReason}
                    onChange={(e) => setReqReason(e.target.value)}
                    placeholder="Explain what this disbursement will cover..."
                    className="w-full p-3 rounded-lg border border-line bg-surface text-sm text-ink"
                  />
                </div>

                <PrimaryButton
                  type="submit"
                  disabled={submittingReq || data.balance.availableBalanceCents <= 0}
                >
                  {submittingReq ? 'Submitting...' : 'Submit request'}
                </PrimaryButton>
              </form>
            )}
          </Card>
        </div>

        {/* Right: Requests & Voting Queue */}
        <Card className="lg:col-span-7 overflow-hidden">
          <div className="px-6 py-4 border-b border-line flex items-center justify-between">
            <h2 className="text-base font-semibold text-ink">Withdrawal requests &amp; votes</h2>
            <span className="text-xs font-mono text-ink-muted tabular-nums">
              {data.requests.length} total
            </span>
          </div>

          {data.requests.length === 0 ? (
            <EmptyState
              icon={<FileCheck2 className="w-5 h-5" />}
              title="No withdrawal requests yet"
              description="Requests submitted by authorised members will appear here with their pinned approval rule and live vote tally."
            />
          ) : (
            <div className="divide-y divide-line">
              {data.requests.map((req) => {
                const progressPct = Math.min(
                  100,
                  Math.round((req.approveCount / Math.max(1, req.requiredApprovals)) * 100),
                );
                const busy = busyRequestId === req.id;

                return (
                  <div key={req.id} className="p-6 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-xl font-semibold text-ink tabular-nums">
                          {formatKes(req.amountCents)}
                        </p>
                        <p className="mt-1 text-sm text-ink">{req.reason}</p>
                        <p className="mt-1 text-xs text-ink-muted">
                          Requested by <span className="font-medium text-ink">{req.requestedByName}</span>
                          {' · '}
                          To {req.destinationAccountLabel}
                          {req.destinationIsSandbox ? ' (Sandbox)' : ''}
                          {' · '}
                          Rule v{req.ruleVersion} ({MODEL_LABELS[req.ruleModel]})
                        </p>
                      </div>
                      <div className="sm:text-right shrink-0">
                        <p className="text-xs font-semibold uppercase tracking-wide text-ink">
                          {req.status}
                        </p>
                        <p className="mt-0.5 text-xs text-ink-muted font-mono tabular-nums">
                          {new Date(req.createdAt).toLocaleDateString('en-KE')}
                        </p>
                      </div>
                    </div>

                    {/* Quorum progress */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-ink-secondary font-mono tabular-nums">
                        <span>
                          Approvals: {req.approveCount} / {req.requiredApprovals} required
                        </span>
                        <span>Rejections: {req.rejectCount}</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            req.status === 'rejected'
                              ? 'bg-red-600'
                              : req.status === 'cancelled'
                                ? 'bg-slate-400'
                                : 'bg-forest-900'
                          }`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>

                    {req.paymentReference && (
                      <p className="text-xs font-mono text-forest-900">
                        Ledger reference: {req.paymentReference}
                      </p>
                    )}

                    {/* Voting Controls */}
                    {req.canCurrentUserVote && (
                      <div className="p-4 rounded-lg border border-line bg-canvas/50 space-y-3">
                        <input
                          type="text"
                          value={voteComments[req.id] ?? ''}
                          onChange={(e) =>
                            setVoteComments((prev) => ({ ...prev, [req.id]: e.target.value }))
                          }
                          placeholder="Optional note with your vote..."
                          className="w-full h-10 px-3 rounded-lg border border-line bg-surface text-xs text-ink"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <PrimaryButton
                            disabled={busy}
                            onClick={() => void handleVote(req, 'approve')}
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            Approve
                          </PrimaryButton>
                          <SecondaryButton
                            disabled={busy}
                            onClick={() => void handleVote(req, 'reject')}
                          >
                            <XCircle className="w-4 h-4 text-red-700" />
                            Reject
                          </SecondaryButton>
                        </div>
                      </div>
                    )}

                    {req.currentUserVote && req.status === 'pending' && (
                      <p className="text-xs text-ink-secondary">
                        You voted <span className="font-semibold capitalize">{req.currentUserVote}</span> on this request.
                      </p>
                    )}

                    {/* Execute / Cancel actions */}
                    {(req.canCurrentUserExecute || req.canCurrentUserCancel) && (
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        {req.canCurrentUserExecute && (
                          <PrimaryButton
                            disabled={busy}
                            onClick={() => void handleExecute(req.id)}
                          >
                            {req.destinationIsSandbox
                              ? 'Execute sandbox payout'
                              : 'Execute approved payout'}
                          </PrimaryButton>
                        )}
                        {req.status === 'approved' && !req.canCurrentUserExecute && data.balance.openDiscrepancyCount > 0 && (
                          <span className="inline-flex items-center gap-1.5 text-xs text-amber-800">
                            <ShieldAlert className="w-4 h-4" />
                            Blocked until reconciliation discrepancy is resolved
                          </span>
                        )}
                        {req.canCurrentUserCancel && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleCancel(req.id)}
                            className="text-xs font-medium text-red-700 hover:underline min-h-[44px] px-2"
                          >
                            Cancel request
                          </button>
                        )}
                      </div>
                    )}

                    {/* Approval log */}
                    {req.approvals.length > 0 && (
                      <div className="pt-3 border-t border-line-subtle space-y-1.5">
                        {req.approvals.map((a) => (
                          <div key={a.id} className="text-xs text-ink-secondary flex flex-wrap justify-between gap-2">
                            <span>
                              <span className="font-medium text-ink">{a.approverName}</span>{' '}
                              <span className={a.decision === 'approve' ? 'text-forest-900' : 'text-red-700'}>
                                {a.decision === 'approve' ? 'approved' : 'rejected'}
                              </span>
                              {a.comment ? ` — "${a.comment}"` : ''}
                            </span>
                            <span className="font-mono text-ink-muted tabular-nums">
                              {new Date(a.decidedAt).toLocaleString('en-KE', {
                                dateStyle: 'short',
                                timeStyle: 'short',
                              })}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
