import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { AdminView } from './components/AdminView.tsx';
import { AppShell } from './components/AppShell.tsx';
import { CommunityView } from './components/CommunityView.tsx';
import { CreateGroupModal } from './components/CreateGroupModal.tsx';
import { DashboardView, type NavSection } from './components/DashboardView.tsx';
import { GroupDetailView } from './components/GroupDetailView.tsx';
import { GroupsView } from './components/GroupsView.tsx';
import { JoinGroupModal } from './components/JoinGroupModal.tsx';
import { NotificationsView, type NotificationItem } from './components/NotificationsView.tsx';
import { OnboardingView } from './components/OnboardingView.tsx';
import { ProfileView } from './components/ProfileView.tsx';
import { TransactionsView } from './components/TransactionsView.tsx';
import { BrandMark } from './components/ui/BrandMark.tsx';
import { Toast } from './components/ui/Primitives.tsx';
import { WelcomeView } from './components/WelcomeView.tsx';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase.ts';
import type { DashboardSummaryDto, ProfileDto } from './shared/format.ts';
import type { GroupListItemDto } from './shared/groups.ts';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [profile, setProfile] = useState<ProfileDto | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);

  const [summary, setSummary] = useState<DashboardSummaryDto | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [groups, setGroups] = useState<GroupListItemDto[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [groupsError, setGroupsError] = useState<string | null>(null);

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loadingNotifications, setLoadingNotifications] = useState(false);
  const [notificationsError, setNotificationsError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(false);
  const [urlInviteToken, setUrlInviteToken] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' } | null>(null);

  const showToast = useCallback((message: string, tone: 'success' | 'error' = 'success') => {
    setToast({ message, tone });
    window.setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 4500);
  }, []);

  // Capture ?invite=<token> once from incoming invitation link
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const invite = params.get('invite');
    if (invite) {
      setUrlInviteToken(invite);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const fetchSummary = useCallback(async () => {
    setLoadingSummary(true);
    setSummaryError(null);
    try {
      const res = await authFetch('/api/dashboard/summary');
      const data = (await res.json()) as { summary?: DashboardSummaryDto; error?: string };
      if (!res.ok || !data.summary) {
        throw new Error(data.error ?? 'Could not load dashboard summary.');
      }
      setSummary(data.summary);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Unable to load dashboard.');
    } finally {
      setLoadingSummary(false);
    }
  }, []);

  const fetchGroups = useCallback(async () => {
    setLoadingGroups(true);
    setGroupsError(null);
    try {
      const res = await authFetch('/api/groups');
      const data = (await res.json()) as { groups?: GroupListItemDto[]; error?: string };
      if (!res.ok || !data.groups) {
        throw new Error(data.error ?? 'Could not load savings groups.');
      }
      setGroups(data.groups);
    } catch (err) {
      setGroupsError(err instanceof Error ? err.message : 'Unable to load groups.');
    } finally {
      setLoadingGroups(false);
    }
  }, []);

  const fetchNotifications = useCallback(async () => {
    setLoadingNotifications(true);
    setNotificationsError(null);
    try {
      const res = await authFetch('/api/notifications');
      const data = (await res.json()) as { notifications?: NotificationItem[]; error?: string };
      if (!res.ok || !data.notifications) {
        throw new Error(data.error ?? 'Could not load notifications.');
      }
      setNotifications(data.notifications);
    } catch (err) {
      setNotificationsError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setLoadingNotifications(false);
    }
  }, []);

  const refreshWorkspace = useCallback(() => {
    void fetchSummary();
    void fetchGroups();
    void fetchNotifications();
  }, [fetchGroups, fetchNotifications, fetchSummary]);

  const hydrateProfile = useCallback(async () => {
    setLoadingProfile(true);
    setAuthError(null);
    try {
      const res = await authFetch('/api/me');
      const data = (await res.json()) as { profile?: ProfileDto; error?: string };
      if (!res.ok || !data.profile) {
        throw new Error(data.error ?? 'Could not load your account.');
      }
      setProfile(data.profile);
      refreshWorkspace();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not verify your session.');
      setProfile(null);
    } finally {
      setLoadingProfile(false);
    }
  }, [refreshWorkspace]);

  // Open Join modal automatically if user arrives with a valid ?invite= link
  useEffect(() => {
    if (profile?.onboardingCompleted && urlInviteToken) {
      setJoinOpen(true);
    }
  }, [profile?.onboardingCompleted, urlInviteToken]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        void hydrateProfile();
      } else {
        setProfile(null);
        setSummary(null);
        setGroups([]);
        setSelectedGroupId(null);
        setNotifications([]);
        setActiveSection('dashboard');
      }
    });
    return unsubscribe;
  }, [hydrateProfile]);

  const handleSignIn = async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in was cancelled or failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await logOut();
    showToast('Signed out securely.');
  };

  const handleNavigate = (section: NavSection) => {
    setSelectedGroupId(null);
    setActiveSection(section);
  };

  const handleOpenGroup = (groupId: string) => {
    setSelectedGroupId(groupId);
    setActiveSection('groups');
  };

  const handleUpdateProfile = async (payload: {
    fullName?: string;
    phoneNumber?: string;
    onboardingCompleted?: boolean;
    notificationPrefs?: ProfileDto['notificationPrefs'];
  }) => {
    const res = await authFetch('/api/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    const data = (await res.json()) as { profile?: ProfileDto; error?: string };
    if (!res.ok || !data.profile) {
      throw new Error(data.error ?? 'Could not save your changes.');
    }
    setProfile(data.profile);
    showToast('Profile saved.');
    void fetchSummary();
  };

  const handleDeleteRequest = async (reason: string, confirmationText: string) => {
    const res = await authFetch('/api/me/delete-request', {
      method: 'POST',
      body: JSON.stringify({ reason, confirmationText }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      throw new Error(data.error ?? 'Could not submit deletion request.');
    }
    showToast('Deletion request submitted.');
  };

  const handleMarkRead = async (id: string) => {
    const res = await authFetch(`/api/notifications/${id}/read`, { method: 'POST' });
    if (!res.ok) {
      showToast('Could not mark notification as read.', 'error');
      return;
    }
    setNotifications((curr) =>
      curr.map((n) => (n.id === id ? { ...n, isRead: true, readAt: new Date().toISOString() } : n)),
    );
    setSummary((curr) =>
      curr
        ? { ...curr, unreadNotificationsCount: Math.max(0, curr.unreadNotificationsCount - 1) }
        : curr,
    );
  };

  const handleMarkAllRead = async () => {
    const res = await authFetch('/api/notifications/read-all', { method: 'POST' });
    if (!res.ok) {
      showToast('Could not update notifications.', 'error');
      return;
    }
    setNotifications((curr) =>
      curr.map((n) => ({ ...n, isRead: true, readAt: n.readAt ?? new Date().toISOString() })),
    );
    setSummary((curr) => (curr ? { ...curr, unreadNotificationsCount: 0 } : curr));
    showToast('All notifications marked read.');
  };

  if (!authReady || (user && loadingProfile && !profile)) {
    return (
      <div className="min-h-screen bg-canvas flex flex-col items-center justify-center gap-3 text-sm text-ink-secondary">
        <BrandMark size={36} />
        <p>Loading GroupSave...</p>
      </div>
    );
  }

  if (!user || !profile) {
    return (
      <>
        <WelcomeView onSignIn={handleSignIn} signingIn={signingIn} error={authError} />
        <Toast
          message={toast?.message ?? null}
          tone={toast?.tone}
          onDismiss={() => setToast(null)}
        />
      </>
    );
  }

  if (!profile.onboardingCompleted) {
    return (
      <>
        <OnboardingView
          profile={profile}
          onComplete={handleUpdateProfile}
          onSignOut={handleSignOut}
        />
        <Toast
          message={toast?.message ?? null}
          tone={toast?.tone}
          onDismiss={() => setToast(null)}
        />
      </>
    );
  }

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <AppShell
      profile={profile}
      activeSection={activeSection}
      unreadCount={unreadCount}
      onSelect={handleNavigate}
    >
      {selectedGroupId ? (
        <GroupDetailView
          groupId={selectedGroupId}
          currentUserId={profile.id}
          onBack={() => setSelectedGroupId(null)}
          onNotify={showToast}
          onChanged={refreshWorkspace}
        />
      ) : (
        <>
          {activeSection === 'dashboard' && (
            <DashboardView
              profile={profile}
              summary={summary}
              loading={loadingSummary}
              error={summaryError}
              onRetry={() => void fetchSummary()}
              onNavigate={handleNavigate}
              onOpenGroup={handleOpenGroup}
              onOpenCreate={() => setCreateOpen(true)}
              onOpenJoin={() => setJoinOpen(true)}
            />
          )}

          {activeSection === 'groups' && (
            <GroupsView
              groups={groups}
              loading={loadingGroups}
              error={groupsError}
              onRetry={() => void fetchGroups()}
              onOpenGroup={handleOpenGroup}
              onOpenCreate={() => setCreateOpen(true)}
              onOpenJoin={() => setJoinOpen(true)}
            />
          )}

          {activeSection === 'transactions' && <TransactionsView />}

          {activeSection === 'community' && (
            <CommunityView currentUserId={profile.id} onNotify={showToast} />
          )}

          {activeSection === 'notifications' && (
            <NotificationsView
              items={notifications}
              loading={loadingNotifications}
              error={notificationsError}
              onMarkRead={handleMarkRead}
              onMarkAllRead={handleMarkAllRead}
              onRetry={() => void fetchNotifications()}
            />
          )}

          {activeSection === 'profile' && (
            <ProfileView
              profile={profile}
              onUpdate={handleUpdateProfile}
              onDeleteRequest={handleDeleteRequest}
              onSignOut={handleSignOut}
            />
          )}

          {activeSection === 'admin' && profile.platformRole === 'platform_admin' && (
            <AdminView currentUserId={profile.id} onNotify={showToast} />
          )}
        </>
      )}

      <CreateGroupModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(groupId, joinCode) => {
          setCreateOpen(false);
          refreshWorkspace();
          handleOpenGroup(groupId);
          showToast(`Group created. Join code: ${joinCode}`);
        }}
      />

      <JoinGroupModal
        open={joinOpen}
        initialInviteToken={urlInviteToken}
        onClose={() => {
          setJoinOpen(false);
          setUrlInviteToken(null);
        }}
        onJoined={(groupId, groupName, alreadyMember) => {
          setJoinOpen(false);
          setUrlInviteToken(null);
          refreshWorkspace();
          handleOpenGroup(groupId);
          showToast(
            alreadyMember ? `You are already a member of ${groupName}.` : `Joined ${groupName}.`,
          );
        }}
      />

      <Toast
        message={toast?.message ?? null}
        tone={toast?.tone}
        onDismiss={() => setToast(null)}
      />
    </AppShell>
  );
}
