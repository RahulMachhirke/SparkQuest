import { NavLink, Navigate, Route, Routes } from 'react-router';
import { Activity, Flag, Gauge, Settings, Trophy, Users } from 'lucide-react';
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
  const staff = user?.role === 'admin';
  const links = [
    { to: '/admin', label: 'Overview', icon: Gauge, end: true, tip: 'See the state of the whole event at a glance' },
    { to: '/admin/rounds', label: 'Rounds', icon: Flag, tip: 'Set up, start, pause and end each round, and upload quiz questions' },
    { to: '/admin/submissions', label: 'Submissions', icon: Activity, tip: 'See the code teams sent in coding rounds and how it was judged' },
    { to: '/admin/leaderboard', label: 'Leaderboard', icon: Trophy, tip: 'See the scores of each round and change them by hand' },
    { to: '/admin/teams', label: 'Teams', icon: Users, tip: 'Add and verify teams, and give them passwords' },
    ...(staff ? [{ to: '/admin/settings', label: 'Settings', icon: Settings, tip: 'Event name, fees, prizes and other event-wide choices' }] : []),
  ];
  return (
    <div className="admin">
      <TopBar crumb="Control" right={<span className="xs muted">{user?.role}</span>} />
      <div className="admin-body">
        <nav className="side" aria-label="Organiser sections">
          {links.map((l) => (
            <NavLink key={l.to} data-tip={l.tip} to={l.to} end={l.end} className={({ isActive }) => (isActive ? 'active' : '')}>
              <l.icon /> {l.label}
            </NavLink>
          ))}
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
