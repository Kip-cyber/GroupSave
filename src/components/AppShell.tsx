import type { ReactNode } from 'react';
import {
  Bell,
  Home,
  MessageSquare,
  ReceiptText,
  Shield,
  User,
  Users,
} from 'lucide-react';
import type { ProfileDto } from '../shared/format.ts';
import type { NavSection } from './DashboardView.tsx';
import { BrandMark } from './ui/BrandMark.tsx';

interface AppShellProps {
  profile: ProfileDto;
  activeSection: NavSection;
  unreadCount: number;
  onSelect: (section: NavSection) => void;
  children: ReactNode;
}

export function AppShell({
  profile,
  activeSection,
  unreadCount,
  onSelect,
  children,
}: AppShellProps) {
  const isAdmin = profile.platformRole === 'platform_admin';

  const desktopNav: Array<{
    id: NavSection;
    label: string;
    icon: typeof Home;
    badge?: number;
  }> = [
    { id: 'dashboard', label: 'Dashboard', icon: Home },
    { id: 'groups', label: 'My Groups', icon: Users },
    { id: 'transactions', label: 'Transactions', icon: ReceiptText },
    { id: 'community', label: 'Community', icon: MessageSquare },
    {
      id: 'notifications',
      label: 'Notifications',
      icon: Bell,
      badge: unreadCount > 0 ? unreadCount : undefined,
    },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  if (isAdmin) {
    desktopNav.push({ id: 'admin', label: 'Administration', icon: Shield });
  }

  const mobileTabs: Array<{
    id: NavSection;
    label: string;
    icon: typeof Home;
  }> = [
    { id: 'dashboard', label: 'Home', icon: Home },
    { id: 'groups', label: 'Groups', icon: Users },
    { id: 'transactions', label: 'Payments', icon: ReceiptText },
    { id: 'community', label: 'Community', icon: MessageSquare },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  const sectionTitle =
    desktopNav.find((item) => item.id === activeSection)?.label ?? 'GroupSave';

  return (
    <div className="min-h-screen bg-canvas text-ink flex">
      {/* Desktop Sidebar (256px) */}
      <aside className="hidden md:flex md:flex-col md:w-64 md:fixed md:inset-y-0 md:left-0 bg-surface border-r border-line z-30">
        <div className="h-16 px-6 flex items-center gap-2.5 border-b border-line shrink-0">
          <BrandMark size={26} />
          <span
            className="text-lg font-bold tracking-tight text-ink whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            GroupSave
          </span>
        </div>

        <nav aria-label="Primary navigation" className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {desktopNav.map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={`w-full min-h-[42px] px-3.5 rounded-lg flex items-center justify-between gap-3 text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-forest-50 text-forest-900'
                    : 'text-ink-secondary hover:text-ink hover:bg-canvas'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-[18px] h-[18px] shrink-0" strokeWidth={active ? 2.2 : 1.8} />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span className="font-mono text-xs font-semibold text-forest-900 tabular-nums">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-line">
          <button
            type="button"
            onClick={() => onSelect('profile')}
            className="w-full text-left flex items-center gap-3 rounded-lg p-2 hover:bg-canvas transition-colors"
          >
            {profile.avatarUrl ? (
              <img
                src={profile.avatarUrl}
                alt={profile.fullName}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-full object-cover border border-line shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-full bg-forest-900 text-white flex items-center justify-center text-xs font-semibold shrink-0">
                {profile.fullName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink truncate">{profile.fullName}</p>
              <p className="text-xs text-ink-muted truncate">{profile.email}</p>
            </div>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col md:pl-64 min-w-0">
        {/* Compact Mobile Top Bar (52px) */}
        <header className="md:hidden sticky top-0 z-30 h-[52px] px-4 bg-surface/95 backdrop-blur-sm border-b border-line flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <BrandMark size={24} />
            <span className="text-base font-semibold text-ink truncate">{sectionTitle}</span>
          </div>
          <button
            type="button"
            onClick={() => onSelect('notifications')}
            aria-label="Notifications"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center relative text-ink-secondary hover:text-ink"
          >
            <Bell className="w-5 h-5" />
            {unreadCount > 0 && (
              <span className="font-mono text-[10px] font-bold text-white bg-forest-900 rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center absolute top-1.5 right-1">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-24 md:pb-12">
          {children}
        </main>

        {/* Mobile Bottom Tab Bar (60px) — Combined sticky height 112px <= 15% of 812px */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-[60px] bg-surface/95 backdrop-blur-sm border-t border-line grid grid-cols-5 items-center"
        >
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelect(tab.id)}
                className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  active ? 'text-forest-900' : 'text-ink-muted'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={active ? 2.3 : 1.7} />
                <span className="text-[10px] font-medium tracking-tight leading-none">
                  {tab.label}
                </span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
