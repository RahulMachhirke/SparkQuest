import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router';
import confetti from 'canvas-confetti';
import { Check, Maximize, Pause, Users } from 'lucide-react';
import { useResource } from '../lib/live';
import { TeamAvatar } from '../lib/avatars';
import { ErrorState, Loading } from '../components/ui';
import { useQuestionClock, type LiveState, type Standing } from '../components/LiveQuiz';

interface Screen {
  round: { key: string; seq: number; title: string; status: string };
  address: string;
  teams: { teamId: string; code: string; name: string; avatar: string | null; joined: boolean }[];
  live: LiveState | null;
}

const SHAPES = [
  <path key="0" d="M12 3 22 21H2z" />,
  <path key="1" d="M12 1.5 22.5 12 12 22.5 1.5 12z" />,
  <circle key="2" cx="12" cy="12" r="10" />,
  <rect key="3" x="3" y="3" width="18" height="18" rx="1" />,
];

/**
 * The projector: open it in its own window on the second screen. It has no controls; it follows
 * what the host does on the admin page. The answer appears only after the question closes.
 */
export default function ProjectorPage() {
  const { key = 'r1' } = useParams();
  const { data, error, reload } = useResource<Screen>(`/api/admin/rounds/${key}/screen`, { topics: (t) => t === 'quiz' || t === 'round' || t === 'staff' || t === 'leaderboard', pollMs: 3000 });
  const s = data?.live ?? null;
  const clock = useQuestionClock(s, reload);
  useEffect(() => {
    document.title = 'ANVAY · Projector';
  }, []);

  let body;
  if (!data) body = error ? <ErrorState error={error} onRetry={reload} /> : <Loading />;
  else if (!s || ['draft', 'scheduled', 'ready'].includes(data.round.status)) body = <Lobby d={data} />;
  else if (s.phase === 'finished') body = <Podium s={s} />;
  else if (s.phase === 'leaderboard') body = <Board s={s} />;
  else body = <QuestionView s={s} clock={clock} />;

  return (
    <div className="proj" data-theme="dark">
      {body}
      {s?.round.status === 'paused' && <div className="proj-paused"><Pause /> Paused</div>}
      <FullScreenHint />
    </div>
  );
}

function Lobby({ d }: { d: Screen }) {
  const joined = d.teams.filter((t) => t.joined);
  return (
    <main className="proj-lobby">
      <p className="proj-kicker">ANVAY · Round {d.round.seq}</p>
      <h1>{d.round.title}</h1>
      <div className="proj-join">
        <span>Open on your phone or laptop</span>
        <strong className="mono">{d.address}</strong>
        <span>Sign in with your team login, then tap <b>Rapid Fire → Wait here</b></span>
      </div>
      <p className="proj-count"><Users /> <strong className="num">{joined.length}</strong> of {d.teams.length} teams ready</p>
      <ul className="proj-teams">
        {joined.map((t) => (
          <li key={t.teamId}><TeamAvatar avatar={t.avatar} name={t.name} size={44} /> {t.name}</li>
        ))}
      </ul>
    </main>
  );
}

function QuestionView({ s, clock }: { s: LiveState; clock: ReturnType<typeof useQuestionClock> }) {
  const reveal = s.phase === 'reveal' ? s.reveal : null;
  const { leadSec, leftSec, leftMs, limitMs } = clock;
  return (
    <main className="proj-q">
      <header className="proj-bar">
        <span>Question {s.index + 1} of {s.total}</span>
        <span className="proj-type">{s.question.type === 'multiple' ? 'Choose all that apply' : 'Choose one'}</span>
        <span>{s.answered} of {s.joined || s.teamCount} answered</span>
      </header>
      <h1 className="proj-prompt">{s.question.prompt}</h1>
      {s.question.code && <pre className="proj-code mono">{s.question.code}</pre>}
      {s.phase === 'question' && leadSec > 0 ? (
        <p className="proj-ready">Get ready… <strong className="num">{leadSec}</strong></p>
      ) : (
        <>
          {s.phase === 'question' && (
            <div className="proj-clock">
              <strong className={`num ${leftSec <= 5 ? 'low' : ''}`}>{leftSec}</strong>
              <div className="quiz-bar"><span className={leftMs / limitMs > 0.5 ? '' : leftMs / limitMs > 0.25 ? 'mid' : 'low'} style={{ width: `${(leftMs / limitMs) * 100}%` }} /></div>
            </div>
          )}
          <div className="proj-tiles">
            {s.question.options.map((o, i) => {
              const right = reveal?.correct.includes(i);
              return (
                <div key={i} className={`proj-tile c${i % 4} ${reveal ? (right ? 'right' : 'dim') : ''}`}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">{SHAPES[i % 4]}</svg>
                  <span className="grow">{o}</span>
                  {reveal && <strong className="num">{reveal.counts[i]}</strong>}
                  {right && <Check />}
                </div>
              );
            })}
          </div>
        </>
      )}
    </main>
  );
}

