import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { useSession } from '../../lib/session';
import { Dialog, ErrorState, Loading, useConfirm, useToast } from '../../components/ui';
import { ago, statusClass } from '../../lib/format';

export default function Teams() {
  const toast = useToast();
  const confirm = useConfirm();
  const { user } = useSession();
  const staff = user?.role !== 'evaluator';
  const { data, error, loading, reload } = useResource<any[]>('/api/admin/teams', { topics: (t) => t === 'staff', pollMs: 20000 });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [creds, setCreds] = useState<any[] | null>(null);

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;
  const teams = data!;

  const setStatus = async (t: any, status: string) => {
    if (status === 'rejected' || status === 'withdrawn') {
      const c = await confirm({ title: `Mark ${t.name} as ${status}?`, body: 'The team will not be entered into rounds. Existing scores stay in the record.', confirm: `Mark ${status}`, danger: true });
      if (!c.ok) return;
    }
    try {
      await api.patch(`/api/admin/teams/${t.id}`, { status });
      toast(`${t.code} ${status}`, 'ok');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const issue = async (resetExisting: boolean) => {
    const ids = [...sel];
    const c = await confirm({
      title: `Issue credentials for ${ids.length} team${ids.length === 1 ? '' : 's'}?`,
      body: resetExisting ? 'Existing passwords are replaced and all their sessions end. Passwords are shown once; print or copy them now.' : 'Only members without a password get one. Passwords are shown once; print or copy them now.',
      confirm: 'Issue',
      danger: resetExisting,
    });
    if (!c.ok) return;
    try {
      setCreds(await api.post('/api/admin/teams/credentials', { teamIds: ids, resetExisting }));
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const counts: Record<string, number> = {};
  for (const t of teams) counts[t.status] = (counts[t.status] ?? 0) + 1;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0, alignItems: 'center' }}>
        <div>
          <h1>Teams</h1>
          <p className="sub">{teams.length} registered · {counts.verified ?? 0} verified · {counts.registered ?? 0} awaiting verification</p>
        </div>
        <span className="spacer" />
        {staff && (
          <div className="row">
            <button className="btn" disabled={!sel.size} onClick={() => issue(false)}><KeyRound /> Issue missing passwords</button>
            <button className="btn danger" disabled={!sel.size} onClick={() => issue(true)}>Reset passwords</button>
          </div>
        )}
      </div>
      <section className="panel">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                {staff && <th style={{ width: 32 }}><input type="checkbox" aria-label="Select all" checked={sel.size === teams.length && teams.length > 0} onChange={(e) => setSel(e.target.checked ? new Set(teams.map((t) => t.id)) : new Set())} /></th>}
                <th>Code</th><th>Team</th><th>College</th><th>Members</th><th>Fee</th><th>Status</th><th>Online</th>{staff && <th />}
              </tr>
            </thead>
            <tbody>
              {teams.map((t) => (
                <tr key={t.id}>
                  {staff && <td><input type="checkbox" aria-label={`Select ${t.name}`} checked={sel.has(t.id)} onChange={() => toggle(t.id)} /></td>}
                  <td className="mono">{t.code}</td>
                  <td><strong>{t.name}</strong></td>
                  <td className="small">{t.college}{t.isHostCollege && <span className="xs muted"> · host</span>}</td>
                  <td className="small">{t.members.map((m: any) => <div key={m.id}>{m.name} <span className="mono xs muted">{m.username}{m.hasCredentials ? '' : ' · no password'}</span></div>)}</td>
                  <td className="small mono">₹{t.feeAmount} {t.feePaid ? <span className="status ok">paid</span> : <span className="status warn">due</span>}</td>
                  <td><span className={`status ${statusClass(t.status)}`}>{t.status}</span></td>
                  <td className="small">{t.activeSessions ? <span className="status ok">{t.activeSessions} session{t.activeSessions === 1 ? '' : 's'}</span> : <span className="muted xs">{t.lastSeenAt ? ago(t.lastSeenAt) : 'never'}</span>}</td>
                  {staff && (
                    <td className="right">
                      <select className="select sm" style={{ width: 120 }} value={t.status} onChange={(e) => setStatus(t, e.target.value)} aria-label={`Status of ${t.name}`}>
                        <option value="registered">Registered</option>
                        <option value="verified">Verified</option>
                        <option value="rejected">Rejected</option>
                        <option value="withdrawn">Withdrawn</option>
                      </select>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {creds && (
        <Dialog title="Credentials — shown once" wide onClose={() => setCreds(null)} footer={<><button className="btn" onClick={() => window.print()}>Print</button><button className="btn primary" onClick={() => setCreds(null)}>I have saved these</button></>}>
          <div className="stack">
            <p className="small muted">These passwords are not stored in readable form. Close this only after printing or copying them.</p>
            <table className="table">
              <thead><tr><th>Team</th><th>Member</th><th>Username</th><th>Password</th></tr></thead>
              <tbody>
                {creds.flatMap((t) => t.members.length ? t.members.map((m: any, i: number) => (
                  <tr key={t.teamCode + m.username}><td className="mono">{i === 0 ? `${t.teamCode} ${t.teamName}` : ''}</td><td>{m.name}</td><td className="mono">{m.username}</td><td className="mono">{m.password}</td></tr>
                )) : [<tr key={t.teamCode}><td className="mono">{t.teamCode} {t.teamName}</td><td colSpan={3} className="muted small">All members already had passwords.</td></tr>])}
              </tbody>
            </table>
          </div>
        </Dialog>
      )}
    </div>
  );
}
