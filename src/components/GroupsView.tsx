import { useState } from 'react';
import { ChevronRight, KeyRound, Plus, Users } from 'lucide-react';
import { formatKes } from '../shared/format.ts';
import type { GroupListItemDto } from '../shared/groups.ts';
import {
  Card,
  EmptyState,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
  SkeletonRow,
} from './ui/Primitives.tsx';

interface GroupsViewProps {
  groups: GroupListItemDto[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onOpenGroup: (groupId: string) => void;
  onOpenCreate: () => void;
  onOpenJoin: () => void;
}

export function GroupsView({
  groups,
  loading,
  error,
  onRetry,
  onOpenGroup,
  onOpenCreate,
  onOpenJoin,
}: GroupsViewProps) {
  const [filter, setFilter] = useState<'all' | 'active' | 'draft'>('all');

  const filteredGroups = groups.filter((g) => (filter === 'all' ? true : g.status === filter));

  return (
    <div className="space-y-6">
      <SectionHeader
        title="My Groups"
        description="Manage the savings groups you belong to using one GroupSave account."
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

      {/* Interactive segmented filter tabs */}
      <div className="inline-flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg">
        {(['all', 'active', 'draft'] as const).map((tab) => (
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
            {tab === 'all' ? `All (${groups.length})` : tab}
          </button>
        ))}
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <div>
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ) : filteredGroups.length > 0 ? (
          <div className="divide-y divide-line-subtle">
            {filteredGroups.map((group) => {
              const pct =
                group.targetAmountCents > 0
                  ? Math.min(100, Math.round((group.savedAmountCents / group.targetAmountCents) * 1000) / 10)
                  : 0;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => onOpenGroup(group.id)}
                  className="w-full text-left px-6 py-5 hover:bg-canvas/70 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <p className="text-base font-semibold text-ink truncate">{group.name}</p>
                      <span className="text-xs text-ink-muted font-mono">{group.joinCode}</span>
                    </div>
                    <p className="text-xs text-ink-secondary">
                      {group.savingsGoal} · {group.activeMemberCount}/{group.memberLimit} members ·{' '}
                      <span className="capitalize">{group.role}</span> ·{' '}
                      <span className="capitalize">{group.status}</span>
                    </p>
                    <div className="max-w-md h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-forest-900 rounded-full"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-5 shrink-0">
                    <div className="sm:text-right">
                      <p className="font-mono text-sm font-semibold text-ink tabular-nums">
                        {formatKes(group.savedAmountCents)} / {formatKes(group.targetAmountCents)}
                      </p>
                      <p className="text-xs text-ink-muted font-mono tabular-nums mt-0.5">
                        {group.planAmountCents
                          ? `${formatKes(group.planAmountCents)} ${group.planFrequency}`
                          : `${pct}% saved`}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-ink-muted shrink-0" />
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={<Users className="w-5 h-5" />}
            title={filter === 'all' ? 'No savings groups yet' : `No ${filter} groups`}
            description="Create your first collaborative savings group with an equal contribution plan, or join an existing group using its joining code or invitation link."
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
    </div>
  );
}
