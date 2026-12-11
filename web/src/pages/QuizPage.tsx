import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import confetti from 'canvas-confetti';
import { ArrowRight, BarChart3, Check, CheckSquare, Clock, Flame, Square, Timer, Trophy, Volume2, VolumeX, X, Zap } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { serverNow, syncServerTime, useNow, useTopics } from '../lib/live';
import { useSession } from '../lib/session';
import { sounds } from '../lib/sound';
import { TopBar } from '../components/TopBar';
import { Banner, Countdown, ErrorState, Loading } from '../components/ui';

/**
 * Round 1 — Rapid Fire. The gameplay of the original `main` app (one question at a time, a timer
 * per question, speed-weighted points, streak bonus, answer reveal), with every decision made by
 * the server: it serves each question, keeps the answer key and scores the attempt.
 */

interface RoundInfo {
  key: string;
  seq: number;
  title: string;
  status: string;
  briefing: string;
  endsAt: string | null;
  remainingSec: number;
  serverNow: string;
}
interface Question {
  id: string;
  index: number;
  type: 'single' | 'multiple';
  category: string;
  prompt: string;
  code: string | null;
  codeLanguage: string | null;
  options: string[];
  marks: string | number;
  timeLimitSec: number;
  servedAt: string;
  deadline: string;
}
interface Progress {
  score: number;
  correct: number;
  streak: number;
  maxStreak: number;
  timeTakenMs: number;
}
interface RapidState {
  mode: 'rapid' | 'exam';
  round: RoundInfo;
  rules: { negativeMarking: boolean; streakBonusPct: number; revealAfterAnswer: boolean; graceMs: number };
  total: number;
  answered: number;
  current: Question | null;
  finalised: boolean;
  finalisedReason: string | null;
  progress: Progress | null;
}
interface Reveal {
  questionId: string;
  selected: number[];
  timedOut: boolean;
  outcome: 'correct' | 'wrong' | 'partial' | 'unanswered' | null;
  points: number | null;
  speedPoints: number | null;
  streakBonus: number | null;
  correct: number[] | null;
  explanation: string | null;
  progress: Progress | null;
  finalised: boolean;
}

const REVEAL_MS = 2800; // as on the original app
const KEYS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const fmtPts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

