import { useCallback, useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { ActivityFeedItemDto, ReactionKey } from '../db/community.ts';
import { GroupActivityPanel, GroupChatPanel } from './GroupChatPanel.tsx';
import { Card, EmptyState, SectionHeader, SkeletonRow } from './ui/Primitives.tsx';

interface ChannelSummary {
  groupId: string;
  name: string;
  savingsGoal: string;
  role: string;
  lastMessage: { body: string; createdAt: string } | null;
}

interface CommunityViewProps {
  currentUserId: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}

export function CommunityView({ currentUserId, onNotify }: CommunityViewProps) {
  const [channels, setChannels] = useState<ChannelSummary[]>([]);
  const [feed, setFeed] = useState<ActivityFeedItemDto[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [tab, setTab] = useState<'chat' | 'activity'>('chat');
  const [loading, setLoading] = useState(true);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/community/overview');
      const data = (await res.json()) as {
        channels?: ChannelSummary[];
        feed?: ActivityFeedItemDto[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? 'Could not load community channels.');
      const nextChannels = data.channels ?? [];
      setChannels(nextChannels);
      setFeed(data.feed ?? []);
      setSelectedGroupId((curr) =>
        curr && nextChannels.some((c) => c.groupId === curr)
          ? curr
          : nextChannels[0]?.groupId ?? null,
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load community.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleReact = async (groupId: string, activityId: string, reaction: ReactionKey) => {
    try {
      const res = await authFetch(`/api/groups/${groupId}/activity/${activityId}/react`, {
        method: 'POST',
        body: JSON.stringify({ reaction }),
      });
      const data = (await res.json()) as { reactions?: Record<string, string[]> };
      if (!res.ok || !data.reactions) return;
      setFeed((curr) =>
        curr.map((item) =>
          item.id === activityId ? { ...item, reactions: data.reactions! } : item,
        ),
      );
    } catch {
      onNotify('Could not update reaction.', 'error');
    }
  };

  const selectedChannel = channels.find((c) => c.groupId === selectedGroupId) ?? null;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Community & Activity"
        description="Real-time group chat, announcements, milestone celebrations (25%, 50%, 75%, 100%), and reactions."
      />

      {loading ? (
        <Card>
          <SkeletonRow />
          <SkeletonRow />
        </Card>
      ) : channels.length === 0 ? (
        <Card>
          <EmptyState
            icon={<MessageSquare className="w-5 h-5" />}
            title="Join or create a group to unlock chat"
            description="Only authorised members of a savings group can access its chat room, attachments, and activity reactions."
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Group Channels Sidebar */}
          <Card className="lg:col-span-4 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line">
              <h2 className="text-sm font-semibold text-ink">Group channels</h2>
            </div>
            <div className="divide-y divide-line-subtle">
              {channels.map((channel) => {
                const active = channel.groupId === selectedGroupId;
                return (
                  <button
                    key={channel.groupId}
                    type="button"
                    onClick={() => {
                      setSelectedGroupId(channel.groupId);
                      setTab('chat');
                    }}
                    className={`w-full text-left px-5 py-3.5 transition-colors ${
                      active ? 'bg-forest-50' : 'hover:bg-canvas'
                    }`}
                  >
                    <p className={`text-sm truncate ${active ? 'font-semibold text-forest-900' : 'font-medium text-ink'}`}>
                      {channel.name}
                    </p>
                    <p className="text-xs text-ink-muted truncate mt-0.5">
                      {channel.lastMessage ? channel.lastMessage.body : channel.savingsGoal}
                    </p>
                  </button>
                );
              })}
            </div>
          </Card>

          {/* Active Chat / Activity Area */}
          <div className="lg:col-span-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold text-ink truncate">
                {selectedChannel?.name ?? 'Activity feed'}
              </h2>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg">
                <button
                  type="button"
                  onClick={() => setTab('chat')}
                  className={`min-h-[34px] px-4 py-1 text-xs font-medium rounded-md transition-colors ${
                    tab === 'chat' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary'
                  }`}
                >
                  Chat
                </button>
                <button
                  type="button"
                  onClick={() => setTab('activity')}
                  className={`min-h-[34px] px-4 py-1 text-xs font-medium rounded-md transition-colors ${
                    tab === 'activity' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary'
                  }`}
                >
                  Activity &amp; Milestones
                </button>
              </div>
            </div>

            {tab === 'chat' && selectedChannel ? (
              <GroupChatPanel
                groupId={selectedChannel.groupId}
                currentUserId={currentUserId}
                canAnnounce={selectedChannel.role === 'admin' || selectedChannel.role === 'treasurer'}
                isAdmin={selectedChannel.role === 'admin'}
                onNotify={onNotify}
              />
            ) : (
              <GroupActivityPanel
                items={
                  selectedChannel
                    ? feed.filter((f) => f.groupId === selectedChannel.groupId)
                    : feed
                }
                currentUserId={currentUserId}
                onReact={handleReact}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
