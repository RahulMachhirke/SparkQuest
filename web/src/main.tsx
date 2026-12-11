import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans/700.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/600.css';
import '@fontsource/ibm-plex-sans-devanagari/500.css';
import './styles/app.css';
import { SessionProvider } from './lib/session';
import { ConfirmProvider, Loading, ToastProvider } from './components/ui';
import Landing from './pages/Landing';
import Login from './pages/Login';
import { RequireRole } from './components/Guards';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const RoundPage = lazy(() => import('./pages/RoundPage'));
const LeaderboardPage = lazy(() => import('./pages/LeaderboardPage'));
const AdminApp = lazy(() => import('./pages/admin/AdminApp'));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <ToastProvider>
          <ConfirmProvider>
            <Suspense fallback={<Loading />}>
              <Routes>
                <Route path="/" element={<Landing />} />
                <Route path="/login" element={<Login />} />
                <Route path="/app" element={<RequireRole roles={['participant']}><Dashboard /></RequireRole>} />
                <Route path="/app/round/:key" element={<RequireRole roles={['participant']}><RoundPage /></RequireRole>} />
                <Route path="/app/leaderboard" element={<RequireRole roles={['participant']}><LeaderboardPage /></RequireRole>} />
                <Route path="/admin/*" element={<RequireRole roles={['admin', 'organiser', 'evaluator']}><AdminApp /></RequireRole>} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </ConfirmProvider>
        </ToastProvider>
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
);
