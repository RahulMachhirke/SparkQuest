import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import confetti from 'canvas-confetti';
import { ArrowRight, Check, CheckSquare, Clock, Timer, Trophy, Users, Volume2, VolumeX, X, Zap } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useResource } from '../lib/live';
import { useSession } from '../lib/session';
import { sounds } from '../lib/sound';
import { TopBar } from '../components/TopBar';
import { Banner, ErrorState, Loading } from '../components/ui';
import { AnswerTiles, ordinal, QuestionText, StandingsList, TimeBar, useQuestionClock, type LiveState } from '../components/LiveQuiz';

/**
 * Round 1 for a team: the same question as everyone else, on the same clock. The server decides
 * which question is on, when it closes and what an answer scores; this screen follows it.
 */
export default function LiveQuizPage({ round }: { round: any }) {
  const { user, team } = useSession();
  const [soundOn, setSoundOn] = useState(sounds.enabled);
  const waiting = ['draft', 'scheduled', 'ready'].includes(round.status);
  const { data: s, error, reload } = useResource<LiveState>(waiting ? null : `/api/rounds/${round.key}/quiz`, { topics: (t) => t === 'quiz' || t === 'round' || t === 'leaderboard', pollMs: 4000 });
  const clock = useQuestionClock(s, reload);
  // Tell the projector this team is in the lobby.
  useEffect(() => {
    if (!waiting || round.status !== 'ready') return;
    void api.post(`/api/rounds/${round.key}/lobby`, {}).catch(() => {});
  }, [waiting, round.status, round.key]);

  // One sound per change of phase, not per refresh.
  const heard = useRef('');
  useEffect(() => {
    if (!s) return;
    const now = `${s.index}:${s.phase}`;
    const before = heard.current;
    heard.current = now;
    if (before === now || (!before && s.phase !== 'question')) return;
    if (s.phase === 'question' && s.index === 0) sounds.roundStart();
    if (s.phase === 'reveal') s.result?.outcome === 'correct' ? sounds.correct() : sounds.wrong();
    if (s.phase === 'finished') sounds.roundEnd();
  }, [s]);

  const label = soundOn ? 'Mute sound effects' : 'Turn sound effects on';
  const head = (
    <TopBar
      crumb={round.title}
      nav={[{ to: '/app', label: 'Rounds', end: true }]}
      right={<button className="btn ghost icon" title={label} aria-label={label} onClick={() => { sounds.setEnabled(!soundOn); setSoundOn(!soundOn); }}>{soundOn ? <Volume2 /> : <VolumeX />}</button>}
    />
  );

  if (waiting) {
    return (
      <>
        {head}
        <main className="page quiz-page">
          <section className="quiz-lobby panel">
            <p className="hero-live"><span className="live-dot idle" /> Waiting for the host</p>
            <h1>Round {round.seq} · {round.title}</h1>
            <p className="muted">{team ? <><span className="mono">{team.code}</span> · {team.name} is in. </> : null}The quiz starts here by itself. Keep this screen open.</p>
            <ul className="quiz-rules">
              <li><Users /> <span>Every team gets the same question at the same time.</span></li>
              <li><Zap /> <span>A correct answer is worth up to 1000 points. The faster you answer, the more you get. Wrong answers score 0.</span></li>
              <li><Timer /> <span>Your first answer is final. The question closes when time runs out or everyone has answered.</span></li>
              <li><CheckSquare /> <span>“Choose all that apply” needs every correct option and no wrong ones.</span></li>
            </ul>
            {round.briefing && <p className="small muted">{round.briefing}</p>}
          </section>
        </main>
      </>
    );
  }
  if (!s) return <>{head}{error ? <ErrorState error={error} onRetry={reload} /> : <Loading />}</>;
  if (s.phase === 'finished') return <>{head}<Finished s={s} me={user?.teamId ?? undefined} /></>;

  const paused = s.round.status === 'paused';
  return (
    <>
      {head}
      <main className="page quiz-page">
        <div className="quiz-hud panel">
          <div>
            <p className="eyebrow mono">{team?.code} · {team?.name}</p>
            <strong>Question {s.index + 1} of {s.total}</strong>
          </div>
          <div className="spacer" />
          {s.me?.rank != null && s.index + (s.phase === 'question' ? 0 : 1) > 0 && <span className="small muted">{ordinal(s.me.rank)} place</span>}
          <div className="quiz-points"><span className="xs muted">Points</span><strong className="num">{s.me?.score ?? 0}</strong></div>
        </div>
        {paused && <Banner kind="warn"><strong>Paused.</strong> The timer is stopped until the host resumes.</Banner>}
        {!!error && <Banner kind="err">{errorMessage(error)} Reconnecting…</Banner>}

        {s.phase === 'question' && <Question key={s.question.id} s={s} clock={clock} paused={paused} reload={reload} />}
        {s.phase === 'reveal' && <Reveal s={s} />}
        {s.phase === 'leaderboard' && (
          <section className="panel lq-board">
            <h2>Leaderboard</h2>
            {s.standingsHidden && <HiddenStandings why={s.standingsHidden} />}
            <StandingsList rows={s.standings} me={user?.teamId ?? undefined} />
            {s.me && !s.standingsHidden && !s.standings.some((r) => r.teamId === s.me!.teamId) && <StandingsList rows={[s.me]} me={s.me.teamId} />}
            <p className="small muted">The next question starts when the host is ready.</p>
          </section>
        )}
      </main>
    </>
  );
}

