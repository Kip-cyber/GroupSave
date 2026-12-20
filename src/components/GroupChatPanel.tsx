import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Award, Heart, Megaphone, Paperclip, Send, Sparkles, Trash2, X } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import type { ActivityFeedItemDto, GroupMessageDto, ReactionKey } from '../db/community.ts';
import { Card, PrimaryButton, SkeletonRow } from './ui/Primitives.tsx';

const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'];
const MAX_BYTES = 350_000;

export function GroupChatPanel({
  groupId,
  currentUserId,
  canAnnounce,
  isAdmin = false,
  onNotify,
}: {
  groupId: string;
  currentUserId: string;
  canAnnounce: boolean;
  isAdmin?: boolean;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
}) {
  const [messages, setMessages] = useState<GroupMessageDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState('');
  const [isAnnouncement, setIsAnnouncement] = useState(false);
  const [sending, setSending] = useState(false);
  const [attachment, setAttachment] = useState<{
    dataUrl: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  } | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const loadMessages = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await authFetch(`/api/groups/${groupId}/messages`);
        const data = (await res.json()) as { messages?: GroupMessageDto[]; error?: string };
        if (res.ok && data.messages) {
          setMessages(data.messages);
        }
      } catch {
        if (!silent) onNotify('Could not load messages.', 'error');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [groupId, onNotify],
  );

  useEffect(() => {
    void loadMessages(false);
    const interval = window.setInterval(() => {
      if (!document.hidden) void loadMessages(true);
    }, 5000);
    return () => window.clearInterval(interval);
  }, [loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!ALLOWED_TYPES.includes(file.type)) {
      onNotify('Only PNG, JPEG, WebP images or PDF files are supported.', 'error');
      return;
    }
    if (file.size > MAX_BYTES) {
      onNotify('File must be 350 KB or smaller.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAttachment({
          dataUrl: reader.result,
          fileName: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!body.trim() && !attachment) return;
    setSending(true);
    try {
      const res = await authFetch(`/api/groups/${groupId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          body: body.trim(),
          messageType: isAnnouncement && canAnnounce ? 'announcement' : 'chat',
          ...(attachment
            ? {
                attachmentDataUrl: attachment.dataUrl,
                attachmentMeta: {
                  fileName: attachment.fileName,
                  mimeType: attachment.mimeType,
                  sizeBytes: attachment.sizeBytes,
                },
              }
            : {}),
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Could not send message.');
      setBody('');
      setAttachment(null);
      setIsAnnouncement(false);
      if (fileRef.current) fileRef.current.value = '';
      await loadMessages(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Message failed to send.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleDelete = async (messageId: string) => {
    try {
      const res = await authFetch(`/api/groups/${groupId}/messages/${messageId}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Could not delete message.');
      await loadMessages(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete message.', 'error');
    }
  };

  return (
    <Card className="overflow-hidden flex flex-col h-[520px]">
      {/* Message List */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 bg-canvas/50">
        {loading ? (
          <SkeletonRow />
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-sm text-ink-secondary px-4">
            <p className="font-medium text-ink">Start the conversation</p>
            <p className="mt-1 text-xs text-ink-muted max-w-xs">
              Share reminders, receipts, or updates with authorised group members.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.senderId === currentUserId;
            const isAnn = msg.messageType === 'announcement';
            const isSafeImage =
              msg.attachmentUrl &&
              /^data:image\/(png|jpeg|webp);base64,/.test(msg.attachmentUrl);
            const isSafePdf =
              msg.attachmentUrl &&
              msg.attachmentUrl.startsWith('data:application/pdf;base64,');

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMine && !isAnn ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] sm:max-w-[75%] rounded-xl px-4 py-2.5 text-sm border ${
                    isAnn
                      ? 'bg-forest-50 border-forest-100 text-ink w-full max-w-full'
                      : isMine
                        ? 'bg-forest-900 border-forest-900 text-white'
                        : 'bg-surface border-line text-ink'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 mb-1">
                    <span
                      className={`text-xs font-medium inline-flex items-center gap-1.5 ${
                        isAnn
                          ? 'text-forest-900'
                          : isMine
                            ? 'text-emerald-100'
                            : 'text-ink-secondary'
                      }`}
                    >
                      {isAnn && <Megaphone className="w-3.5 h-3.5" />}
                      {isAnn ? `Announcement · ${msg.senderName}` : msg.senderName}
                    </span>
                    {!msg.deleted && (isMine || isAdmin) && (
                      <button
                        type="button"
                        aria-label="Delete message"
                        onClick={() => void handleDelete(msg.id)}
                        className={`opacity-70 hover:opacity-100 transition-opacity ${
                          isMine && !isAnn ? 'text-white' : 'text-ink-muted'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {msg.body && (
                    <p
                      className={`whitespace-pre-wrap break-words leading-relaxed ${
                        msg.deleted ? 'italic opacity-70 text-xs' : ''
                      }`}
                    >
                      {msg.body}
                    </p>
                  )}

                  {isSafeImage && (
                    <img
                      src={msg.attachmentUrl!}
                      alt={msg.attachmentMeta?.fileName ?? 'Shared image'}
                      className="mt-2 max-h-56 rounded-lg border border-black/10 object-contain"
                    />
                  )}

                  {isSafePdf && (
                    <a
                      href={msg.attachmentUrl!}
                      download={msg.attachmentMeta?.fileName ?? 'document.pdf'}
                      className={`mt-2 inline-flex items-center gap-1.5 text-xs underline ${
                        isMine && !isAnn ? 'text-white' : 'text-forest-900'
                      }`}
                    >
                      <Paperclip className="w-3.5 h-3.5" />
                      {msg.attachmentMeta?.fileName ?? 'Download PDF'}
                    </a>
                  )}

                  <p
                    className={`mt-1 text-[10px] font-mono tabular-nums ${
                      isMine && !isAnn ? 'text-emerald-100/80' : 'text-ink-muted'
                    }`}
                  >
                    {new Date(msg.createdAt).toLocaleString('en-KE', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form onSubmit={(e) => void handleSend(e)} className="border-t border-line bg-surface p-3 sm:p-4 space-y-2.5">
        {attachment && (
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-canvas border border-line text-xs">
            <span className="truncate text-ink">{attachment.fileName}</span>
            <button
              type="button"
              onClick={() => {
                setAttachment(null);
                if (fileRef.current) fileRef.current.value = '';
              }}
              aria-label="Remove attachment"
              className="text-ink-muted hover:text-ink"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,application/pdf"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            aria-label="Attach image or PDF"
            className="min-w-[42px] min-h-[42px] rounded-lg border border-line flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-canvas shrink-0"
          >
            <Paperclip className="w-4 h-4" />
          </button>

          <input
            type="text"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={
              isAnnouncement ? 'Write a group announcement...' : 'Write a message to the group...'
            }
            className="flex-1 h-[42px] px-3.5 rounded-lg border border-line bg-surface text-sm text-ink focus:outline-none focus:border-forest-900"
          />

          <PrimaryButton type="submit" disabled={sending || (!body.trim() && !attachment)} className="px-4">
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">{sending ? 'Sending...' : 'Send'}</span>
          </PrimaryButton>
        </div>

        {canAnnounce && (
          <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={isAnnouncement}
              onChange={(e) => setIsAnnouncement(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#0F3D2E]"
            />
            Send as group announcement (notifies all members)
          </label>
        )}
      </form>
    </Card>
  );
}

const REACTION_META: Array<{ key: ReactionKey; label: string; icon: typeof Award }> = [
  { key: 'cheer', label: 'Cheer', icon: Sparkles },
  { key: 'support', label: 'Support', icon: Heart },
  { key: 'milestone', label: 'Celebrate', icon: Award },
];

export function GroupActivityPanel({
  items,
  currentUserId,
  onReact,
}: {
  items: ActivityFeedItemDto[];
  currentUserId: string;
  onReact: (groupId: string, activityId: string, reaction: ReactionKey) => Promise<void>;
}) {
  if (items.length === 0) {
    return (
      <Card className="p-10 text-center text-sm text-ink-secondary">
        Group activity, contributions, and milestone celebrations will appear here.
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden divide-y divide-line-subtle">
      {items.map((item) => {
        const isMilestone = item.eventType === 'milestone_reached';
        return (
          <div
            key={item.id}
            className={`px-5 py-4 space-y-2.5 ${isMilestone ? 'bg-forest-50/70' : 'bg-surface'}`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                {isMilestone && (
                  <p className="text-xs font-semibold text-forest-900 mb-0.5 inline-flex items-center gap-1.5">
                    <Award className="w-3.5 h-3.5" />
                    Savings target milestone
                  </p>
                )}
                <p className={`text-sm ${isMilestone ? 'font-semibold text-ink' : 'text-ink'}`}>
                  {item.summary}
                </p>
                <p className="mt-1 text-xs text-ink-muted font-mono tabular-nums">
                  {item.groupName ? `${item.groupName} · ` : ''}
                  {new Date(item.createdAt).toLocaleString('en-KE', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </p>
              </div>
            </div>

            {item.groupId && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {REACTION_META.map((meta) => {
                  const Icon = meta.icon;
                  const users = item.reactions?.[meta.key] ?? [];
                  const active = users.includes(currentUserId);
                  return (
                    <button
                      key={meta.key}
                      type="button"
                      onClick={() => void onReact(item.groupId!, item.id, meta.key)}
                      className={`inline-flex items-center gap-1.5 min-h-[30px] px-2.5 rounded-md border text-xs font-medium transition-colors ${
                        active
                          ? 'bg-forest-900 border-forest-900 text-white'
                          : 'bg-surface border-line text-ink-secondary hover:text-ink hover:bg-canvas'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{meta.label}</span>
                      {users.length > 0 && (
                        <span className="font-mono tabular-nums">{users.length}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </Card>
  );
}
