import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { Activity, Flag, Gauge, ListChecks, Settings, Trophy, Users } from 'lucide-react';
import { TopBar } from '../../components/TopBar';
import { useSession } from '../../lib/session';
import Overview from './Overview';
import RoundsList from './RoundsList';
import RoundControl from './RoundControl';
import Submissions from './Submissions';
import ProblemDetail from './ProblemDetail';
import AdminLeaderboard from './AdminLeaderboard';
import Teams from './Teams';
import SettingsPage from './SettingsPage';

export default function AdminApp() {
  const { user } = useSession();
  const staff = user?.role !== 'evaluator';
  const links = [
    { to: '/admin', label: 'Overview', icon: Gauge, end: true },
    { to: '/admin/rounds', label: 'Rounds', icon: Flag },
    { to: '/admin/submissions', label: 'Submissions', icon: Activity },
    { to: '/admin/leaderboard', label: 'Leaderboard', icon: Trophy },
    { to: '/admin/teams', label: 'Teams', icon: Users },
    ...(staff ? [{ to: '/admin/settings', label: 'Settings', icon: Settings }] : []),
  ];
  return (
    <div className="admin">
      <TopBar crumb="Control" right={<span className="xs muted">{user?.role}</span>} />
      <div className="admin-body">
        <nav className="side" aria-label="Organiser sections">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => (isActive ? 'active' : '')}>
              <l.icon /> {l.label}
            </NavLink>
          ))}
          <div className="side-foot xs muted"><ListChecks width={13} height={13} /> Event-day checklist in docs/EVENT_DAY_CHECKLIST.md</div>
        </nav>
        <main className="admin-main">
          <Routes>
            <Route index element={<Overview />} />
            <Route path="rounds" element={<RoundsList />} />
            <Route path="rounds/:key" element={<RoundControl />} />
            <Route path="problems/:id" element={<ProblemDetail />} />
            <Route path="submissions" element={<Submissions />} />
            <Route path="leaderboard" element={<AdminLeaderboard />} />
            <Route path="teams" element={<Teams />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
          </Routes>
        </main>
      </div>
    </div>
  );
}