function Question({ s, clock, paused, reload }: { s: LiveState; clock: ReturnType<typeof useQuestionClock>; paused: boolean; reload: () => Promise<void> }) {
  const [picked, setPicked] = useState<number[]>([]);
  const [sent, setSent] = useState<number[] | null>(null);
  const [problem, setProblem] = useState('');
  const { leadSec, leftMs, leftSec, limitMs } = clock;
  const multi = s.question.type === 'multiple';
  const locked = s.selected ?? sent;

  const send = useCallback(async (choice: number[]) => {
    setSent(choice);
    setProblem('');
    try {
      await api.post(`/api/rounds/${s.round.key}/quiz/live/${s.question.id}`, { selected: choice });
    } catch (e) {
      setSent(null);
      setProblem(errorMessage(e));
    }
    void reload();
  }, [s.round.key, s.question.id, reload]);

  const tick = useRef(0);
  const autoSent = useRef(false);
  useEffect(() => {
    if (locked || paused || leadSec > 0) return;
    if (leftSec <= 5 && leftSec > 0 && tick.current !== leftSec) {
      tick.current = leftSec;
      sounds.tick();
    }
    // Ticked but not submitted when time runs out: send what is ticked, once.
    if (leftMs <= 0 && picked.length && !autoSent.current) {
      autoSent.current = true;
      void send(picked);
    }
  }, [leadSec, leftSec, leftMs, locked, paused, picked, send]);

  if (leadSec > 0) {
    return (
      <section className="quiz-q">
        <QuestionText q={s.question} />
        <p className="lq-ready" role="status">Get ready… <strong className="num">{leadSec}</strong></p>
      </section>
    );
  }
  const canPick = !locked && !paused && leftMs > 0;
  return (
    <section className="quiz-q">
      <div className="quiz-timer">
        <div className="row small"><Clock /> <span className="muted">Time left</span><div className="spacer" /><strong className={`num lq-left ${leftSec <= 5 ? 'err-text' : ''}`}>{leftSec}</strong></div>
        <TimeBar leftMs={leftMs} limitMs={limitMs} />
      </div>
      <QuestionText q={s.question} />
      <AnswerTiles
        q={s.question}
        selected={locked ?? picked}
        reveal={null}
        onPick={canPick ? (i) => (multi ? setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i])) : void send([i])) : undefined}
      />
      {problem && <Banner kind="err">{problem}</Banner>}
      {locked ? (
        <p className="lq-ready" role="status"><Check /> Answer locked in. Waiting for the other teams…</p>
      ) : multi ? (
        <div className="row quiz-actions">
          <span className="small muted">{picked.length ? `${picked.length} selected` : 'Tick every correct option, then submit.'}</span>
          <div className="spacer" />
          <button className="btn accent lg" disabled={!picked.length || !canPick} onClick={() => send(picked)}>Submit answer</button>
        </div>
      ) : null}
    </section>
  );
}

