'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  Award,
  BookOpen,
  CircleHelp,
  ClipboardList,
  CreditCard,
  Flag,
  Gauge,
  LogOut,
  Menu,
  Moon,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  Trophy,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import type { AdminSession } from '@/lib/admin-auth';

type RailItem = { href: string; label: string; icon: any; permission?: string };

const RAIL_ITEMS: RailItem[] = [
  { href: '/admin', label: 'Dashboard', icon: Gauge, permission: 'dashboard:read' },
  { href: '/admin/users', label: 'Users', icon: Users, permission: 'users:read' },
  { href: '/admin/quizzes', label: 'Quizzes', icon: BookOpen, permission: 'quizzes:read' },
  { href: '/admin/notifications', label: 'Notifications', icon: Bell, permission: 'notifications:read' },
  { href: '/admin/analytics', label: 'Analytics', icon: BarChart3, permission: 'analytics:read' },
  { href: '/admin/ai', label: 'AI management', icon: Gauge, permission: 'ai:read' },
  { href: '/admin/gamification', label: 'Gamification', icon: Trophy, permission: 'gamification:read' },
  { href: '/admin/leaderboard', label: 'Leaderboards', icon: Award, permission: 'analytics:read' },
  { href: '/admin/subscriptions', label: 'Subscriptions', icon: CreditCard, permission: 'subscriptions:read' },
  { href: '/admin/feature-flags', label: 'Feature flags', icon: Flag, permission: 'feature_flags:read' },
  { href: '/admin/support', label: 'Support', icon: CircleHelp, permission: 'support:read' },
  { href: '/admin/app-status', label: 'App status', icon: Wrench, permission: 'settings:write' },
  { href: '/admin/system', label: 'System health', icon: Gauge, permission: 'settings:read' },
  { href: '/admin/roles', label: 'Roles', icon: ShieldCheck, permission: 'settings:read' },
  { href: '/admin/settings', label: 'Settings', icon: Settings, permission: 'settings:read' },
  { href: '/admin/audit-logs', label: 'Audit logs', icon: ClipboardList, permission: 'audit:read' },
];

const PILLS = [
  { href: '/admin', label: 'Overview' },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/quizzes', label: 'Learning' },
  { href: '/admin/analytics', label: 'Engagement' },
  { href: '/admin/reports', label: 'Reports' },
];

function hasPermission(session: AdminSession, permission?: string) {
  if (!permission) return true;
  if (session.role === 'super_admin' || session.permissions.includes('*')) return true;
  return session.permissions.some(
    (item) => item === permission || item === '*' || permission.startsWith(item.replace('*', '')),
  );
}

export function AdminShell({ session, children }: { session: AdminSession; children: React.ReactNode }) {
  const pathname = usePathname();
  const [dark, setDark] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem('quizforge_admin_theme');
    const isDark = stored === 'dark' || (!stored && window.matchMedia('(prefers-color-scheme: dark)').matches);
    setDark(isDark);
    document.documentElement.classList.toggle('dark', isDark);
  }, []);

  function toggleTheme() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    localStorage.setItem('quizforge_admin_theme', next ? 'dark' : 'light');
  }

  async function logout() {
    await fetch('/api/admin/logout', { method: 'POST' });
    window.location.href = '/login';
  }

  const visibleRail = RAIL_ITEMS.filter((item) => hasPermission(session, item.permission));

  return (
    <div className="finexy-root">
      <aside className={`finexy-rail ${mobileOpen ? 'finexy-rail-open' : ''}`} aria-label="Main navigation">
        <div className="finexy-rail-head">
          <Link href="/admin" className="finexy-logo" aria-label="QuizForge dashboard">Q</Link>
          <button onClick={toggleTheme} className="finexy-icon-btn" aria-label="Toggle theme" title="Toggle theme">
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button className="finexy-icon-btn md:hidden" onClick={() => setMobileOpen(false)} aria-label="Close menu">
            <X size={18} />
          </button>
        </div>
        <nav className="finexy-rail-nav">
          {visibleRail.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`finexy-rail-item ${active ? 'finexy-rail-item-active' : ''}`}
                aria-label={item.label}
                title={item.label}
                onClick={() => setMobileOpen(false)}
              >
                <Icon size={19} />
              </Link>
            );
          })}
        </nav>
        <div className="finexy-rail-foot">
          <button className="finexy-icon-btn" aria-label="Help" title="Help">
            <CircleHelp size={18} />
          </button>
          <button onClick={logout} className="finexy-icon-btn" aria-label="Sign out" title="Sign out">
            <LogOut size={18} />
          </button>
        </div>
      </aside>

      {mobileOpen ? <button className="finexy-backdrop" aria-label="Close menu" onClick={() => setMobileOpen(false)} /> : null}

      <div className="finexy-main">
        <header className="finexy-topbar">
          <div className="finexy-topbar-left">
            <button className="finexy-icon-btn md:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu">
              <Menu size={18} />
            </button>
            <Link href="/admin" className="finexy-brand">
              <span className="finexy-brand-mark">Q</span>
              <span>QuizForge</span>
            </Link>
          </div>

          <nav className="finexy-pill-nav" aria-label="Primary">
            {PILLS.map((pill) => {
              const active = pathname === pill.href || pathname.startsWith(`${pill.href}/`);
              return (
                <Link key={pill.href} href={pill.href} className={`finexy-pill ${active ? 'finexy-pill-active' : ''}`}>
                  {pill.label}
                </Link>
              );
            })}
          </nav>

          <div className="finexy-topbar-right">
            <div className="finexy-search">
              <Search size={16} />
              <input placeholder="Search..." aria-label="Search" />
            </div>
            <button className="finexy-icon-btn" aria-label="Notifications">
              <Bell size={18} />
            </button>
            <button className="finexy-icon-btn" aria-label="Help">
              <CircleHelp size={18} />
            </button>
            <div className="finexy-user">
              <button className="finexy-avatar" onClick={() => setMenuOpen((v) => !v)} aria-label="Admin menu" aria-expanded={menuOpen}>
                A
              </button>
              {menuOpen ? (
                <div className="finexy-user-menu">
                  <p className="finexy-user-name">Admin</p>
                  <p className="finexy-user-email">{session.email}</p>
                  <button onClick={logout} className="finexy-menu-item">Sign out</button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <main className="finexy-content">{children}</main>
      </div>
    </div>
  );
}
