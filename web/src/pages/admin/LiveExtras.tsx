import { useState } from 'react';
import { Check, ChevronDown, ChevronRight, Download, Eye, EyeOff, UserMinus, UserPlus, X } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useResource } from '../../lib/live';
import { TeamAvatar } from '../../lib/avatars';
import { ErrorState, Loading, useConfirm, useToast } from '../../components/ui';
import { Fold } from '../../components/Tips';

const letter = (i: number) => String.fromCharCode(65 + i);

/** Teams in the lobby, with Remove and Add back. Removing only takes a team out of this round. */
export function LobbyPanel({ r }: { r: any }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState('');
  const { data, error, reload } = useResource<any>(`/api/admin/rounds/${r.key}/screen`, { topics: (t) => t === 'round' || t === 'staff' || t === 'quiz', pollMs: 5000 });
  if (!data) return <section className="panel">{error ? <ErrorState error={error} onRetry={reload} /> : <Loading />}</section>;
  const change = async (t: any, kind: 'disqualify' | 'reinstate') => {
    if (kind === 'disqualify') {
      const c = await confirm({
        title: `Remove ${t.name} from ${r.title}?`,
        body: 'Their screen shows that the host removed them, and they leave this round’s leaderboard. Nothing is deleted: Add back undoes it.',
        confirm: 'Remove team',
        danger: true,
      });
      if (!c.ok) return;
    }
    setBusy(t.teamId);
    try {
      await api.post(`/api/admin/rounds/${r.key}/entries`, { [kind]: [t.teamId] });
      toast(kind === 'disqualify' ? `${t.name} removed from this round` : `${t.name} is back in this round`, 'ok');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy('');
    }
  };
  const here = data.teams.filter((t: any) => t.joined);
  const away = data.teams.filter((t: any) => !t.joined);
  const row = (t: any, status: string, kind: 'disqualify' | 'reinstate') => (
    <li key={t.teamId}>
      <TeamAvatar avatar={t.avatar} name={t.name} size={28} />
      <span className="grow"><strong>{t.name}</strong> <span className="xs muted mono">{t.code}</span></span>
      <span className="xs muted">{status}</span>
      {kind === 'disqualify' ? (
        <button className="btn sm" disabled={!!busy} onClick={() => change(t, kind)} data-tip="Take this team out of this round. Their other rounds are not affected."><UserMinus /> Remove</button>
      ) : (
        <button className="btn sm" disabled={!!busy} onClick={() => change(t, kind)} data-tip="Put this team back into this round"><UserPlus /> Add back</button>
      )}
    </li>
  );
  // Open before the quiz; folded away while hosting, one click from a Remove button.
  return (
    <Fold key={r.status === 'ready' ? 'ready' : 'playing'} title="Lobby" note={`${here.length} of ${data.teams.length} teams ${r.status === 'ready' ? 'ready' : 'playing'}${data.removed.length ? ` · ${data.removed.length} removed` : ''}`} open={r.status === 'ready'}>
      <div className="panel-body">
        {data.teams.length + data.removed.length === 0 ? (
          <p className="empty">Teams are entered when you mark the round ready.</p>
        ) : (
          <ul className="lobby-list">
            {here.map((t: any) => row(t, ['live', 'paused'].includes(r.status) ? 'Playing' : 'In the lobby', 'disqualify'))}
            {away.map((t: any) => row(t, 'Not here yet', 'disqualify'))}
            {data.removed.map((t: any) => row(t, 'Removed', 'reinstate'))}
          </ul>
        )}
      </div>
    </Fold>
  );
}

