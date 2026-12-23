import { useEffect, useRef } from 'react';
import { Check, CheckSquare, Square, X } from 'lucide-react';
import { useNow } from '../lib/live';
import { TeamAvatar } from '../lib/avatars';

/** Pieces of the live quiz shared by the team screen and the host screen. */

export interface Standing {
  teamId: string;
  code: string;
  name: string;
  avatar: string | null;
  score: number;
  correct: number;
  /** null while places are hidden from teams. */
  rank: number | null;
  moved: number;
}
export interface LiveState {
  mode: 'live';
  round: { key: string; seq: number; title: string; status: string; serverNow: string };
  step: number;
  phase: 'question' | 'reveal' | 'leaderboard' | 'finished';
  index: number;
  total: number;
  maxPoints: number;
  graceMs: number;
  opensAt: string;
  closesAt: string;
  pausedLeftMs: number | null;
  autoplay: boolean;
  autoAt: string | null;
  question: { id: string; type: 'single' | 'multiple'; category: string; prompt: string; code: string | null; options: string[]; timeLimitSec: number };
  reveal: { correct: number[]; explanation: string | null; counts: number[] } | null;
  selected: number[] | null;
  result: { outcome: 'correct' | 'wrong' | 'unanswered'; points: number } | null;
  me: Standing | null;
  standingsHidden: 'frozen' | 'hidden' | null;
  standings: Standing[];
  teamCount: number;
  joined: number;
  answered: number;
  review?: { index: number; prompt: string; type: string; options: string[]; correct: number[]; selected: number[] | null; outcome: 'correct' | 'wrong' | 'unanswered'; points: number }[] | null;
}

/** Shared question clock, from server time. Reloads once the question must have closed. */
export function useQuestionClock(s: LiveState | null, reload: () => void) {
  const now = useNow(100);
  const open = s?.phase === 'question';
  const limitMs = (s?.question.timeLimitSec ?? 1) * 1000;
  const untilClose = !s || !open ? 0 : s.pausedLeftMs ?? Math.max(0, Date.parse(s.closesAt) - now);
  const ref = useRef(reload);
  ref.current = reload;
  const due = !!s && open && s.pausedLeftMs === null && now > Date.parse(s.closesAt) + s.graceMs + 150;
  useEffect(() => {
    if (due) ref.current();
  }, [due, s?.step]);
  return {
    /** Seconds until answers open; 0 once they are open. */
    leadSec: Math.ceil(Math.max(0, untilClose - limitMs) / 1000),
    leftMs: Math.min(limitMs, untilClose),
    leftSec: Math.ceil(Math.min(limitMs, untilClose) / 1000),
    limitMs,
  };
}

export function TimeBar({ leftMs, limitMs }: { leftMs: number; limitMs: number }) {
  const pct = (leftMs / limitMs) * 100;
  return (
    <div className="quiz-bar" aria-hidden="true">
      <span className={pct > 50 ? '' : pct > 25 ? 'mid' : 'low'} style={{ width: `${pct}%` }} />
    </div>
  );
}

const SHAPES = [
  <path key="0" d="M12 3 22 21H2z" />,
  <path key="1" d="M12 1.5 22.5 12 12 22.5 1.5 12z" />,
  <circle key="2" cx="12" cy="12" r="10" />,
  <rect key="3" x="3" y="3" width="18" height="18" rx="1" />,
];

export function QuestionText({ q }: { q: LiveState['question'] }) {
  return (
    <div className="panel quiz-prompt lq-prompt">
      <span className={`chip ${q.type === 'multiple' ? 'accent' : ''}`}>{q.type === 'multiple' ? 'Choose all that apply' : 'Choose one'}</span>
      <h2>{q.prompt}</h2>
      {q.code && <pre className="quiz-code mono">{q.code}</pre>}
    </div>
  );
}

export function AnswerTiles({ q, selected, reveal, showCounts, onPick }: { q: LiveState['question']; selected: number[]; reveal: LiveState['reveal']; showCounts?: boolean; onPick?: (i: number) => void }) {
  return (
    <div className="lq-tiles" role="group" aria-label="Answers">
      {q.options.map((opt, i) => {
        const mine = selected.includes(i);
        const right = reveal?.correct.includes(i) ?? false;
        const cls = reveal ? (right ? 'right' : 'dim') : !onPick && selected.length ? (mine ? 'chosen' : 'dim') : mine ? 'chosen' : '';
        return (
          <button key={i} type="button" className={`lq-tile c${i % 4} ${cls}`} disabled={!onPick} aria-pressed={mine} onClick={() => onPick?.(i)}>
            <svg className="lq-shape" viewBox="0 0 24 24" aria-hidden="true">{SHAPES[i % 4]}</svg>
            <span className="grow">{opt}{reveal && mine && <small>Your answer</small>}</span>
            {showCounts && reveal && <strong className="num lq-count" aria-label={`${reveal.counts[i]} teams`}>{reveal.counts[i]}</strong>}
            {reveal ? right ? <Check aria-label="Correct" /> : mine ? <X aria-label="Wrong" /> : null : q.type === 'multiple' && onPick ? mine ? <CheckSquare /> : <Square /> : null}
          </button>
        );
      })}
    </div>
  );
}

export function StandingsList({ rows, me }: { rows: Standing[]; me?: string }) {
  return (
    <ol className="lq-standings">
      {rows.map((r) => (
        <li key={r.teamId} className={r.teamId === me ? 'me' : ''}>
          <span className="lq-rank num">{r.rank}</span>
          <TeamAvatar avatar={r.avatar} name={r.name} size={30} />
          <span className="grow"><strong>{r.name}</strong> <span className="xs muted mono">{r.code}</span></span>
          {r.moved !== 0 && <span className={`xs num ${r.moved > 0 ? 'ok-text' : 'muted'}`} aria-label={r.moved > 0 ? `up ${r.moved}` : `down ${-r.moved}`}>{r.moved > 0 ? '▲' : '▼'} {Math.abs(r.moved)}</span>}
          <strong className="num">{r.score}</strong>
        </li>
      ))}
    </ol>
  );
}

export const ordinal = (n: number) => {
  const v = n % 100;
  return n + (v > 10 && v < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
};
