import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  Activity,
  FolderDown,
  LayoutDashboard,
  Menu,
  Settings,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react';
import { cn } from '../../lib/cn';
import { useLibrary } from '../../context/LibraryContext';
import { Logo, LogoMark } from '../Logo';
import { KickGlyph, YouTubeGlyph } from '../PlatformIcon';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon | 'youtube' | 'kick';
  badge?: number;
}

interface NavSection {
  title: string;
  items: NavItem[];
}

function NavIcon({ icon, className }: { icon: NavItem['icon']; className?: string }) {
  if (icon === 'youtube') return <YouTubeGlyph className={cn('h-[18px] w-[18px]', className)} />;
  if (icon === 'kick') return <KickGlyph className={cn('h-[16px] w-[16px]', className)} />;
  const Icon = icon;
  return <Icon className={cn('h-[18px] w-[18px]', className)} />;
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { clips, activeJobs, status, statusError } = useLibrary();

  const sections: NavSection[] = [
    {
      title: 'Studio',
      items: [
        { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { to: '/youtube', label: 'YouTube clipper', icon: 'youtube' },
        { to: '/kick', label: 'Kick clipper', icon: 'kick' },
      ],
    },
    {
      title: 'Workspace',
      items: [
        { to: '/import', label: 'Import media', icon: Upload },
        { to: '/exports', label: 'Exports', icon: FolderDown, badge: activeJobs.length || clips.length },
        { to: '/settings', label: 'Settings', icon: Settings },
      ],
    },
  ];

  const tools = [
    { label: 'FFmpeg', ok: Boolean(status?.ffmpeg.available) },
    { label: 'yt-dlp', ok: Boolean(status?.ytdlp.available) },
    { label: 'Storage', ok: Boolean(status?.storage.writable) },
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center px-5">
        <NavLink to="/" onClick={onNavigate} aria-label="ClipForge home">
          <Logo />
        </NavLink>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 pb-4 pt-2" aria-label="Primary">
        {sections.map((section) => (
          <div key={section.title} className="mb-6">
            <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-ink-400">
              {section.title}
            </p>
            <ul className="space-y-1">
              {section.items.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition duration-150',
                        isActive
                          ? 'bg-gradient-to-r from-brand-500/20 to-transparent text-white'
                          : 'text-ink-300 hover:bg-white/[0.05] hover:text-ink-100',
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {isActive ? (
                          <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-brand-400" />
                        ) : null}
                        <NavIcon
                          icon={item.icon}
                          className={item.icon === 'youtube' ? 'text-[#ff5b5b]' : item.icon === 'kick' ? 'text-[#53fc18]' : undefined}
                        />
                        <span className="flex-1 truncate">{item.label}</span>
                        {item.badge ? (
                          <span
                            className={cn(
                              'min-w-[22px] rounded-full px-1.5 py-0.5 text-center text-[11px] font-semibold leading-none',
                              activeJobs.length > 0
                                ? 'bg-brand-500/25 text-brand-100'
                                : 'bg-white/[0.07] text-ink-300',
                            )}
                          >
                            {activeJobs.length > 0 ? `${activeJobs.length} live` : item.badge}
                          </span>
                        ) : null}
                      </>
                    )}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-white/[0.06] p-4">
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3.5">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-xs font-semibold text-ink-200">
              <Activity className="h-3.5 w-3.5 text-brand-300" />
              Server status
            </span>
            <span
              className={cn(
                'status-dot',
                statusError
                  ? 'bg-rose-400'
                  : status?.ok
                    ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]'
                    : 'bg-amber-400',
              )}
            />
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {tools.map((tool) => (
              <span
                key={tool.label}
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold',
                  tool.ok ? 'bg-emerald-500/10 text-emerald-300' : 'bg-rose-500/10 text-rose-300',
                )}
              >
                <span className={cn('h-1.5 w-1.5 rounded-full', tool.ok ? 'bg-emerald-400' : 'bg-rose-400')} />
                {tool.label}
              </span>
            ))}
          </div>
          <p className="mt-2.5 text-[11px] text-ink-400">
            {statusError ? 'API unreachable' : status ? `ClipForge v${status.version} · ${status.env}` : 'Checking…'}
          </p>
        </div>
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [drawerOpen]);

  return (
    <div className="min-h-screen">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[252px] border-r border-white/[0.06] bg-ink-950/80 backdrop-blur-xl lg:block">
        <SidebarContent />
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-white/[0.06] bg-ink-950/85 px-4 backdrop-blur-xl lg:hidden">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="Open navigation menu"
          className="grid h-9 w-9 place-items-center rounded-xl border border-white/10 bg-white/[0.04] text-ink-200 transition hover:bg-white/[0.08] hover:text-white"
        >
          <Menu className="h-5 w-5" />
        </button>
        <NavLink to="/" aria-label="ClipForge home">
          <Logo compact />
        </NavLink>
        <NavLink
          to="/dashboard"
          aria-label="Open dashboard"
          className="grid h-9 w-9 place-items-center rounded-xl border border-white/10 bg-white/[0.04]"
        >
          <LogoMark className="h-5 w-5" />
        </NavLink>
      </header>

      {/* Mobile drawer */}
      {drawerOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div
            className="absolute inset-0 animate-fade-in bg-black/70 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="absolute inset-y-0 left-0 w-[286px] max-w-[86vw] animate-fade-in border-r border-white/10 bg-ink-950 shadow-panel">
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close navigation menu"
              className="absolute right-3 top-4 z-10 grid h-9 w-9 place-items-center rounded-xl text-ink-300 transition hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
            <SidebarContent onNavigate={() => setDrawerOpen(false)} />
          </div>
        </div>
      ) : null}

      {/* Main content */}
      <div className="lg:pl-[252px]">
        <main className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
