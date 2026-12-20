import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router';
import { LogOut, Moon, Sun, WifiOff } from 'lucide-react';
import { useSession } from '../lib/session';
import { useConnection } from '../lib/live';
import { useTheme } from '../lib/theme';

export function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const label = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  return (
    <button className="btn ghost icon theme-toggle" onClick={toggle} data-tip={label} aria-label={label}>
      {theme === 'dark' ? <Sun /> : <Moon />}
    </button>
  );
}

export function Brand({ crumb, to = '/' }: { crumb?: string; to?: string }) {
  return (
    <Link to={to} className="brand" aria-label="ANVAY home">
      <span>ANVAY</span>
      {crumb ? (
        <>
          <span className="slash" aria-hidden>/</span>
          <span className="crumb">{crumb}</span>
        </>
      ) : (
        <span className="deva" lang="sa">अन्वय</span>
      )}
    </Link>
  );
}

export function ConnectionNote() {
  const c = useConnection();
  if (c === 'live') return null;
  return (
    <span className="status warn small" title="Live updates paused. Pages still refresh periodically.">
      {c === 'offline' ? <><WifiOff width={14} height={14} /> Offline</> : 'Reconnecting…'}
    </span>
  );
}

export function TopBar({ crumb, nav, right }: { crumb?: string; nav?: { to: string; label: string; end?: boolean }[]; right?: ReactNode }) {
  const { user, team, logout } = useSession();
  return (
    <header className="topbar">
      <Brand crumb={crumb} to={user ? (user.role === 'participant' ? '/app' : '/admin') : '/'} />
      {nav && (
        <nav className="navlinks" aria-label="Primary">
          {nav.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
              {n.label}
            </NavLink>
          ))}
        </nav>
      )}
      <div className="spacer" />
      {right}
      <ConnectionNote />
      <ThemeToggle />
      {user && (
        <div className="row small">
          {/* One login per team: the team account's display name is the team name, so show it once. */}
          <span className="muted nowrap">{team ? <><span className="mono">{team.code}</span> · {team.name}{user.displayName !== team.name ? ` · ${user.displayName}` : ''}</> : user.displayName}</span>
          <button className="btn ghost sm" onClick={() => logout().then(() => (location.href = '/login'))} data-tip="Sign out" aria-label="Sign out">
            <LogOut /> <span className="sr-only">Sign out</span>
          </button>
        </div>
      )}
    </header>
  );
}
