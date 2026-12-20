import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Link2,
  Megaphone,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatKes } from '../shared/format.ts';
import type {
  ContributionFrequency,
  FinancialProvider,
  GroupDetailDto,
  GroupRole,
  GroupStatus,
  MemberStatus,
} from '../shared/groups.ts';
import {
  Card,
  EmptyState,
  PrimaryButton,
  SecondaryButton,
  SkeletonRow,
} from './ui/Primitives.tsx';
import {
  GroupLedgerTab,
  GroupReconcileTab,
  GroupScheduleTab,
} from './GroupLedgerTabs.tsx';
import { GroupChatPanel } from './GroupChatPanel.tsx';
import { GroupWithdrawalsTab } from './GroupWithdrawalsTab.tsx';

interface GroupDetailViewProps {
  groupId: string;
  currentUserId: string;
  onBack: () => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
  onChanged: () => void;
}

type DetailTab = 'overview' | 'schedule' | 'ledger' | 'reconcile' | 'withdrawals' | 'chat' | 'members' | 'invitations' | 'settings';

const PROVIDER_LABELS: Record<FinancialProvider, string> = {
  daraja_paybill: 'M-Pesa Paybill',
  daraja_till: 'M-Pesa Till',
  bank: 'Bank Account',
  licensed_psp: 'Licensed PSP',
};

