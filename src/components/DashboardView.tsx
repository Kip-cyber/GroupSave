import { ArrowUpRight, KeyRound, Plus, Users, Wallet } from 'lucide-react';
import { formatKes, type DashboardSummaryDto, type ProfileDto } from '../shared/format.ts';
import {
  Card,
  EmptyState,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
  SkeletonRow,
} from './ui/Primitives.tsx';

export type NavSection =
  | 'dashboard'
  | 'groups'
  | 'transactions'
  | 'community'
  | 'notifications'
  | 'profile'
  | 'admin';

interface DashboardViewProps {
  profile: ProfileDto;
  summary: DashboardSummaryDto | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onNavigate: (section: NavSection) => void;
  onOpenGroup: (groupId: string) => void;
  onOpenCreate: () => void;
  onOpenJoin: () => void;
}

export function DashboardView({
  profile,
  summary,
  loading,
  error,
  onRetry,
  onNavigate,
  onOpenGroup,
  onOpenCreate,
  onOpenJoin,
}: DashboardViewProps) {
  const firstName = profile.fullName.split(' ')[0] || 'there';

  return (
    <div className="space-y-8">
      <SectionHeader
        title={`Welcome, ${firstName}`}
        description="Your personal overview across all GroupSave circles, contributions, and upcoming obligations."
        action={
          <>
            <SecondaryButton onClick={onOpenJoin}>
              <KeyRound className="w-4 h-4" />
              Join with code
            </SecondaryButton>
            <PrimaryButton onClick={onOpenCreate}>
              <Plus className="w-4 h-4" />
              Create group
            </PrimaryButton>
          </>
        }
      />

      {error && (
        <Card className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-red-200 bg-red-50/40">
          <p className="text-sm text-red-800">{error}</p>
          <SecondaryButton onClick={onRetry}>Try again</SecondaryButton>
        </Card>
      )}

      {/* Personal Financial Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-line rounded-xl bg-surface divide-y sm:divide-y-0 sm:divide-x divide-line">
        <div className="p-5">
          <p className="text-xs font-medium text-ink-muted">Total personal contributions</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-ink tabular-nums">
            {loading ? '—' : formatKes(summary?.totalPersonalContributionsCents ?? 0)}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">Verified ledger credits</p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-ink-muted">Active groups</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-ink tabular-nums">
            {loading ? '—' : String(summary?.groupCount ?? 0)}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">Multi-group account</p>
        </div>

        <div className="p-5 sm:border-t lg:border-t-0 border-line">
          <p className="text-xs font-medium text-ink-muted">Outstanding obligations</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-ink tabular-nums">
            {loading ? '—' : formatKes(summary?.outstandingObligationsCents ?? 0)}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">Pending or partial cycles</p>
        </div>

        <div className="p-5 sm:border-t lg:border-t-0 border-line">
          <p className="text-xs font-medium text-ink-muted">Upcoming deadlines</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-ink tabular-nums">
            {loading ? '—' : String(summary?.upcomingDeadlinesCount ?? 0)}
          </p>
          <p className="mt-1 text-xs text-ink-secondary">Scheduled obligations</p>
        </div>
      </div>

      {/* Main Content Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Groups List / Clean Empty State */}
        <Card className="lg:col-span-7 overflow-hidden">
          <div className="px-6 py-4 border-b border-line flex items-center justify-between gap-4">
            <h2 className="text-base font-semibold text-ink">My savings groups</h2>
            <button
              type="button"
              onClick={() => onNavigate('groups')}
              className="text-xs font-medium text-forest-900 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              View all
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {loading ? (
            <div>
              <SkeletonRow />
              <SkeletonRow />
            </div>
          ) : summary && summary.groups.length > 0 ? (
            <div className="divide-y divide-line-subtle">
              {summary.groups.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => onOpenGroup(group.id)}
                  className="w-full text-left px-6 py-4 flex items-center justify-between gap-4 hover:bg-canvas/70 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink truncate">{group.name}</p>
                    <p className="text-xs text-ink-muted mt-0.5 truncate">
                      {group.savingsGoal} · <span className="capitalize">{group.role}</span> ·{' '}
                      <span className="capitalize">{group.status}</span>
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-sm font-medium text-ink tabular-nums">
                      {formatKes(group.targetAmountCents)}
                    </p>
                    <p className="text-xs text-ink-muted">Target</p>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={<Users className="w-5 h-5" />}
              title="No savings groups yet"
              description="Create your first group to set an equal contribution plan, generate a joining code, and invite members."
              primaryAction={
                <PrimaryButton onClick={onOpenCreate}>
                  Create a savings group
                </PrimaryButton>
              }
              secondaryAction={
                <SecondaryButton onClick={onOpenJoin}>
                  Join with code
                </SecondaryButton>
              }
            />
          )}
        </Card>

        {/* Right: Readiness & Recent Activity */}
        <div className="lg:col-span-5 space-y-6">
          <Card className="overflow-hidden">
            <div className="px-6 py-4 border-b border-line">
              <h2 className="text-base font-semibold text-ink">Account readiness</h2>
            </div>
            <div className="divide-y divide-line-subtle text-sm">
              <div className="px-6 py-3.5 flex items-center justify-between gap-4">
                <span className="text-ink">Email verification</span>
                <span
                  className={
                    profile.emailVerified
                      ? 'text-emerald-700 font-medium text-xs'
                      : 'text-amber-700 font-medium text-xs'
                  }
                >
                  {profile.emailVerified ? 'Verified' : 'Pending'}
                </span>
              </div>
              <div className="px-6 py-3.5 flex items-center justify-between gap-4">
                <span className="text-ink">M-Pesa phone number</span>
                <button
                  type="button"
                  onClick={() => onNavigate('profile')}
                  className={`font-medium text-xs ${
                    profile.phoneE164 ? 'text-forest-900' : 'text-amber-700 hover:underline'
                  }`}
                >
                  {profile.phoneE164 ? 'Added' : 'Add in Profile'}
                </button>
              </div>
              <div className="px-6 py-3.5 flex items-center justify-between gap-4">
                <span className="text-ink">Lock-screen privacy</span>
                <span className="text-ink-secondary font-medium text-xs">
                  {profile.notificationPrefs.hideAmountsOnLockScreen
                    ? 'Protected'
                    : 'Showing amounts'}
                </span>
              </div>
              <div className="px-6 py-3.5 flex items-center justify-between gap-4">
                <span className="text-ink">Daraja Sandbox</span>
                <span className="text-ink-secondary font-medium text-xs">
                  {summary?.darajaSandboxConfigured ? 'Keys configured' : 'Awaiting env keys'}
                </span>
              </div>
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="px-6 py-4 border-b border-line flex items-center justify-between gap-4">
              <h2 className="text-base font-semibold text-ink">Recent activity</h2>
              <Wallet className="w-4 h-4 text-ink-muted" />
            </div>
            {loading ? (
              <SkeletonRow />
            ) : summary && summary.recentActivity.length > 0 ? (
              <div className="divide-y divide-line-subtle">
                {summary.recentActivity.slice(0, 5).map((event) => (
                  <div key={event.id} className="px-6 py-3.5">
                    <p className="text-sm text-ink">{event.summary}</p>
                    <p className="mt-1 text-xs text-ink-muted font-mono tabular-nums">
                      {new Date(event.createdAt).toLocaleString('en-KE', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                      {' · '}
                      {event.scope}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-6 py-8 text-center text-sm text-ink-secondary">
                Account events and group contributions will appear here.
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