const HiddenStandings = ({ why }: { why: 'frozen' | 'hidden' }) => (
  <p className="muted">{why === 'frozen' ? 'The leaderboard is frozen for now.' : 'The leaderboard is hidden for now.'} Your points still count.</p>
);

function Reveal({ s }: { s: LiveState }) {
  const r = s.result!;
  return (
    <section className="quiz-q">
      <div className={`lq-result ${r.outcome}`} role="status">
        {r.outcome === 'correct' ? <Check /> : r.outcome === 'wrong' ? <X /> : <Clock />}
        <div>
          <h2>{r.outcome === 'correct' ? 'Correct!' : r.outcome === 'wrong' ? 'Wrong answer' : 'No answer in time'}</h2>
          <p>{s.me?.rank != null ? `You are in ${ordinal(s.me.rank)} place.` : ''}</p>
        </div>
        <div className="spacer" />
        <strong className="num">+{r.points}</strong>
      </div>
      <QuestionText q={s.question} />
      <AnswerTiles q={s.question} selected={s.selected ?? []} reveal={s.reveal} />
      {s.reveal?.explanation && <p className="small muted">{s.reveal.explanation}</p>}
    </section>
  );
}

function Finished({ s, me }: { s: LiveState; me?: string }) {
  const podium = (s.me?.rank ?? 99) <= 3 && (s.me?.score ?? 0) > 0;
  useEffect(() => {
    if (podium) void confetti({ particleCount: 140, spread: 85, origin: { y: 0.6 }, colors: ['#ea580c', '#f59e0b', '#fbbf24', '#9a9aa4'], disableForReducedMotion: true });
  }, [podium]);
  return (
    <main className="page quiz-page">
      <section className="panel quiz-results">
        <span className="quiz-trophy"><Trophy /></span>
        <p className="eyebrow">Round {s.round.seq} complete</p>
        {s.me && (
          <>
            <h1>{s.me.rank != null ? `You finished ${ordinal(s.me.rank)}` : 'You finished the quiz'}</h1>
            <p className="muted"><strong className="num">{s.me.score}</strong> points · {s.me.correct} of {s.total} correct</p>
          </>
        )}
      </section>
      <section className="panel lq-board">
        <h2>Round {s.round.seq} leaderboard</h2>
        {s.standingsHidden && <HiddenStandings why={s.standingsHidden} />}
        <StandingsList rows={s.standings.map((r) => ({ ...r, moved: 0 }))} me={me} />
      </section>
      {!!s.review?.length && (
        <section className="panel lq-board">
          <h2>Your answers</h2>
          <ol className="my-review">
            {s.review.map((q) => (
              <li key={q.index} className={q.outcome}>
                <span className="my-review-mark">{q.outcome === 'correct' ? <Check /> : q.outcome === 'wrong' ? <X /> : <Clock />}</span>
                <div className="grow">
                  <strong>{q.index + 1}. {q.prompt}</strong>
                  <p className="small"><span className="muted">You:</span> {q.selected ? q.selected.map((i) => q.options[i]).join(', ') : 'No answer'}</p>
                  {q.outcome !== 'correct' && <p className="small"><span className="muted">Answer:</span> {q.correct.map((i) => q.options[i]).join(', ')}</p>}
                </div>
                <strong className="num">+{q.points}</strong>
              </li>
            ))}
          </ol>
        </section>
      )}
      <div className="row center"><Link className="btn primary" to="/app">Back to rounds <ArrowRight /></Link></div>
    </main>
  );
}