export function GroupDetailView({
  groupId,
  currentUserId,
  onBack,
  onNotify,
  onChanged,
}: GroupDetailViewProps) {
  const [tab, setTab] = useState<DetailTab>('overview');
  const [detail, setDetail] = useState<GroupDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Invitation form state
  const [invContact, setInvContact] = useState('');
  const [invHours, setInvHours] = useState(24 * 7);
  const [invMaxUses, setInvMaxUses] = useState<string>('10');
  const [creatingInv, setCreatingInv] = useState(false);
  const [generatedLink, setGeneratedLink] = useState<string | null>(null);

  // Group settings state
  const [editName, setEditName] = useState('');
  const [editGoal, setEditGoal] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editTargetKes, setEditTargetKes] = useState(0);
  const [editTargetDate, setEditTargetDate] = useState('');
  const [editLimit, setEditLimit] = useState(10);
  const [editStatus, setEditStatus] = useState<GroupStatus>('draft');
  const [savingGroup, setSavingGroup] = useState(false);

  // Plan state
  const [planAmountKes, setPlanAmountKes] = useState(5000);
  const [planFreq, setPlanFreq] = useState<ContributionFrequency>('monthly');
  const [planStart, setPlanStart] = useState('');
  const [planEnd, setPlanEnd] = useState('');
  const [savingPlan, setSavingPlan] = useState(false);

  // Account linkage state
  const [accProvider, setAccProvider] = useState<FinancialProvider>('daraja_paybill');
  const [accLabel, setAccLabel] = useState('');
  const [accCode, setAccCode] = useState('');
  const [accRef, setAccRef] = useState('');
  const [savingAcc, setSavingAcc] = useState(false);

  // Announcement state
  const [announcementBody, setAnnouncementBody] = useState('');
  const [postingAnnouncement, setPostingAnnouncement] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/groups/${groupId}`);
      const data = (await res.json()) as { detail?: GroupDetailDto; error?: string };
      if (!res.ok || !data.detail) {
        throw new Error(data.error ?? 'Could not load group details.');
      }
      setDetail(data.detail);
      setEditName(data.detail.group.name);
      setEditGoal(data.detail.group.savingsGoal);
      setEditDesc(data.detail.group.description);
      setEditTargetKes(data.detail.group.targetAmountCents / 100);
      setEditTargetDate(data.detail.group.targetDate);
      setEditLimit(data.detail.group.memberLimit);
      setEditStatus(data.detail.group.status);
      if (data.detail.activePlan) {
        setPlanAmountKes(data.detail.activePlan.amountPerMemberCents / 100);
        setPlanFreq(data.detail.activePlan.frequency);
        setPlanStart(data.detail.activePlan.startDate);
        setPlanEnd(data.detail.activePlan.endDate);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load group.');
    } finally {
      setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const copyText = async (value: string, key: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      onNotify('Copied to clipboard.');
      window.setTimeout(() => setCopiedKey((c) => (c === key ? null : c)), 2000);
    } catch {
      onNotify('Could not copy automatically. Select and copy manually.', 'error');
    }
  };

  const handleMemberUpdate = async (
    memberId: string,
    payload: { role?: GroupRole; status?: MemberStatus },
  ) => {
    try {
      const res = await authFetch(`/api/groups/${groupId}/members/${memberId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not update member.');
      onNotify('Member updated.');
      await loadDetail();
      onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update member.', 'error');
    }
  };

  const handleCreateInvitation = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingInv(true);
    setGeneratedLink(null);
    try {
      const parsedMax = invMaxUses.trim() === '' ? null : Number(invMaxUses);
      const res = await authFetch(`/api/groups/${groupId}/invitations`, {
        method: 'POST',
        body: JSON.stringify({
          inviteeContact: invContact.trim() || undefined,
          expiresInHours: invHours,
          maxUses: parsedMax && Number.isFinite(parsedMax) ? Math.floor(parsedMax) : null,
        }),
      });
      const data = (await res.json()) as { rawToken?: string; error?: string };
      if (!res.ok || !data.rawToken) {
        throw new Error(data.error ?? 'Could not create invitation link.');
      }
      const url = `${window.location.origin}/?invite=${encodeURIComponent(data.rawToken)}`;
      setGeneratedLink(url);
      setInvContact('');
      onNotify('Invitation link created.');
      await loadDetail();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create invitation.', 'error');
    } finally {
      setCreatingInv(false);
    }
  };

  const handleRevokeInvitation = async (invitationId: string) => {
    try {
      const res = await authFetch(`/api/groups/${groupId}/invitations/${invitationId}/revoke`, {
        method: 'POST',
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not revoke invitation.');
      onNotify('Invitation link revoked.');
      await loadDetail();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not revoke invitation.', 'error');
    }
  };

  const handleSaveGroup = async (e: FormEvent) => {
    e.preventDefault();
    setSavingGroup(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editName.trim(),
          savingsGoal: editGoal.trim(),
          description: editDesc.trim(),
          targetAmountKes: editTargetKes,
          targetDate: editTargetDate,
          memberLimit: editLimit,
          status: editStatus,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not save group settings.');
      onNotify('Group settings saved.');
      await loadDetail();
      onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save group.', 'error');
    } finally {
      setSavingGroup(false);
    }
  };

  const handleSavePlan = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPlan(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/plan`, {
        method: 'POST',
        body: JSON.stringify({
          amountPerMemberKes: planAmountKes,
          frequency: planFreq,
          startDate: planStart,
          endDate: planEnd,
          isActive: true,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not save contribution plan.');
      onNotify('Contribution plan updated.');
      await loadDetail();
      onChanged();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save plan.', 'error');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleAddAccount = async (e: FormEvent) => {
    e.preventDefault();
    setSavingAcc(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/accounts`, {
        method: 'POST',
        body: JSON.stringify({
          provider: accProvider,
          accountLabel: accLabel.trim(),
          shortcodeOrBankCode: accCode.trim(),
          accountReference: accRef.trim(),
          isPrimary: true,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not link destination account.');
      setAccLabel('');
      setAccCode('');
      setAccRef('');
      onNotify('Destination account linked (awaiting verification).');
      await loadDetail();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not link account.', 'error');
    } finally {
      setSavingAcc(false);
    }
  };

  const handleRequestVerify = async (accountId: string) => {
    try {
      const res = await authFetch(`/api/groups/${groupId}/accounts/${accountId}/verify-request`, {
        method: 'POST',
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not request verification.');
      onNotify('Account ownership verification requested.');
      await loadDetail();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Verification request failed.', 'error');
    }
  };

  const handlePostAnnouncement = async (e: FormEvent) => {
    e.preventDefault();
    if (announcementBody.trim().length < 3) return;
    setPostingAnnouncement(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/announcements`, {
        method: 'POST',
        body: JSON.stringify({ body: announcementBody.trim() }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not post announcement.');
      setAnnouncementBody('');
      onNotify('Announcement published to all members.');
      await loadDetail();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not publish announcement.', 'error');
    } finally {
      setPostingAnnouncement(false);
    }
  };

  if (loading && !detail) {
    return (
      <Card className="overflow-hidden">
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </Card>
    );
  }

  if (error || !detail) {
    return (
      <div className="space-y-4">
        <SecondaryButton onClick={onBack}>
          <ArrowLeft className="w-4 h-4" />
          Back to groups
        </SecondaryButton>
        <Card className="p-6 text-sm text-red-700">
          {error ?? 'Group could not be loaded.'}
        </Card>
      </div>
    );
  }

  const isAdmin = detail.currentUserRole === 'admin';
  const canInviteOrAnnounce = isAdmin || detail.currentUserRole === 'treasurer';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="pb-6 border-b border-line space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-secondary hover:text-ink transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to My Groups
        </button>

        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-ink">
              {detail.group.name}
            </h1>
            <p className="mt-1.5 text-sm text-ink-secondary max-w-2xl">
              {detail.group.savingsGoal}
            </p>
            <p className="mt-2 text-xs text-ink-muted">
              Status: <span className="capitalize font-medium text-ink">{detail.group.status}</span>
              {' · '}
              Your role: <span className="capitalize font-medium text-ink">{detail.currentUserRole}</span>
              {' · '}
              Target date:{' '}
              <span className="font-mono tabular-nums">{detail.group.targetDate}</span>
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => void copyText(detail.group.joinCode, 'join-code')}
              className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg border border-line bg-surface hover:bg-canvas text-xs font-mono font-semibold text-ink transition-colors"
            >
              <span>Code: {detail.group.joinCode}</span>
              {copiedKey === 'join-code' ? (
                <Check className="w-3.5 h-3.5 text-emerald-700" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-ink-muted" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg overflow-x-auto max-w-full">
        {(
          [
            { id: 'overview', label: 'Overview' },
            { id: 'schedule', label: 'Schedule' },
            { id: 'ledger', label: 'Ledger' },
            { id: 'reconcile', label: 'Reconcile' },
            { id: 'withdrawals', label: 'Withdrawals' },
            { id: 'chat', label: 'Chat' },
            { id: 'members', label: `Members (${detail.metrics.activeMemberCount})` },
            ...(canInviteOrAnnounce ? [{ id: 'invitations' as const, label: 'Invitations' }] : []),
            ...(isAdmin ? [{ id: 'settings' as const, label: 'Manage' }] : []),
          ] as Array<{ id: DetailTab; label: string }>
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

      {/* OVERVIEW TAB */}
      {tab === 'overview' && (
        <div className="space-y-6">
          {/* Progress Bar Card */}
          <Card className="p-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-ink-muted">Verified group savings</p>
                <p className="mt-1 font-mono text-3xl font-semibold text-ink tabular-nums">
                  {formatKes(detail.metrics.totalSavedCents)}
                </p>
              </div>
              <div className="sm:text-right text-sm text-ink-secondary">
                <span className="font-mono font-semibold text-ink tabular-nums">
                  {detail.metrics.progressPercent}%
                </span>{' '}
                of {formatKes(detail.group.targetAmountCents)} target
              </div>
            </div>

            <div className="mt-4 h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full bg-forest-900 rounded-full transition-all duration-300"
                style={{ width: `${Math.max(0, Math.min(100, detail.metrics.progressPercent))}%` }}
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted font-mono tabular-nums">
              <span>Remaining: {formatKes(detail.metrics.remainingTargetCents)}</span>
              <span>Milestones: 25% · 50% · 75% · 100%</span>
            </div>
          </Card>

          {/* 4-Column Metric Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-line rounded-xl bg-surface divide-y sm:divide-y-0 sm:divide-x divide-line">
            <div className="p-5">
              <p className="text-xs font-medium text-ink-muted">Members</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold text-ink tabular-nums">
                {detail.metrics.activeMemberCount} / {detail.group.memberLimit}
              </p>
              <p className="mt-1 text-xs text-ink-secondary">Active / capacity</p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-ink-muted">
                Expected {detail.activePlan?.frequency ?? 'cycle'} total
              </p>
              <p className="mt-1.5 font-mono text-2xl font-semibold text-ink tabular-nums">
                {formatKes(detail.metrics.expectedPerCycleCurrentCents)}
              </p>
              <p className="mt-1 text-xs text-ink-secondary">
                {detail.activePlan
                  ? `${formatKes(detail.activePlan.amountPerMemberCents)} per member`
                  : 'No active plan'}
              </p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-ink-muted">Pending obligations</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold text-ink tabular-nums">
                {formatKes(detail.metrics.pendingContributionsCents)}
              </p>
              <p className="mt-1 text-xs text-ink-secondary">Open cycles</p>
            </div>
            <div className="p-5">
              <p className="text-xs font-medium text-ink-muted">Overdue obligations</p>
              <p className="mt-1.5 font-mono text-2xl font-semibold text-ink tabular-nums">
                {formatKes(detail.metrics.overdueContributionsCents)}
              </p>
              <p className="mt-1 text-xs text-ink-secondary">Requires follow-up</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Announcements */}
            <Card className="lg:col-span-7 overflow-hidden">
              <div className="px-6 py-4 border-b border-line flex items-center justify-between">
                <h2 className="text-base font-semibold text-ink">Group announcements</h2>
                <Megaphone className="w-4 h-4 text-ink-muted" />
              </div>

              {canInviteOrAnnounce && (
                <form
                  onSubmit={(e) => void handlePostAnnouncement(e)}
                  className="p-5 border-b border-line bg-canvas/50 space-y-3"
                >
                  <textarea
                    rows={2}
                    value={announcementBody}
                    onChange={(e) => setAnnouncementBody(e.target.value)}
                    placeholder="Post an update or reminder for all active group members..."
                    className="w-full p-3 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900"
                  />
                  <div className="flex justify-end">
                    <PrimaryButton type="submit" disabled={postingAnnouncement || announcementBody.trim().length < 3}>
                      {postingAnnouncement ? 'Publishing...' : 'Publish announcement'}
                    </PrimaryButton>
                  </div>
                </form>
              )}

              {detail.announcements.length > 0 ? (
                <div className="divide-y divide-line-subtle">
                  {detail.announcements.map((a) => (
                    <div key={a.id} className="px-6 py-4">
                      <p className="text-sm text-ink leading-relaxed">{a.body}</p>
                      <p className="mt-1.5 text-xs text-ink-muted font-mono tabular-nums">
                        {a.senderName} ·{' '}
                        {new Date(a.createdAt).toLocaleString('en-KE', {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="px-6 py-10 text-center text-sm text-ink-secondary">
                  No announcements published yet.
                </div>
              )}
            </Card>

            {/* Right Column: Destination Account & Recent Activity */}
            <div className="lg:col-span-5 space-y-6">
              <Card className="p-6">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <h2 className="text-base font-semibold text-ink">Destination account</h2>
                  <ShieldCheck className="w-4 h-4 text-forest-900" />
                </div>
                {detail.accounts.length > 0 ? (
                  <div className="space-y-3">
                    {detail.accounts.map((acc) => (
                      <div key={acc.id} className="text-sm space-y-1">
                        <p className="font-semibold text-ink">{acc.accountLabel}</p>
                        <p className="text-xs text-ink-secondary font-mono">
                          {PROVIDER_LABELS[acc.provider]} · {acc.shortcodeOrBankCode} · Ref {acc.accountReference}
                        </p>
                        <p className="text-xs text-ink-muted">
                          Verification: <span className="capitalize font-medium text-ink">{acc.verificationStatus}</span>
                          {acc.isSandbox ? ' · Sandbox mode' : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-ink-secondary">
                    No destination account linked yet. Administrators can link a Paybill, Till,
                    bank, or licensed PSP account in the Manage tab.
                  </p>
                )}
              </Card>

              <Card className="overflow-hidden">
                <div className="px-6 py-4 border-b border-line">
                  <h2 className="text-base font-semibold text-ink">Recent group activity</h2>
                </div>
                <div className="divide-y divide-line-subtle">
                  {detail.activity.slice(0, 6).map((item) => (
                    <div key={item.id} className="px-6 py-3.5">
                      <p className="text-sm text-ink">{item.summary}</p>
                      <p className="mt-1 text-xs text-ink-muted font-mono tabular-nums">
                        {new Date(item.createdAt).toLocaleString('en-KE', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </p>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* SCHEDULE TAB */}
      {tab === 'schedule' && (
        <GroupScheduleTab
          groupId={groupId}
          canManage={canInviteOrAnnounce}
          onNotify={onNotify}
          onChanged={() => {
            void loadDetail();
            onChanged();
          }}
        />
      )}

      {/* LEDGER TAB */}
      {tab === 'ledger' && (
        <GroupLedgerTab
          groupId={groupId}
          canManage={canInviteOrAnnounce}
          onNotify={onNotify}
          onChanged={() => {
            void loadDetail();
            onChanged();
          }}
        />
      )}

      {/* RECONCILE TAB */}
      {tab === 'reconcile' && (
        <GroupReconcileTab
          groupId={groupId}
          accounts={detail.accounts}
          canManage={canInviteOrAnnounce}
          onNotify={onNotify}
        />
      )}

      {/* WITHDRAWALS TAB */}
      {tab === 'withdrawals' && (
        <GroupWithdrawalsTab
          groupId={groupId}
          accounts={detail.accounts}
          isAdmin={isAdmin}
          onNotify={onNotify}
          onChanged={() => {
            void loadDetail();
            onChanged();
          }}
        />
      )}

      {/* CHAT TAB */}
      {tab === 'chat' && (
        <GroupChatPanel
          groupId={groupId}
          currentUserId={currentUserId}
          canAnnounce={canInviteOrAnnounce}
          isAdmin={isAdmin}
          onNotify={onNotify}
        />
      )}

      {/* MEMBERS TAB */}
      {tab === 'members' && (
        <Card className="overflow-hidden">
          <div className="px-6 py-4 border-b border-line flex items-center justify-between">
            <h2 className="text-base font-semibold text-ink">Group members</h2>
            <Users className="w-4 h-4 text-ink-muted" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-canvas border-b border-line text-xs text-ink-muted">
                <tr>
                  <th className="py-2.5 px-5 font-medium">Member</th>
                  <th className="py-2.5 px-5 font-medium">Role</th>
                  <th className="py-2.5 px-5 font-medium">Status</th>
                  <th className="py-2.5 px-5 font-medium">Joined</th>
                  {isAdmin && <th className="py-2.5 px-5 font-medium text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-line-subtle">
                {detail.members.map((member) => {
                  const isSelf = member.userId === currentUserId;
                  return (
                    <tr key={member.id} className="hover:bg-canvas/60">
                      <td className="py-3 px-5">
                        <p className="font-medium text-ink">
                          {member.fullName} {isSelf ? '(You)' : ''}
                        </p>
                        <p className="text-xs text-ink-muted">{member.email}</p>
                      </td>
                      <td className="py-3 px-5">
                        {isAdmin ? (
                          <select
                            value={member.role}
                            aria-label={`Role for ${member.fullName}`}
                            onChange={(e) =>
                              void handleMemberUpdate(member.id, {
                                role: e.target.value as GroupRole,
                              })
                            }
                            className="h-9 px-2.5 rounded-md border border-line bg-surface text-xs text-ink"
                          >
                            <option value="admin">Admin</option>
                            <option value="treasurer">Treasurer</option>
                            <option value="member">Member</option>
                          </select>
                        ) : (
                          <span className="capitalize text-xs text-ink-secondary">{member.role}</span>
                        )}
                      </td>
                      <td className="py-3 px-5 capitalize text-xs text-ink-secondary">
                        {member.status}
                      </td>
                      <td className="py-3 px-5 text-xs text-ink-muted font-mono tabular-nums">
                        {new Date(member.joinedAt).toLocaleDateString('en-KE')}
                      </td>
                      {isAdmin && (
                        <td className="py-3 px-5 text-right whitespace-nowrap space-x-3">
                          <button
                            type="button"
                            onClick={() =>
                              void handleMemberUpdate(member.id, {
                                status: member.status === 'suspended' ? 'active' : 'suspended',
                              })
                            }
                            className="text-xs font-medium text-amber-700 hover:underline"
                          >
                            {member.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleMemberUpdate(member.id, { status: 'left' })
                            }
                            className="text-xs font-medium text-red-700 hover:underline"
                          >
                            Remove
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* INVITATIONS TAB */}
      {tab === 'invitations' && canInviteOrAnnounce && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <Card className="lg:col-span-5 p-6">
            <h2 className="text-base font-semibold text-ink">Create invitation link</h2>
            <p className="mt-1 text-xs text-ink-secondary">
              Links store only a cryptographic hash on the server and enforce expiry and usage caps.
            </p>
            <form onSubmit={(e) => void handleCreateInvitation(e)} className="mt-5 space-y-4">
              <div>
                <label htmlFor="inv-contact" className="block text-xs font-medium text-ink mb-1">
                  Invitee note (optional)
                </label>
                <input
                  id="inv-contact"
                  type="text"
                  value={invContact}
                  onChange={(e) => setInvContact(e.target.value)}
                  placeholder="e.g. Office colleagues batch"
                  className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="inv-expiry" className="block text-xs font-medium text-ink mb-1">
                    Expires in
                  </label>
                  <select
                    id="inv-expiry"
                    value={invHours}
                    onChange={(e) => setInvHours(Number(e.target.value))}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900"
                  >
                    <option value={24}>24 hours</option>
                    <option value={24 * 7}>7 days</option>
                    <option value={24 * 30}>30 days</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="inv-max" className="block text-xs font-medium text-ink mb-1">
                    Max uses (blank = unlimited)
                  </label>
                  <input
                    id="inv-max"
                    type="number"
                    min={1}
                    max={500}
                    value={invMaxUses}
                    onChange={(e) => setInvMaxUses(e.target.value)}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink focus:outline-none focus:border-forest-900"
                  />
                </div>
              </div>
              <PrimaryButton type="submit" disabled={creatingInv}>
                <Link2 className="w-4 h-4" />
                {creatingInv ? 'Generating...' : 'Generate link'}
              </PrimaryButton>
            </form>

            {generatedLink && (
              <div className="mt-5 p-4 rounded-lg bg-forest-50 border border-forest-100 space-y-2">
                <p className="text-xs font-semibold text-forest-900">
                  Copy this link now (shown once for security):
                </p>
                <p className="font-mono text-xs text-ink break-all">{generatedLink}</p>
                <SecondaryButton onClick={() => void copyText(generatedLink, 'invite-link')}>
                  {copiedKey === 'invite-link' ? 'Copied' : 'Copy link'}
                </SecondaryButton>
              </div>
            )}
          </Card>

          <Card className="lg:col-span-7 overflow-hidden">
            <div className="px-6 py-4 border-b border-line">
              <h2 className="text-base font-semibold text-ink">Active &amp; past invitations</h2>
            </div>
            {detail.invitations.length > 0 ? (
              <div className="divide-y divide-line-subtle">
                {detail.invitations.map((inv) => {
                  const expired = new Date(inv.expiresAt).getTime() < Date.now();
                  const state = inv.revokedAt ? 'Revoked' : expired ? 'Expired' : 'Active';
                  return (
                    <div
                      key={inv.id}
                      className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">
                          {inv.inviteeContact || 'General invitation link'}
                        </p>
                        <p className="mt-1 text-xs text-ink-muted font-mono tabular-nums">
                          {state} · Used {inv.useCount}
                          {inv.maxUses !== null ? ` / ${inv.maxUses}` : ''} · Expires{' '}
                          {new Date(inv.expiresAt).toLocaleDateString('en-KE')}
                        </p>
                      </div>
                      {state === 'Active' && (
                        <button
                          type="button"
                          onClick={() => void handleRevokeInvitation(inv.id)}
                          className="text-xs font-medium text-red-700 hover:underline self-start sm:self-center whitespace-nowrap"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                icon={<Link2 className="w-5 h-5" />}
                title="No invitation links yet"
                description="Generate an expiring invite link or share your group joining code above."
              />
            )}
          </Card>
        </div>
      )}

      {/* SETTINGS / MANAGE TAB */}
      {tab === 'settings' && isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Group Info */}
          <Card className="lg:col-span-6 p-6">
            <h2 className="text-base font-semibold text-ink">Group information</h2>
            <form onSubmit={(e) => void handleSaveGroup(e)} className="mt-4 space-y-4">
              <div>
                <label htmlFor="st-name" className="block text-xs font-medium text-ink mb-1">
                  Group name
                </label>
                <input
                  id="st-name"
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                />
              </div>
              <div>
                <label htmlFor="st-goal" className="block text-xs font-medium text-ink mb-1">
                  Savings goal
                </label>
                <input
                  id="st-goal"
                  type="text"
                  value={editGoal}
                  onChange={(e) => setEditGoal(e.target.value)}
                  className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                />
              </div>
              <div>
                <label htmlFor="st-desc" className="block text-xs font-medium text-ink mb-1">
                  Description
                </label>
                <textarea
                  id="st-desc"
                  rows={2}
                  value={editDesc}
                  onChange={(e) => setEditDesc(e.target.value)}
                  className="w-full p-3 rounded-lg border border-line bg-surface text-sm text-ink"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="st-target" className="block text-xs font-medium text-ink mb-1">
                    Target (KES)
                  </label>
                  <input
                    id="st-target"
                    type="number"
                    min={1}
                    value={editTargetKes}
                    onChange={(e) => setEditTargetKes(Number(e.target.value))}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="st-date" className="block text-xs font-medium text-ink mb-1">
                    Target date
                  </label>
                  <input
                    id="st-date"
                    type="date"
                    value={editTargetDate}
                    onChange={(e) => setEditTargetDate(e.target.value)}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="st-limit" className="block text-xs font-medium text-ink mb-1">
                    Member limit
                  </label>
                  <input
                    id="st-limit"
                    type="number"
                    min={2}
                    max={500}
                    value={editLimit}
                    onChange={(e) => setEditLimit(Number(e.target.value))}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink"
                  />
                </div>
                <div>
                  <label htmlFor="st-status" className="block text-xs font-medium text-ink mb-1">
                    Group status
                  </label>
                  <select
                    id="st-status"
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as GroupStatus)}
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                  >
                    <option value="draft">Draft</option>
                    <option value="active">Active</option>
                    <option value="completed">Completed</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>
              <PrimaryButton type="submit" disabled={savingGroup}>
                {savingGroup ? 'Saving...' : 'Save group info'}
              </PrimaryButton>
            </form>
          </Card>

          <div className="lg:col-span-6 space-y-6">
            {/* Equal Contribution Plan */}
            <Card className="p-6">
              <h2 className="text-base font-semibold text-ink">Equal contribution plan</h2>
              <form onSubmit={(e) => void handleSavePlan(e)} className="mt-4 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="mp-amt" className="block text-xs font-medium text-ink mb-1">
                      Amount per member (KES)
                    </label>
                    <input
                      id="mp-amt"
                      type="number"
                      min={1}
                      value={planAmountKes}
                      onChange={(e) => setPlanAmountKes(Number(e.target.value))}
                      className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm tabular-nums text-ink"
                    />
                  </div>
                  <div>
                    <label htmlFor="mp-freq" className="block text-xs font-medium text-ink mb-1">
                      Frequency
                    </label>
                    <select
                      id="mp-freq"
                      value={planFreq}
                      onChange={(e) => setPlanFreq(e.target.value as ContributionFrequency)}
                      className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                    >
                      <option value="weekly">Weekly</option>
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="mp-start" className="block text-xs font-medium text-ink mb-1">
                      Start date
                    </label>
                    <input
                      id="mp-start"
                      type="date"
                      value={planStart}
                      onChange={(e) => setPlanStart(e.target.value)}
                      className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                    />
                  </div>
                  <div>
                    <label htmlFor="mp-end" className="block text-xs font-medium text-ink mb-1">
                      End date
                    </label>
                    <input
                      id="mp-end"
                      type="date"
                      value={planEnd}
                      onChange={(e) => setPlanEnd(e.target.value)}
                      className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                    />
                  </div>
                </div>
                <p className="text-xs text-ink-muted font-mono tabular-nums">
                  Projected at capacity ({editLimit} members):{' '}
                  {formatKes(Math.round(planAmountKes * 100) * editLimit)} / {planFreq}
                </p>
                <PrimaryButton type="submit" disabled={savingPlan}>
                  {savingPlan ? 'Saving...' : 'Update contribution plan'}
                </PrimaryButton>
              </form>
            </Card>

            {/* Destination Account Linkage */}
            <Card className="p-6">
              <h2 className="text-base font-semibold text-ink">Link destination account</h2>
              <p className="mt-1 text-xs text-ink-secondary">
                Group-owned funds model: live payments remain gated until ownership verification.
              </p>

              {detail.accounts.length > 0 && (
                <div className="mt-4 divide-y divide-line-subtle border border-line rounded-lg overflow-hidden">
                  {detail.accounts.map((acc) => (
                    <div
                      key={acc.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 text-xs bg-canvas/60"
                    >
                      <div>
                        <p className="font-semibold text-ink">{acc.accountLabel}</p>
                        <p className="text-ink-muted font-mono">
                          {PROVIDER_LABELS[acc.provider]} · {acc.shortcodeOrBankCode} · {acc.accountReference}
                        </p>
                      </div>
                      {acc.verificationStatus === 'unverified' ? (
                        <button
                          type="button"
                          onClick={() => void handleRequestVerify(acc.id)}
                          className="text-forest-900 font-medium hover:underline whitespace-nowrap"
                        >
                          Request verification
                        </button>
                      ) : (
                        <span className="capitalize text-ink-secondary font-medium">
                          {acc.verificationStatus}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={(e) => void handleAddAccount(e)} className="mt-4 space-y-3">
                <select
                  value={accProvider}
                  onChange={(e) => setAccProvider(e.target.value as FinancialProvider)}
                  className="w-full h-11 px-3 rounded-lg border border-line bg-surface text-sm text-ink"
                >
                  <option value="daraja_paybill">M-Pesa Paybill</option>
                  <option value="daraja_till">M-Pesa Till</option>
                  <option value="bank">Bank Account</option>
                  <option value="licensed_psp">Licensed PSP Settlement</option>
                </select>
                <input
                  type="text"
                  required
                  value={accLabel}
                  onChange={(e) => setAccLabel(e.target.value)}
                  placeholder="Account label"
                  className="w-full h-11 px-3.5 rounded-lg border border-line bg-surface text-sm text-ink"
                />
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={accCode}
                    onChange={(e) => setAccCode(e.target.value)}
                    placeholder="Shortcode / Bank code"
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm text-ink"
                  />
                  <input
                    type="text"
                    required
                    value={accRef}
                    onChange={(e) => setAccRef(e.target.value)}
                    placeholder="Account / Reference"
                    className="w-full h-11 px-3 rounded-lg border border-line bg-surface font-mono text-sm text-ink"
                  />
                </div>
                <SecondaryButton type="submit" disabled={savingAcc}>
                  {savingAcc ? 'Linking...' : 'Link account (Sandbox)'}
                </SecondaryButton>
              </form>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