function Row({ r, big }: { r: Standing; big?: boolean }) {
  return (
    <li className={big ? 'big' : ''}>
      <span className="proj-rank num">{r.rank}</span>
      <TeamAvatar avatar={r.avatar} name={r.name} size={big ? 52 : 40} />
      <span className="grow proj-name">{r.name}</span>
      {r.moved !== 0 && <span className={`proj-move ${r.moved > 0 ? 'up' : 'down'}`}>{r.moved > 0 ? '▲' : '▼'} {Math.abs(r.moved)}</span>}
      <strong className="num">{r.score}</strong>
    </li>
  );
}

function Board({ s }: { s: LiveState }) {
  return (
    <main className="proj-board">
      <header className="proj-bar"><span>Leaderboard</span><span>after question {s.index + 1} of {s.total}</span></header>
      <ol className="proj-list">{s.standings.slice(0, 10).map((r) => <Row key={r.teamId} r={r} />)}</ol>
    </main>
  );
}

function Podium({ s }: { s: LiveState }) {
  const top = s.standings.slice(0, 3);
  const fired = useRef(false);
  useEffect(() => {
    if (fired.current || !top.length) return;
    fired.current = true;
    void confetti({ particleCount: 220, spread: 100, origin: { y: 0.55 }, colors: ['#ea580c', '#f59e0b', '#fbbf24', '#ffffff'], disableForReducedMotion: true });
  }, [top.length]);
  // Second, first, third, as on a podium.
  const order = [top[1], top[0], top[2]].filter(Boolean) as Standing[];
  return (
    <main className="proj-final">
      <p className="proj-kicker">Round {s.round.seq} · {s.round.title}</p>
      <h1>Final standings</h1>
      <div className="proj-podium">
        {order.map((r) => (
          <div key={r.teamId} className={`step p${Math.min(r.rank, 3)}`}>
            <TeamAvatar avatar={r.avatar} name={r.name} size={r.rank === 1 ? 96 : 76} />
            <strong className="proj-name">{r.name}</strong>
            <span className="num">{r.score}</span>
            <div className="block num">{r.rank}</div>
          </div>
        ))}
      </div>
      {s.standings.length > 3 && <ol className="proj-list rest">{s.standings.slice(3, 8).map((r) => <Row key={r.teamId} r={{ ...r, moved: 0 }} />)}</ol>}
    </main>
  );
}

/** A full-screen button that hides itself while the mouse is still. F also toggles full screen. */
function FullScreenHint() {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    let t = setTimeout(() => setShown(false), 4000);
    const move = () => {
      setShown(true);
      clearTimeout(t);
      t = setTimeout(() => setShown(false), 2500);
    };
    const key = (e: KeyboardEvent) => e.key.toLowerCase() === 'f' && toggle();
    addEventListener('mousemove', move);
    addEventListener('keydown', key);
    return () => {
      clearTimeout(t);
      removeEventListener('mousemove', move);
      removeEventListener('keydown', key);
    };
  }, []);
  const toggle = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
  return (
    <button type="button" className={`proj-fs ${shown ? '' : 'hide'}`} onClick={toggle} data-tip="Fill the whole screen (or press F)">
      <Maximize /> Full screen
    </button>
  );
}
