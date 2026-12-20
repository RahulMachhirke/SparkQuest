import { useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { useSession } from '../../lib/session';
import { Banner, ErrorState, Loading, useConfirm, useToast } from '../../components/ui';
import { LANG_LABEL, ago, time, verdictClass, verdictText } from '../../lib/format';

export default function Submissions() {
  const [round, setRound] = useState('r2');
  const [status, setStatus] = useState('');
  const [kind, setKind] = useState('submit');
  const [open, setOpen] = useState<string | null>(null);
  const toast = useToast();
  const { user } = useSession();
  const staff = user?.role === 'admin';
  const qs = new URLSearchParams({ ...(round ? { round } : {}), ...(status ? { status } : {}), ...(kind ? { kind } : {}) }).toString();
  const { data, error, loading, reload } = useResource<any[]>(`/api/admin/submissions?${qs}`, { topics: (t) => t === 'staff', pollMs: 10000 });
  const queue = useResource<any>('/api/admin/queue', { topics: (t) => t === 'staff', pollMs: 10000 });

  const requeueFailed = async () => {
    try {
      const r = await api.post('/api/admin/queue/requeue-failed', { round: round || undefined });
      toast(`${r.requeued} submission(s) requeued`, 'ok');
      void reload();
      void queue.reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };

  const q = queue.data;
  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="page-head" style={{ marginBottom: 0 }}><div><h1>Submissions</h1><p className="sub">Every run and submission, with evaluation status. Click a row for full details.</p></div></div>
      {q && (
        <section className="kpis">
          <div><span className="xs muted">Queued</span><strong className="num">{q.pending}</strong></div>
          <div><span className="xs muted">Evaluating</span><strong className="num">{q.processing}</strong></div>
          <div><span className="xs muted">Failed (infrastructure)</span><strong className={`num ${q.failed ? 'err-text' : ''}`}>{q.failed}</strong>{staff && q.failed > 0 && <button data-tip="Judge all failed submissions again" className="btn sm" onClick={requeueFailed}><RefreshCw /> Requeue failed</button>}</div>
          <div><span className="xs muted">Judge0</span><strong>{q.judge.ok ? 'Healthy' : 'Unavailable'}</strong><span className="xs muted">{q.judge.mode}{q.judge.error ? ` · ${q.judge.error}` : ''}</span></div>
        </section>
      )}
      {q?.failed?.length > 0 && <Banner kind="warn">Failed evaluations are not wrong answers. They stay pending on the leaderboard until requeued or manually evaluated.</Banner>}
      <section className="panel">
        <div className="panel-head">
          <select className="select sm" style={{ width: 160 }} value={round} onChange={(e) => setRound(e.target.value)} aria-label="Round">
            <option value="">All rounds</option>
            <option value="r2">Round 2 · Bug Hunt</option>
            <option value="r3">Round 3 · Blind Coding</option>
            <option value="r5">Round 5 · Relay</option>
            <option value="tiebreak">Algorithm Sprint</option>
          </select>
          <select className="select sm" style={{ width: 130 }} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type">
            <option value="">Runs and submits</option>
            <option value="submit">Submissions</option>
            <option value="run">Runs</option>
          </select>
          <select className="select sm" style={{ width: 150 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
            <option value="">Any status</option>
            <option value="queued">Queued</option>
            <option value="running">Running</option>
            <option value="completed">Completed</option>
            <option value="infra_error">Infrastructure error</option>
            <option value="invalidated">Invalidated</option>
          </select>
          <span className="spacer" />
          <span className="xs muted">{data?.length ?? 0} shown</span>
        </div>
        {loading && !data ? <Loading /> : error && !data ? <ErrorState error={error} onRetry={reload} /> : data!.length === 0 ? <p className="empty">No submissions match these filters.</p> : (
          <div className="table-wrap" style={{ maxHeight: 560 }}>
            <table className="table">
              <thead><tr><th>Time</th><th>Team</th><th>Problem</th><th>Type</th><th>Lang</th><th>Verdict</th><th className="num">Tests</th><th className="num">Score</th><th>Job</th></tr></thead>
              <tbody>
                {data!.map((s) => (
                  <tr key={s.id} className={`clickable ${open === s.id ? 'selected' : ''}`} onClick={() => setOpen(s.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpen(s.id)}>
                    <td className="mono">{time(s.submittedAt)}</td>
                    <td><span className="mono xs muted">{s.teamCode}</span> {s.teamName}</td>
                    <td>{s.problemTitle}</td>
                    <td>{s.kind}</td>
                    <td>{LANG_LABEL[s.language]}</td>
                    <td className={`verdict ${verdictClass(s.status, s.verdict)}`}>{s.manualOverride ? 'Manual' : verdictText(s.status, s.verdict)}</td>
                    <td className="num mono">{s.total != null ? `${s.passed}/${s.total}` : ''}</td>
                    <td className="num mono">{s.score != null ? Number(s.score) : ''}</td>
                    <td className="xs muted">{s.jobStatus}{s.attempts > 1 ? ` · ${s.attempts} tries` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {open && <SubmissionDrawer id={open} onClose={() => setOpen(null)} onChanged={() => { void reload(); void queue.reload(); }} staff={staff} />}
    </div>
  );
}

function SubmissionDrawer({ id, onClose, onChanged, staff }: { id: string; onClose: () => void; onChanged: () => void; staff: boolean }) {
  const { data: s, loading, reload } = useResource<any>(`/api/admin/submissions/${id}`, { topics: (t) => t === 'staff' });
  const confirm = useConfirm();
  const toast = useToast();
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast(ok, 'ok');
      void reload();
      onChanged();
    } catch (e) {
      toast(errorMessage(e), 'err');
    }
  };
  const requeue = async () => {
    const c = await confirm({ title: 'Requeue evaluation?', body: 'Existing test results are discarded and the submission is evaluated again with the same source code.', confirm: 'Requeue', requireReason: true });
    if (c.ok) await run(() => api.post(`/api/admin/submissions/${id}/requeue`, { reason: c.reason }), 'Requeued');
  };
  const invalidate = async () => {
    const c = await confirm({ title: 'Invalidate submission?', body: 'It will no longer count towards the team’s score. This is recorded in the audit log.', confirm: 'Invalidate', danger: true, requireReason: true });
    if (c.ok) await run(() => api.post(`/api/admin/submissions/${id}/invalidate`, { reason: c.reason }), 'Invalidated');
  };
  const manual = async () => {
    const score = prompt(`Emergency manual score (0–100) for ${s.teamCode} · ${s.problemTitle}`);
    if (score == null) return;
    const c = await confirm({ title: `Record manual score ${score}?`, body: 'Use only when Judge0 cannot evaluate in time. The score is labelled as manual, never as a Judge0 result.', confirm: 'Record score', requireReason: true, reasonLabel: 'How was it evaluated? (at least 10 characters)' });
    if (c.ok) await run(() => api.post(`/api/admin/submissions/${id}/manual-verdict`, { score: Number(score), reason: c.reason }), 'Manual score recorded');
  };
  return (
    <div className="drawer" role="dialog" aria-label="Submission details">
      <div className="drawer-head">
        <div>
          <h2>{s ? `${s.teamCode} · ${s.problemTitle}` : 'Submission'}</h2>
          {s && <p className="xs muted">{s.kind} · {LANG_LABEL[s.language]} · v{s.problemVersion} · {time(s.submittedAt)} by {s.author ?? 'system'} · <span className="mono">{s.sourceSha256.slice(0, 12)}</span></p>}
        </div>
        <span className="spacer" />
        <button data-tip="Close these details" className="btn ghost icon" onClick={onClose} aria-label="Close"><X /></button>
      </div>
      {loading && !s ? <Loading /> : s && (
        <div className="drawer-body stack">
          <div className="row-3">
            <span className={`verdict ${verdictClass(s.status, s.verdict)}`}>{s.manualOverride ? 'Manual evaluation' : verdictText(s.status, s.verdict)}</span>
            {s.score != null && <span>Score <strong className="num">{Number(s.score)}</strong></span>}
            {s.job && <span className="xs muted">Job {s.job.status} · attempts {s.job.attempts}{s.job.last_error ? ` · ${s.job.last_error}` : ''} · updated {ago(s.job.updated_at)}</span>}
          </div>
          {staff && (
            <div className="row">
              <button data-tip="Judge this code again" className="btn sm" onClick={requeue} disabled={s.status === 'invalidated'}>Requeue</button>
              {s.kind === 'submit' && <button data-tip="Give this submission a score yourself" className="btn sm" onClick={manual}>Manual score</button>}
              <button data-tip="Stop this submission from counting" className="btn sm danger" onClick={invalidate} disabled={s.status === 'invalidated'}>Invalidate</button>
            </div>
          )}
          {s.invalidatedReason && <Banner kind="warn">Invalidated: {s.invalidatedReason}</Banner>}
          {s.compileOutput && <div><p className="xs muted">Compiler output</p><pre className="block err-block">{s.compileOutput}</pre></div>}
          <div><p className="xs muted">Source</p><pre className="block" style={{ maxHeight: 280 }}>{s.source}</pre></div>
          <table className="table">
            <thead><tr><th>#</th><th>Kind</th><th>Verdict</th><th className="num">Weight</th><th className="num">Time</th><th className="num">Memory</th></tr></thead>
            <tbody>
              {s.tests.map((t: any) => (
                <tr key={t.seq} title={t.stderr ?? ''}>
                  <td className="mono">{t.seq + 1}</td>
                  <td>{t.kind}</td>
                  <td className={`verdict v-${t.verdict ?? 'pending'}`}>{t.verdict ? verdictText('completed', t.verdict) : 'Pending'}</td>
                  <td className="num mono">{Number(t.weight)}</td>
                  <td className="num mono">{t.timeMs != null ? `${t.timeMs} ms` : ''}</td>
                  <td className="num mono">{t.memoryKb != null ? `${Math.round(t.memoryKb / 1024)} MB` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
