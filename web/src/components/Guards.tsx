import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useSession, type Me } from '../lib/session';
import { Loading } from './ui';

export function RequireRole({ roles, children }: { roles: Me['role'][]; children: ReactNode }) {
  const { user, ready } = useSession();
  const loc = useLocation();
  if (!ready) return <Loading />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  if (!roles.includes(user.role)) return <Navigate to={user.role === 'participant' ? '/app' : '/admin'} replace />;
  return <>{children}</>;
}