/** After the quiz: every question, its answer, how many got it right, and who picked what. */
export function AnswerReview({ r }: { r: any }) {
  const [open, setOpen] = useState<number | null>(null);
  const { data, error, reload } = useResource<any>(`/api/admin/rounds/${r.key}/live/review`, { topics: (t) => t === 'quiz' || t === 'round' || t === 'leaderboard' });
  if (!data) return <section className="panel">{error ? <ErrorState error={error} onRetry={reload} /> : <Loading />}</section>;
  if (!data.questions.length) return null;
  const hardest = [...data.questions].sort((a: any, b: any) => a.correctCount - b.correctCount)[0];
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Answer review</h2>
        <span className="xs muted">{data.questions.length} of {data.total} questions played · click a question to see every team’s answer</span>
        <div className="spacer" />
        <ReportButton r={r} />
      </div>
      <ol className="review-list">
        {data.questions.map((q: any) => {
          const pct = q.teamCount ? Math.round((q.correctCount / q.teamCount) * 100) : 0;
          const isOpen = open === q.index;
          return (
            <li key={q.id} className={isOpen ? 'open' : ''}>
              <button type="button" className="review-head" onClick={() => setOpen(isOpen ? null : q.index)} aria-expanded={isOpen} data-tip={isOpen ? 'Hide the teams’ answers' : 'Show how each team answered'}>
                {isOpen ? <ChevronDown /> : <ChevronRight />}
                <span className="review-n num">{q.index + 1}</span>
                <span className="grow">
                  <strong>{q.prompt}</strong>
                  <span className="xs muted"> · Answer: {q.correct.map((c: number) => `${letter(c)}. ${q.options[c]}`).join('; ')}</span>
                  {q.id === hardest.id && data.questions.length > 1 && <span className="chip warn xs">Hardest</span>}
                </span>
                <span className="review-bar" aria-label={`${q.correctCount} of ${q.teamCount} correct`}>
                  <span style={{ width: `${pct}%` }} className={pct >= 60 ? 'ok' : pct >= 30 ? 'mid' : 'low'} />
                </span>
                <span className="small num review-pct">{q.correctCount}/{q.teamCount} · {pct}%</span>
              </button>
              {isOpen && (
                <div className="review-body">
                  <div className="review-opts">
                    {q.options.map((o: string, i: number) => (
                      <span key={i} className={q.correct.includes(i) ? 'right' : ''}>{letter(i)}. {o} <strong className="num">{q.counts[i]}</strong></span>
                    ))}
                    {q.avgMs !== null && <span className="muted">Average time {(q.avgMs / 1000).toFixed(1)} s</span>}
                  </div>
                  <table className="table">
                    <thead><tr><th>Team</th><th>Answer</th><th>Result</th><th className="num">Seconds</th><th className="num">Points</th></tr></thead>
                    <tbody>
                      {q.teams.map((t: any) => (
                        <tr key={t.teamId}>
                          <td><div className="row"><TeamAvatar avatar={t.avatar} name={t.name} size={24} /> {t.name}</div></td>
                          <td>{t.selected ? t.selected.map((s: number) => letter(s)).join(', ') : <span className="faint">—</span>}</td>
                          <td>{t.outcome === 'correct' ? <span className="ok-text"><Check /> Right</span> : t.outcome === 'wrong' ? <span className="err-text"><X /> Wrong</span> : <span className="muted">No answer</span>}</td>
                          <td className="num mono">{t.ms === null ? '' : (t.ms / 1000).toFixed(2)}</td>
                          <td className="num mono">{t.points}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** A plain link: the browser downloads the file with the admin's sign-in. */
export function ReportButton({ r }: { r: any }) {
  return (
    <a className="btn" href={`/api/admin/rounds/${r.key}/live/report`} download data-tip="Download an Excel file: standings, every team’s answer to every question, and a summary per question">
      <Download /> Download results
    </a>
  );
}

const PREVIEW_KEY = 'anvay-projector-preview';

/** A small live copy of the projector screen in the corner of the admin page. Silent; Hide keeps it out of the way. */
export function ProjectorPreview({ r }: { r: any }) {
  const [open, setOpen] = useState(() => localStorage.getItem(PREVIEW_KEY) !== 'off');
  const toggle = () => {
    localStorage.setItem(PREVIEW_KEY, open ? 'off' : 'on');
    setOpen(!open);
  };
  if (!open)
    return (
      <button type="button" className="btn proj-preview-show" onClick={toggle} data-tip="Show a small live copy of the projector screen">
        <Eye /> Show preview
      </button>
    );
  return (
    <aside className="proj-preview" aria-label="Projector preview">
      <div className="proj-preview-head">
        <span className="xs">Projector preview · no sound</span>
        <button type="button" className="btn sm ghost" onClick={toggle} data-tip="Hide the preview. The projector keeps running."><EyeOff /> Hide</button>
      </div>
      <div className="proj-preview-frame">
        <iframe src={`/screen/${r.key}?preview`} title="Projector preview" tabIndex={-1} />
      </div>
    </aside>
  );
}