export default function QuizPage({ round }: { round: RoundInfo & { kind: string } }) {
  const { user, team } = useSession();
  const [state, setState] = useState<RapidState | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [sending, setSending] = useState(false);
  const [soundOn, setSoundOn] = useState(sounds.enabled);
  const revealTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = round.status === 'live' || round.status === 'paused';
  const prevStatus = useRef(round.status);

  const load = useCallback(async () => {
    try {
      const d = await api.get<RapidState>(`/api/rounds/${round.key}/quiz`);
      syncServerTime(d.round.serverNow);
      setState((prev) => {
        if (prev?.current?.id !== d.current?.id) setSelected([]);
        return d;
      });
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [round.key]);

  // The quiz endpoint serves the next question, so it is only called when the team is ready for
  // one: on open, after a reveal, and on round events while no reveal is on screen.
  useEffect(() => {
    if (live) void load();
  }, [live, load]);
  useTopics(
    (t) => t === 'round' || t === `team:${user?.teamId}`,
    () => {
      if (live && !reveal && !sending) void load();
    },
  );

  useEffect(() => {
    if (prevStatus.current !== 'live' && round.status === 'live') sounds.roundStart();
    prevStatus.current = round.status;
  }, [round.status]);

  useEffect(() => () => {
    if (revealTimer.current) clearTimeout(revealTimer.current);
  }, []);

  const next = useCallback(() => {
    if (revealTimer.current) clearTimeout(revealTimer.current);
    revealTimer.current = null;
    setReveal(null);
    void load();
  }, [load]);

  const lockIn = useCallback(
    async (choice: number[]) => {
      const q = state?.current;
      if (!q || sending || reveal) return;
      setSending(true);
      try {
        const r = await api.post<Omit<Reveal, 'selected'>>(`/api/rounds/${round.key}/quiz/rapid/${q.id}`, { selected: choice });
        const rev: Reveal = { ...r, selected: choice };
        setReveal(rev);
        if (rev.outcome === 'correct') sounds.correct();
        else if (rev.outcome) sounds.wrong();
        if (rev.progress) setState((s) => (s ? { ...s, progress: rev.progress } : s));
        revealTimer.current = setTimeout(next, state?.rules.revealAfterAnswer ? REVEAL_MS : 900);
      } catch (e) {
        setError(e);
        void load();
      } finally {
        setSending(false);
      }
    },
    [state, sending, reveal, round.key, next, load],
  );

  // ---- Not started: the waiting arena ------------------------------------------------------
  if (!live && ['draft', 'scheduled', 'ready'].includes(round.status)) {
    return (
      <>
        <TopBar crumb={round.title} nav={[{ to: '/app', label: 'Rounds', end: true }]} />
        <main className="page quiz-page">
          <section className="quiz-lobby panel">
            <p className="hero-live"><span className="live-dot idle" /> Waiting for organisers</p>
            <h1>Round {round.seq} · {round.title}</h1>
            <p className="muted">{team ? <><span className="mono">{team.code}</span> · {team.name} is checked in. </> : null}This screen starts the round automatically. Keep it open.</p>
            <ul className="quiz-rules">
              <li><Timer /> <span>Every question has its own timer. When it runs out the question locks.</span></li>
              <li><Zap /> <span>A correct answer earns half its points, plus up to the other half for speed.</span></li>
              <li><Flame /> <span>Correct answers in a row add a streak bonus. A wrong or missed answer resets it.</span></li>
              <li><CheckSquare /> <span>Multi-select questions need every correct option and nothing else. Tick them, then press Submit.</span></li>
            </ul>
            {round.briefing && <p className="small muted">{round.briefing}</p>}
          </section>
        </main>
      </>
    );
  }

  const head = <TopBar crumb={round.title} nav={[{ to: '/app', label: 'Rounds', end: true }]} right={<SoundToggle on={soundOn} set={(v) => { sounds.setEnabled(v); setSoundOn(v); }} />} />;

  if (!state) {
    if (error) return <>{head}<ErrorState error={error} onRetry={load} /></>;
    if (!live) return <>{head}<div className="center-note"><div><h2>{round.title} is closed</h2><p>Results appear on the leaderboard once organisers publish them.</p></div></div></>;
    return <>{head}<Loading /></>;
  }

  if (state.mode !== 'rapid') {
    return <>{head}<div className="center-note"><div><h2>{round.title}</h2><p>This quiz runs in exam mode, which has no on-screen interface in this build.</p></div></div></>;
  }

  // ---- Finished: results --------------------------------------------------------------------
  if (state.finalised && !reveal) {
    return <>{head}<QuizResults state={state} /></>;
  }

  const q = state.current;
  const progress = reveal?.progress ?? state.progress;
  return (
    <>
      {head}
      <main className="page quiz-page">
        <div className="quiz-hud panel">
          <div>
            <p className="eyebrow mono">{team?.code} · {team?.name}</p>
            <strong>Question {Math.min((q?.index ?? state.answered) + 1, state.total)} of {state.total}</strong>
          </div>
          <div className="spacer" />
          {progress && progress.streak > 1 && (
            <span className="quiz-streak"><Flame /> {progress.streak}× streak</span>
          )}
          {progress && (
            <div className="quiz-points">
              <span className="xs muted">Points</span>
              <strong className="num">{fmtPts(progress.score)}</strong>
            </div>
          )}
          <div className="quiz-roundtime" title="Time left in the round">
            <Countdown compact status={state.round.status} endsAt={state.round.endsAt} remainingSec={state.round.remainingSec} />
          </div>
        </div>

        {state.round.status === 'paused' && (
          <Banner kind="warn"><strong>Round paused.</strong> Your question timer is frozen and resumes when organisers restart the round.</Banner>
        )}
        {!!error && <Banner kind="err">{errorMessage(error)}</Banner>}

        {q ? (
          <QuestionCard
            key={q.id}
            q={q}
            paused={state.round.status === 'paused'}
            selected={selected}
            setSelected={setSelected}
            reveal={reveal?.questionId === q.id ? reveal : null}
            sending={sending}
            onLock={lockIn}
            onNext={next}
          />
        ) : (
          <div className="center-note"><div><h2>All questions answered</h2><p>Saving your result…</p></div></div>
        )}
      </main>
    </>
  );
}

function SoundToggle({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  const label = on ? 'Mute sound effects' : 'Turn sound effects on';
  return (
    <button className="btn ghost icon" onClick={() => set(!on)} title={label} aria-label={label}>
      {on ? <Volume2 /> : <VolumeX />}
    </button>
  );
}

function QuestionCard({
  q,
  paused,
  selected,
  setSelected,
  reveal,
  sending,
  onLock,
  onNext,
}: {
  q: Question;
  paused: boolean;
  selected: number[];
  setSelected: (s: number[]) => void;
  reveal: Reveal | null;
  sending: boolean;
  onLock: (s: number[]) => void;
  onNext: () => void;
}) {
  const now = useNow(200);
  const limitMs = q.timeLimitSec * 1000;
  const [pausedLeft, setPausedLeft] = useState<number | null>(null);
  useEffect(() => {
    if (paused) setPausedLeft(Math.max(0, Date.parse(q.deadline) - serverNow()));
    else setPausedLeft(null);
  }, [paused, q.deadline]);
  const leftMs = pausedLeft ?? Math.max(0, Date.parse(q.deadline) - now);
  const leftSec = Math.ceil(leftMs / 1000);
  const locked = !!reveal || sending;
  const multi = q.type === 'multiple';

  // Ticks in the last five seconds; lock whatever is selected when time runs out (as on main).
  const lastTick = useRef<number | null>(null);
  const expiredSent = useRef(false);
  useEffect(() => {
    if (locked || paused) return;
    if (leftSec <= 5 && leftSec > 0 && lastTick.current !== leftSec) {
      lastTick.current = leftSec;
      sounds.tick();
    }
    if (leftMs <= 0 && !expiredSent.current) {
      expiredSent.current = true;
      onLock(selected);
    }
  }, [leftSec, leftMs, locked, paused, selected, onLock]);

  const pick = (i: number) => {
    if (locked || paused || leftMs <= 0) return;
    if (!multi) {
      setSelected([i]);
      onLock([i]);
      return;
    }
    setSelected(selected.includes(i) ? selected.filter((x) => x !== i) : [...selected, i].sort((a, b) => a - b));
  };

  const pct = Math.max(0, Math.min(100, (leftMs / limitMs) * 100));
  const barCls = pct > 50 ? '' : pct > 25 ? 'mid' : 'low';
  const shown = reveal?.selected ?? selected;
  const key = reveal?.correct ?? null;

  return (
    <section className="quiz-q" aria-live="polite">
      <div className="quiz-timer">
        <div className="row small">
          <Clock /> <span className="muted">Time left</span>
          <div className="spacer" />
          <strong className={`num ${leftSec <= 5 && !locked ? 'err-text' : ''}`}>{reveal ? '—' : `${leftSec}s`}</strong>
        </div>
        <div className="quiz-bar" role="progressbar" aria-valuemin={0} aria-valuemax={q.timeLimitSec} aria-valuenow={leftSec} aria-label="Question time left">
          <span className={barCls} style={{ width: `${reveal ? 0 : pct}%` }} />
        </div>
      </div>

      <div className="panel quiz-prompt">
        <div className="row wrap">
          <span className="chip">{q.category}</span>
          <span className={`chip ${multi ? 'accent' : ''}`}>{multi ? 'Multi-select · choose all that apply' : 'Single choice'}</span>
          <div className="spacer" />
          <span className="small muted mono">{fmtPts(Number(q.marks))} pts · {q.timeLimitSec}s</span>
        </div>
        <h2>{q.prompt}</h2>
        {q.code && <pre className="quiz-code mono">{q.code}</pre>}
      </div>

      <div className="quiz-options" role={multi ? 'group' : 'radiogroup'} aria-label="Options">
        {q.options.map((opt, i) => {
          const isSel = shown.includes(i);
          const isKey = key?.includes(i) ?? false;
          let cls = 'quiz-opt';
          if (key) cls += isKey ? ' right' : isSel ? ' wrong' : ' dim';
          else if (reveal) cls += isSel ? ' chosen' : ' dim';
          else if (isSel) cls += ' chosen';
          return (
            <button key={i} type="button" className={cls} onClick={() => pick(i)} disabled={locked || paused || leftMs <= 0} aria-pressed={isSel} aria-label={`${KEYS[i]}: ${opt}${key ? (isKey ? ' (correct answer)' : isSel ? ' (your answer, wrong)' : '') : ''}`}>
              <span className="quiz-key mono">{KEYS[i]}</span>
              <span className="grow">{opt}</span>
              {multi && !reveal && (isSel ? <CheckSquare className="quiz-tick" /> : <Square className="quiz-tick faint" />)}
              {key && isKey && <Check className="quiz-tick ok" />}
              {key && isSel && !isKey && <X className="quiz-tick bad" />}
            </button>
          );
        })}
      </div>

      {multi && !reveal && (
        <div className="row quiz-actions">
          <span className="small muted">{selected.length ? `${selected.length} selected` : 'Tick every correct option, then submit.'}</span>
          <div className="spacer" />
          <button className="btn accent lg" disabled={!selected.length || locked || paused} onClick={() => onLock(selected)}>
            Submit {selected.length > 1 ? `${selected.length} answers` : 'answer'}
          </button>
        </div>
      )}

      {reveal && (
        <div className={`quiz-reveal ${reveal.outcome ?? 'locked'}`}>
          <div className="row">
            {reveal.outcome === 'correct' ? (
              <strong className="ok-text"><Check /> Correct · +{fmtPts(reveal.points ?? 0)}{reveal.streakBonus ? ` (incl. ${fmtPts(reveal.streakBonus)} streak bonus)` : ''}</strong>
            ) : reveal.outcome === null ? (
              <strong>Answer locked</strong>
            ) : reveal.outcome === 'unanswered' ? (
              <strong className="err-text"><Clock /> Time’s up · no points</strong>
            ) : (
              <strong className="err-text"><X /> {reveal.timedOut ? 'Too late' : 'Not quite'}{reveal.points ? ` · ${fmtPts(reveal.points)}` : ' · no points'}</strong>
            )}
            <div className="spacer" />
            <button className="btn sm" onClick={onNext}>{reveal.finalised ? 'See results' : 'Next'} <ArrowRight /></button>
          </div>
          {reveal.explanation && <p className="small">{reveal.explanation}</p>}
        </div>
      )}
    </section>
  );
}

function QuizResults({ state }: { state: RapidState }) {
  const p = state.progress;
  useEffect(() => {
    sounds.roundEnd();
    try {
      const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ea580c';
      void confetti({ particleCount: 120, spread: 80, origin: { y: 0.6 }, colors: [accent, '#f59e0b', '#fbbf24', '#9a9aa4'], disableForReducedMotion: true });
    } catch {
      /* decorative only */
    }
  }, []);
  const accuracy = p ? Math.round((p.correct / Math.max(1, state.total)) * 100) : null;
  return (
    <main className="page quiz-page">
      <section className="panel quiz-results">
        <span className="quiz-trophy"><Trophy /></span>
        <p className="eyebrow">Round {state.round.seq} complete</p>
        <h1>{state.finalisedReason === 'expired' ? 'Time’s up — your answers are in' : 'Well played'}</h1>
        {p ? (
          <>
            <div className="quiz-score">
              <span className="xs muted">Total points</span>
              <strong className="num">{fmtPts(p.score)}</strong>
              <span className="xs muted">Speed-weighted accuracy score</span>
            </div>
            <dl className="quiz-stats">
              <div><dt>Accuracy</dt><dd className="num">{p.correct}/{state.total} <small>{accuracy}%</small></dd></div>
              <div><dt>Time</dt><dd className="num">{(p.timeTakenMs / 1000).toFixed(1)}s</dd></div>
              <div><dt>Best streak</dt><dd className="num">{p.maxStreak}×</dd></div>
            </dl>
          </>
        ) : (
          <p className="muted">Your answers are saved. Scores appear when organisers publish the round.</p>
        )}
        <div className="row center">
          <Link className="btn" to="/app/leaderboard"><BarChart3 /> Leaderboard</Link>
          <Link className="btn primary" to="/app">Back to rounds <ArrowRight /></Link>
        </div>
      </section>
    </main>
  );
}
