import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Shield } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatKes } from '../shared/format.ts';
import type { AdminOverviewExpandedDto, AdminUserRowDto } from '../shared/withdrawals.ts';
import {
  Card,
  DangerButton,
  Modal,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
  SkeletonRow,
} from './ui/Primitives.tsx';

interface AdminViewProps {
  currentUserId: string;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

type AdminTab = 'overview' | 'users' | 'groups' | 'transactions' | 'discrepancies' | 'audit';
type AuditScopeFilter = '' | 'group' | 'platform' | 'security';

export function AdminView({ currentUserId, onNotify }: AdminViewProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<AdminOverviewExpandedDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [userSearch, setUserSearch] = useState('');
  const [auditScope, setAuditScope] = useState<AuditScopeFilter>('');

  // Suspend/reactivate modal state
  const [targetUser, setTargetUser] = useState<AdminUserRowDto | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [updatingUser, setUpdatingUser] = useState(false);

  const load = useCallback(async (scopeOverride?: AuditScopeFilter) => {
    setLoading(true);
    setError(null);
    try {
      const scope = scopeOverride !== undefined ? scopeOverride : auditScope;
      const query = scope ? `?scope=${encodeURIComponent(scope)}` : '';
      const res = await authFetch(`/api/admin/overview${query}`);
      const json = (await res.json()) as { overview?: AdminOverviewExpandedDto; error?: string };
      if (!res.ok || !json.overview) {
        throw new Error(json.error ?? 'Could not load platform overview.');
      }
      setData(json.overview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin view.');
    } finally {
      setLoading(false);
    }
  }, [auditScope]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleConfirmStatusChange = async (e: FormEvent) => {
    e.preventDefault();
    if (!targetUser) return;
    const nextStatus = targetUser.accountStatus === 'suspended' ? 'active' : 'suspended';
    setUpdatingUser(true);
    try {
      const res = await authFetch(`/api/admin/users/${targetUser.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: nextStatus,
          reason: statusReason.trim(),
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Could not update account status.');
      onNotify(
        nextStatus === 'suspended'
          ? `Suspended ${targetUser.email}.`
          : `Reactivated ${targetUser.email}.`,
      );
      setTargetUser(null);
      setStatusReason('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Update failed.', 'error');
    } finally {
      setUpdatingUser(false);
    }
  };

  const filteredUsers = (data?.users ?? []).filter((u) => {
    if (!userSearch.trim()) return true;
    const q = userSearch.toLowerCase();
    return u.fullName.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
  });

  const m = data?.metrics;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Platform Administration"
        description="Operational oversight across registered accounts, groups, payment records, reconciliation discrepancies, and security audit logs. Platform administrators cannot initiate, approve, or withdraw group funds."
        action={
          <SecondaryButton onClick={() => void load()} disabled={loading}>
            Refresh
          </SecondaryButton>
        }
      />

      {error && (
        <Card className="p-4 border-red-200 bg-red-50/40 text-sm text-red-800">{error}</Card>
      )}

      {/* Tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg overflow-x-auto max-w-full">
        {(
          [
            { id: 'overview', label: 'Overview' },
            { id: 'users', label: `Users (${m?.totalUsers ?? 0})` },
            { id: 'groups', label: `Groups (${m?.totalGroups ?? 0})` },
            { id: 'transactions', label: `Transactions (${m?.totalTransactions ?? 0})` },
            { id: 'discrepancies', label: `Discrepancies (${m?.openDiscrepancies ?? 0})` },
            { id: 'audit', label: 'Audit log' },
          ] as Array<{ id: AdminTab; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`min-h-[36px] px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              tab === item.id ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* OVERVIEW */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 border border-line rounded-xl bg-surface divide-y lg:divide-y-0 lg:divide-x divide-line">
            <div className="p-5">
              <p className="text-xs font-medium text-ink-muted">Registered users</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-ink tabular-nums">
                {loading ? '—' : String(m?.totalUsers ?? 0)}
              </p>
              <p className="mt-1 text-xs text-ink-secondary">
                {m?.suspendedUsers ?? 0} suspended
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-ink-muted">Savings groups</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-ink tabular-nums">
                {loading ? '—' : String(m?.totalGroups ?? 0)}
              </p>
              <p className="mt-1 text-xs text-ink-secondary">
                {m?.activeGroups ?? 0} active
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-ink-muted">Completed volume (Live)</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-ink tabular-nums">
                {loading ? '—' : formatKes(m?.totalLiveVolumeCents ?? 0)}
              </p>
              <p className="mt-1 text-xs text-ink-muted font-mono tabular-nums">
                Sandbox: {formatKes(m?.totalSandboxVolumeCents ?? 0)}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-ink-muted">Open discrepancies</p>
              <p className="mt-2 font-mono text-2xl font-semibold text-ink tabular-nums">
                {loading ? '—' : String(m?.openDiscrepancies ?? 0)}
              </p>
              <p className="mt-1 text-xs text-ink-secondary">
                {m?.pendingWithdrawals ?? 0} open withdrawals
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <Card className="lg:col-span-7 overflow-hidden">
              <div className="px-6 py-4 border-b border-line flex items-center justify-between">
                <h2 className="text-base font-semibold text-ink">Payment health summary</h2>
                <Shield className="w-4 h-4 text-ink-muted" />
              </div>
              <div className="grid grid-cols-3 divide-x divide-line text-center">
                <div className="p-5">
                  <p className="text-xs text-ink-muted">Total records</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                    {m?.totalTransactions ?? 0}
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-xs text-ink-muted">Completed</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-forest-900 tabular-nums">
                    {m?.completedTransactions ?? 0}
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-xs text-ink-muted">Failed / Cancelled</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-ink tabular-nums">
                    {m?.failedTransactions ?? 0}
                  </p>
                </div>
              </div>
            </Card>

            <Card className="lg:col-span-5 overflow-hidden">
              <div className="px-6 py-4 border-b border-line">
                <h2 className="text-base font-semibold text-ink">Recent audit events</h2>
              </div>
              {loading ? (
                <SkeletonRow />
              ) : (
                <div className="divide-y divide-line-subtle">
                  {(data?.auditLogs ?? []).slice(0, 6).map((log) => (
                    <div key={log.id} className="px-5 py-3">
                      <p className="text-sm text-ink">{log.summary}</p>
                      <p className="mt-0.5 text-xs text-ink-muted font-mono tabular-nums">
                        {log.eventType} · {log.scope} ·{' '}
                        {new Date(log.createdAt).toLocaleString('en-KE', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* USERS */}
      {tab === 'users' && (
        <Card className="overflow-hidden">
          <div className="px-6 py-4 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-ink">Registered accounts</h2>
            <input
              type="search"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Search by name or email..."
              className="h-10 px-3 rounded-lg border border-line bg-surface text-xs text-ink w-full sm:w-64"
            />
          </div>
          {loading ? (
            <SkeletonRow />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b border-line text-xs text-ink-muted bg-canvas">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Member</th>
                    <th className="py-2.5 px-5 font-medium">Role</th>
                    <th className="py-2.5 px-5 font-medium">Groups</th>
                    <th className="py-2.5 px-5 font-medium">Status</th>
                    <th className="py-2.5 px-5 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-subtle">
                  {filteredUsers.map((user) => {
                    const isSelf = user.id === currentUserId;
                    const protectedAdmin = user.platformRole === 'platform_admin';
                    return (
                      <tr key={user.id} className="hover:bg-canvas/70">
                        <td className="py-3 px-5">
                          <p className="font-medium text-ink">
                            {user.fullName} {isSelf ? '(You)' : ''}
                          </p>
                          <p className="text-xs text-ink-muted">{user.email}</p>
                        </td>
                        <td className="py-3 px-5 text-xs text-ink-secondary">{user.platformRole}</td>
                        <td className="py-3 px-5 text-xs font-mono tabular-nums text-ink-secondary">
                          {user.groupCount}
                        </td>
                        <td className="py-3 px-5 text-xs capitalize text-ink-secondary">
                          {user.accountStatus.replace('_', ' ')}
                        </td>
                        <td className="py-3 px-5 text-right whitespace-nowrap">
                          {!isSelf && !protectedAdmin ? (
                            <button
                              type="button"
                              onClick={() => {
                                setTargetUser(user);
                                setStatusReason('');
                              }}
                              className={`text-xs font-medium hover:underline min-h-[36px] px-2 ${
                                user.accountStatus === 'suspended'
                                  ? 'text-forest-900'
                                  : 'text-red-700'
                              }`}
                            >
                              {user.accountStatus === 'suspended' ? 'Reactivate' : 'Suspend'}
                            </button>
                          ) : (
                            <span className="text-xs text-ink-muted">Protected</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* GROUPS */}
      {tab === 'groups' && (
        <Card className="overflow-hidden">
          <div className="px-6 py-4 border-b border-line">
            <h2 className="text-base font-semibold text-ink">Savings groups (read-only)</h2>
          </div>
          {loading ? (
            <SkeletonRow />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b border-line text-xs text-ink-muted bg-canvas">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Group</th>
                    <th className="py-2.5 px-5 font-medium">Status</th>
                    <th className="py-2.5 px-5 font-medium">Members</th>
                    <th className="py-2.5 px-5 font-medium">Verified accts</th>
                    <th className="py-2.5 px-5 font-medium text-right">Net ledger</th>
                    <th className="py-2.5 px-5 font-medium text-right">Discrepancies</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-subtle">
                  {(data?.groups ?? []).map((g) => (
                    <tr key={g.id} className="hover:bg-canvas/70">
                      <td className="py-3 px-5 font-medium text-ink">{g.name}</td>
                      <td className="py-3 px-5 text-xs capitalize text-ink-secondary">{g.status}</td>
                      <td className="py-3 px-5 text-xs font-mono tabular-nums text-ink-secondary">
                        {g.activeMemberCount} / {g.memberLimit}
                      </td>
                      <td className="py-3 px-5 text-xs font-mono tabular-nums text-ink-secondary">
                        {g.verifiedAccountCount}
                      </td>
                      <td className="py-3 px-5 text-xs font-mono tabular-nums text-right text-ink">
                        {formatKes(g.ledgerNetCents)}
                      </td>
                      <td className="py-3 px-5 text-xs font-mono tabular-nums text-right text-ink-secondary">
                        {g.openDiscrepancyCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* TRANSACTIONS */}
      {tab === 'transactions' && (
        <Card className="overflow-hidden">
          <div className="px-6 py-4 border-b border-line">
            <h2 className="text-base font-semibold text-ink">Recent payment transactions</h2>
          </div>
          {loading ? (
            <SkeletonRow />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b border-line text-xs text-ink-muted bg-canvas">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Reference</th>
                    <th className="py-2.5 px-5 font-medium">Group / Member</th>
                    <th className="py-2.5 px-5 font-medium">Mode</th>
                    <th className="py-2.5 px-5 font-medium">Status</th>
                    <th className="py-2.5 px-5 font-medium text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-subtle">
                  {(data?.transactions ?? []).map((tx) => (
                    <tr key={tx.id} className="hover:bg-canvas/70">
                      <td className="py-3 px-5">
                        <p className="font-mono text-xs text-ink">{tx.internalReference}</p>
                        {tx.mpesaReceiptNumber && (
                          <p className="font-mono text-xs text-ink-muted">{tx.mpesaReceiptNumber}</p>
                        )}
                      </td>
                      <td className="py-3 px-5">
                        <p className="text-xs font-medium text-ink">{tx.groupName}</p>
                        <p className="text-xs text-ink-muted">{tx.userName}</p>
                      </td>
                      <td className="py-3 px-5 text-xs text-ink-secondary">
                        {tx.environment === 'sandbox' ? 'Sandbox test' : 'Live'}
                      </td>
                      <td className="py-3 px-5 text-xs capitalize text-ink-secondary">
                        {tx.status.replace('_', ' ')}
                      </td>
                      <td className="py-3 px-5 text-xs font-mono tabular-nums text-right text-ink">
                        {formatKes(tx.amountCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* DISCREPANCIES */}
      {tab === 'discrepancies' && (
        <Card className="overflow-hidden">
          <div className="px-6 py-4 border-b border-line">
            <h2 className="text-base font-semibold text-ink">Reconciliation records &amp; discrepancies</h2>
          </div>
          {loading ? (
            <SkeletonRow />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b border-line text-xs text-ink-muted bg-canvas">
                  <tr>
                    <th className="py-2.5 px-5 font-medium">Group / Account</th>
                    <th className="py-2.5 px-5 font-medium">Period end</th>
                    <th className="py-2.5 px-5 font-medium">Status</th>
                    <th className="py-2.5 px-5 font-medium text-right">Ledger</th>
                    <th className="py-2.5 px-5 font-medium text-right">External</th>
                    <th className="py-2.5 px-5 font-medium text-right">Variance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-subtle">
                  {(data?.discrepancies ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 px-5 text-center text-sm text-ink-secondary">
                        No reconciliation records submitted yet.
                      </td>
                    </tr>
                  ) : (
                    (data?.discrepancies ?? []).map((d) => (
                      <tr key={d.id} className="hover:bg-canvas/70">
                        <td className="py-3 px-5">
                          <p className="text-xs font-medium text-ink">{d.groupName}</p>
                          <p className="text-xs text-ink-muted">{d.accountLabel}</p>
                        </td>
                        <td className="py-3 px-5 font-mono text-xs tabular-nums text-ink-secondary">
                          {d.periodEnd}
                        </td>
                        <td className="py-3 px-5 text-xs capitalize text-ink-secondary">{d.status}</td>
                        <td className="py-3 px-5 font-mono text-xs tabular-nums text-right text-ink">
                          {formatKes(d.ledgerBalanceCents)}
                        </td>
                        <td className="py-3 px-5 font-mono text-xs tabular-nums text-right text-ink">
                          {formatKes(d.externalBalanceCents)}
                        </td>
                        <td
                          className={`py-3 px-5 font-mono text-xs tabular-nums text-right font-semibold ${
                            d.discrepancyCents === 0 ? 'text-forest-900' : 'text-red-700'
                          }`}
                        >
                          {formatKes(d.discrepancyCents)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* AUDIT LOG */}
      {tab === 'audit' && (
        <Card className="overflow-hidden">
          <div className="px-6 py-4 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-ink">System audit log</h2>
            <select
              value={auditScope}
              aria-label="Filter audit scope"
              onChange={(e) => {
                const next = e.target.value as AuditScopeFilter;
                setAuditScope(next);
                void load(next);
              }}
              className="h-10 px-3 rounded-lg border border-line bg-surface text-xs text-ink"
            >
              <option value="">All scopes</option>
              <option value="group">Group</option>
              <option value="platform">Platform</option>
              <option value="security">Security</option>
            </select>
          </div>
          {loading ? (
            <SkeletonRow />
          ) : (
            <div className="divide-y divide-line-subtle">
              {(data?.auditLogs ?? []).map((log) => (
                <div key={log.id} className="px-6 py-3.5">
                  <p className="text-sm text-ink">{log.summary}</p>
                  <p className="mt-1 text-xs text-ink-muted font-mono tabular-nums">
                    {log.eventType} · {log.scope}
                    {log.groupName ? ` · ${log.groupName}` : ''}
                    {log.actorName ? ` · ${log.actorName}` : ''}
                    {' · '}
                    {new Date(log.createdAt).toLocaleString('en-KE', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Suspend / Reactivate Confirmation Modal */}
      <Modal
        open={Boolean(targetUser)}
        title={
          targetUser?.accountStatus === 'suspended' ? 'Reactivate account' : 'Suspend account'
        }
        onClose={() => {
          setTargetUser(null);
          setStatusReason('');
        }}
      >
        {targetUser && (
          <form onSubmit={(e) => void handleConfirmStatusChange(e)} className="space-y-4">
            <p className="text-sm text-ink-secondary">
              {targetUser.accountStatus === 'suspended'
                ? `Restore sign-in and group access for ${targetUser.fullName} (${targetUser.email}).`
                : `Block sign-in and API access for ${targetUser.fullName} (${targetUser.email}). This action is recorded in the security audit log and does not alter any group funds.`}
            </p>
            <div>
              <label htmlFor="admin-reason" className="block text-xs font-medium text-ink mb-1">
                Audit reason (required)
              </label>
              <textarea
                id="admin-reason"
                rows={3}
                required
                minLength={5}
                maxLength={300}
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                placeholder="Document why this account status is being updated..."
                className="w-full p-3 rounded-lg border border-line bg-surface text-sm text-ink"
              />
            </div>
            <div className="flex items-center justify-end gap-3">
              <SecondaryButton
                onClick={() => {
                  setTargetUser(null);
                  setStatusReason('');
                }}
              >
                Cancel
              </SecondaryButton>
              {targetUser.accountStatus === 'suspended' ? (
                <PrimaryButton type="submit" disabled={updatingUser || statusReason.trim().length < 5}>
                  {updatingUser ? 'Updating...' : 'Reactivate account'}
                </PrimaryButton>
              ) : (
                <DangerButton type="submit" disabled={updatingUser || statusReason.trim().length < 5}>
                  {updatingUser ? 'Suspending...' : 'Suspend account'}
                </DangerButton>
              )}
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
