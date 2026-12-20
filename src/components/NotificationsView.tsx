import { useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { Card, EmptyState, SecondaryButton, SectionHeader, SkeletonRow } from './ui/Primitives.tsx';

export interface NotificationItem {
  id: string;
  groupId: string | null;
  type: string;
  title: string;
  bodyPreview: string;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

interface NotificationsViewProps {
  items: NotificationItem[];
  loading: boolean;
  error: string | null;
  onMarkRead: (id: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onRetry: () => void;
}

export function NotificationsView({
  items,
  loading,
  error,
  onMarkRead,
  onMarkAllRead,
  onRetry,
}: NotificationsViewProps) {
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  const unreadCount = items.filter((n) => !n.isRead).length;
  const visible = filter === 'unread' ? items.filter((n) => !n.isRead) : items;

  const handleRead = async (id: string) => {
    setBusyId(id);
    try {
      await onMarkRead(id);
    } finally {
      setBusyId(null);
    }
  };

  const handleReadAll = async () => {
    setMarkingAll(true);
    try {
      await onMarkAllRead();
    } finally {
      setMarkingAll(false);
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Notifications"
        description="Alerts for contributions, deadlines, group invitations, chat messages, milestones, and withdrawal decisions."
        action={
          unreadCount > 0 ? (
            <SecondaryButton onClick={() => void handleReadAll()} disabled={markingAll}>
              <CheckCheck className="w-4 h-4" />
              {markingAll ? 'Updating...' : 'Mark all read'}
            </SecondaryButton>
          ) : undefined
        }
      />

      {error && (
        <Card className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-red-200 bg-red-50/40">
          <p className="text-sm text-red-800">{error}</p>
          <SecondaryButton onClick={onRetry}>Try again</SecondaryButton>
        </Card>
      )}

      <div className="inline-flex items-center gap-1 p-1 bg-slate-200/60 rounded-lg">
        <button
          type="button"
          onClick={() => setFilter('all')}
          className={`min-h-[36px] px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            filter === 'all' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
          }`}
        >
          All ({items.length})
        </button>
        <button
          type="button"
          onClick={() => setFilter('unread')}
          className={`min-h-[36px] px-4 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
            filter === 'unread' ? 'bg-surface text-ink shadow-xs' : 'text-ink-secondary hover:text-ink'
          }`}
        >
          Unread ({unreadCount})
        </button>
      </div>

      <Card className="overflow-hidden">
        {loading ? (
          <div>
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ) : visible.length > 0 ? (
          <div className="divide-y divide-line-subtle">
            {visible.map((item) => (
              <div
                key={item.id}
                className={`px-6 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                  item.isRead ? 'bg-surface' : 'bg-forest-50/40'
                }`}
              >
                <div className="min-w-0">
                  <p className={`text-sm ${item.isRead ? 'font-medium text-ink' : 'font-semibold text-ink'}`}>
                    {item.title}
                  </p>
                  <p className="mt-1 text-sm text-ink-secondary leading-relaxed">
                    {item.bodyPreview}
                  </p>
                  <p className="mt-1.5 text-xs text-ink-muted font-mono tabular-nums">
                    {new Date(item.createdAt).toLocaleString('en-KE', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                    {' · '}
                    {item.isRead ? 'Read' : 'Unread'}
                  </p>
                </div>
                {!item.isRead && (
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void handleRead(item.id)}
                    className="text-xs font-medium text-forest-900 hover:underline whitespace-nowrap shrink-0 min-h-[36px] px-2 self-start"
                  >
                    {busyId === item.id ? 'Saving...' : 'Mark read'}
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Bell className="w-5 h-5" />}
            title={filter === 'unread' ? 'You are all caught up' : 'No notifications yet'}
            description="Sensitive financial amounts are hidden from previews when lock-screen privacy is enabled in your profile."
          />
        )}
      </Card>
    </div>
  );
}
