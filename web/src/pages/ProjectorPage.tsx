import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { useParams } from 'react-router';
import confetti from 'canvas-confetti';
import { Check, Maximize, Pause, Users, Volume2, VolumeX } from 'lucide-react';
import { stage } from '../lib/stage-sound';
import { useResource } from '../lib/live';
import { TeamAvatar } from '../lib/avatars';
import { ErrorState, Loading } from '../components/ui';
import { useQuestionClock, type LiveState, type Standing } from '../components/LiveQuiz';

interface Screen {
  round: { key: string; seq: number; title: string; status: string };
  address: string;
  url: string;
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
  const lobby = !!data && (!s || ['draft', 'scheduled', 'ready'].includes(data.round.status));
  // ?preview: the small copy on the admin page. Silent, no buttons, no clicks.
  const preview = useMemo(() => new URLSearchParams(location.search).has('preview'), []);
  const [soundOn, setSoundOn] = useState(stage.enabled);
  const [unlocked, setUnlocked] = useState(false);

  // One sound per change of screen, never on the first load.
  const scene = !data ? '' : lobby ? 'lobby' : `${s!.index}:${s!.phase}`;
  const heard = useRef('');
  const [cheerAt, setCheerAt] = useState(0);
  useEffect(() => {
    if (!scene || !unlocked) return;
    if (scene === 'lobby' && soundOn) stage.startMusic();
    else stage.stopMusic();
    const before = heard.current;
    heard.current = scene;
    if (!before || before === scene) return;
    const phase = s?.phase;
    if (phase === 'reveal') {
      stage.gong();
      setTimeout(() => stage.tada(), 700);
    } else if (phase === 'leaderboard') stage.whoosh();
    else if (phase === 'finished') setCheerAt(Date.now() + stage.drumrollAndCheer() * 1000);
  }, [scene, unlocked, soundOn]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => stage.stopMusic(), []);

  // Countdown beats while answers are open; twice a second for the last five.
  const beatAt = useRef(-1);
  const counting = s?.phase === 'question' && clock.leadSec === 0 && clock.leftMs > 0 && s.round.status === 'live';
  useEffect(() => {
    if (!counting || !unlocked || beatAt.current === clock.leftSec) return;
    beatAt.current = clock.leftSec;
    stage.beat(clock.leftSec <= 5);
  }, [counting, clock.leftSec, unlocked]);

  const turnOn = async () => {
    stage.setEnabled(true);
    setSoundOn(true);
    if (await stage.unlock()) {
      heard.current = scene;
      setUnlocked(true);
    }
  };
  const toggle = () => {
    stage.setEnabled(!soundOn);
    setSoundOn(!soundOn);
  };
  useEffect(() => {
    if (!preview) document.title = 'ANVAY · Projector';
  }, []);

  let body;
  if (!data) body = error ? <ErrorState error={error} onRetry={reload} /> : <Loading />;
  else if (lobby || !s) body = <Lobby d={data} />;
  else if ((s.phase === 'finished' || s.phase === 'leaderboard') && s.standingsHidden)
    body = <main className="proj-final"><h1>{s.phase === 'finished' ? 'Quiz over' : `Question ${s.index + 1} of ${s.total}`}</h1><p className="proj-kicker">The leaderboard is {s.standingsHidden}. Results will be announced.</p></main>;
  else if (s.phase === 'finished') body = <Podium s={s} cheerAt={cheerAt} />;
  else if (s.phase === 'leaderboard') body = <Board s={s} />;
  else body = <QuestionView s={s} clock={clock} />;

  return (
    <div className="proj" data-theme="dark">
      {body}
      {s?.round.status === 'paused' && <div className="proj-paused"><Pause /> Paused</div>}
      {!preview && <Controls soundOn={soundOn} unlocked={unlocked} onTurnOn={turnOn} onToggle={toggle} />}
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
        <Qr text={d.url} />
        <div className="proj-join-text">
          <span>Scan, or open on your phone or laptop</span>
          <strong className="mono">{d.address}</strong>
          <span>Sign in with your team login, then tap <b>{d.round.title} → Wait here</b></span>
        </div>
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

function Podium({ s, cheerAt }: { s: LiveState; cheerAt: number }) {
  const top = s.standings.slice(0, 3);
  const fired = useRef(false);
  useEffect(() => {
    if (fired.current || !top.length) return;
    fired.current = true;
    // With sound on, the confetti waits for the end of the drumroll.
    setTimeout(() => void confetti({ particleCount: 220, spread: 100, origin: { y: 0.55 }, colors: ['#ea580c', '#f59e0b', '#fbbf24', '#ffffff'], disableForReducedMotion: true }), Math.max(0, cheerAt - Date.now()));
  }, [top.length, cheerAt]);
  // Second, first, third, as on a podium.
  const order = [top[1], top[0], top[2]].filter(Boolean) as Standing[];
  return (
    <main className="proj-final">
      <p className="proj-kicker">Round {s.round.seq} · {s.round.title}</p>
      <h1>Final standings</h1>
      <div className="proj-podium">
        {order.map((r) => (
          <div key={r.teamId} className={`step p${Math.min(r.rank ?? 3, 3)}`}>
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

/** The QR code for the sign-in page, drawn as one SVG path. Made in the browser; nothing is sent anywhere. */
function Qr({ text }: { text: string }) {
  const { size, d } = useMemo(() => {
    const m = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
    let path = '';
    for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.get(y, x)) path += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { size: m.size + 8, d: path };
  }, [text]);
  return (
    <svg className="proj-qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`QR code for ${text}`} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/**
 * Bottom-right buttons: sound and full screen. They fade while the mouse is still. Browsers need
 * one click before a page may play sound, so that button stays until it is clicked.
 */
function Controls({ soundOn, unlocked, onTurnOn, onToggle }: { soundOn: boolean; unlocked: boolean; onTurnOn: () => void; onToggle: () => void }) {
  const [shown, setShown] = useState(true);
  useEffect(() => {
    let t = setTimeout(() => setShown(false), 4000);
    const move = () => {
      setShown(true);
      clearTimeout(t);
      t = setTimeout(() => setShown(false), 2500);
    };
    const key = (e: KeyboardEvent) => e.key.toLowerCase() === 'f' && full();
    addEventListener('mousemove', move);
    addEventListener('keydown', key);
    return () => {
      clearTimeout(t);
      removeEventListener('mousemove', move);
      removeEventListener('keydown', key);
    };
  }, []);
  // Hide the mouse pointer on the projector while it is not moving.
  useEffect(() => {
    document.body.classList.toggle('proj-idle', !shown);
    return () => document.body.classList.remove('proj-idle');
  }, [shown]);
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {});
  return (
    <div className={`proj-controls ${shown || !unlocked ? '' : 'hide'}`}>
      {!unlocked ? (
        <button type="button" className="proj-fs attn" onClick={onTurnOn} data-tip="Browsers play sound only after a click on the page"><Volume2 /> Click to turn on sound</button>
      ) : (
        <button type="button" className="proj-fs" onClick={onToggle} data-tip={soundOn ? 'Mute the projector' : 'Turn the projector sound on'} aria-label={soundOn ? 'Mute' : 'Sound on'}>{soundOn ? <Volume2 /> : <VolumeX />}</button>
      )}
      <button type="button" className="proj-fs" onClick={full} data-tip="Fill the whole screen (or press F)"><Maximize /> Full screen</button>
    </div>
  );
}
