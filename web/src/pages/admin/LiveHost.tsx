import { useState } from 'react';
import { ArrowRight, Pause, Play } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { useNow, useResource } from '../../lib/live';
import { ErrorState, Loading, useToast } from '../../components/ui';
import { AnswerTiles, QuestionText, StandingsList, TimeBar, useQuestionClock, type LiveState } from '../../components/LiveQuiz';

/** The host runs the live quiz from here: one button moves every team's screen on. */
export function LiveHost({ r, onEnded }: { r: any; onEnded: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const { data: s, error, reload, setData } = useResource<LiveState>(`/api/admin/rounds/${r.key}/live`, { topics: (t) => t === 'quiz' || t === 'round' || t === 'staff' || t === 'leaderboard', pollMs: 4000 });
  const { leadSec, leftMs, leftSec, limitMs } = useQuestionClock(s, reload);
  const now = useNow(250);
  if (!s) return <section className="panel">{error ? <ErrorState error={error} onRetry={reload} /> : <Loading />}</section>;

  const last = s.index + 1 >= s.total;
  const label = { question: 'Close question', reveal: last ? 'Finish quiz' : 'Show leaderboard', leaderboard: 'Next question', finished: '' }[s.phase];
  const next = async () => {
    setBusy(true);
    try {
      const d = await api.post<LiveState>(`/api/admin/rounds/${r.key}/live/next`, { step: s.step });
      setData(d);
      if (d.phase === 'finished') onEnded();
    } catch (e) {
      toast(errorMessage(e), 'err');
      void reload();
    } finally {
      setBusy(false);
    }
  };

  const autoplay = async () => {
    setBusy(true);
    try {
      setData(await api.post<LiveState>(`/api/admin/rounds/${r.key}/live/autoplay`, { on: !s.autoplay }));
    } catch (e) {
      toast(errorMessage(e), 'err');
    } finally {
      setBusy(false);
    }
  };
  const autoIn = s.autoAt ? Math.max(0, Math.ceil((Date.parse(s.autoAt) - now) / 1000)) : null;

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>{s.phase === 'finished' ? 'Final standings' : `Question ${s.index + 1} of ${s.total}`}</h2>
        <span className="xs muted">
          {s.joined} of {s.teamCount} teams joined{s.phase === 'question' || s.phase === 'reveal' ? ` · ${s.answered} answered` : ''}
        </span>
        <div className="spacer" />
        {s.phase === 'question' && <strong className="num lq-left">{r.status === 'paused' ? 'Paused' : leadSec > 0 ? `Starts in ${leadSec}` : leftSec}</strong>}
        {s.phase !== 'finished' && (
          <button
            className={`btn ${s.autoplay ? 'primary' : ''}`}
            onClick={autoplay}
            disabled={busy}
            data-tip={s.autoplay ? 'Auto-play is on: the answer and the top 10 each stay up 5 seconds, then the game moves on by itself. Click to turn it off.' : 'Turn on auto-play: after each answer and top 10 the game moves on by itself after 5 seconds. You can still click Next any time.'}
          >
            {s.autoplay ? <Pause /> : <Play />} Auto-play {s.autoplay ? 'on' : 'off'}
            {autoIn !== null && <span className="num"> · {autoIn}s</span>}
          </button>
        )}
        {label && <button data-tip={{ question: 'Stop answers now and show the right one', reveal: last ? 'End the quiz and show the final standings' : 'Show the standings on every screen', leaderboard: 'Open the next question on every screen', finished: '' }[s.phase]} className="btn accent lg" onClick={next} disabled={busy || r.status !== 'live'}>{label} <ArrowRight /></button>}
      </div>
      <div className="panel-body stack" style={{ gap: 14 }}>
        {s.phase === 'question' && <TimeBar leftMs={leftMs} limitMs={limitMs} />}
        {(s.phase === 'question' || s.phase === 'reveal') && (
          <>
            <QuestionText q={s.question} />
            <AnswerTiles q={s.question} selected={[]} reveal={s.reveal} showCounts />
            {s.reveal?.explanation && <p className="small muted">{s.reveal.explanation}</p>}
          </>
        )}
        {(s.phase === 'leaderboard' || s.phase === 'finished') && s.standingsHidden && (
          <p className="muted">The leaderboard is {s.standingsHidden}, so the standings are not shown here or to teams. Admins can see them on the Leaderboard page.</p>
        )}
        {(s.phase === 'leaderboard' || s.phase === 'finished') && <StandingsList rows={s.phase === 'finished' ? s.standings.map((x) => ({ ...x, moved: 0 })) : s.standings} />}
      </div>
    </section>
  );
}
