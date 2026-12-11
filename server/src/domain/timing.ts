/**
 * Server-authoritative round timing.
 *
 * While live:   ends_at is set; remaining = ends_at - now (+ per-team extra seconds).
 * While paused: remaining_at_pause_sec holds the frozen remaining time.
 */
export type RoundStatus = 'draft' | 'scheduled' | 'ready' | 'live' | 'paused' | 'ended' | 'evaluating' | 'under_review' | 'published';

export interface RoundTimerState {
  status: RoundStatus;
  durationSec: number;
  startedAt: Date | null;
  endsAt: Date | null;
  remainingAtPauseSec: number | null;
}

export function remainingSec(r: RoundTimerState, now: Date, extraSec = 0): number {
  if (r.status === 'live' && r.endsAt) return Math.max(0, Math.floor((r.endsAt.getTime() - now.getTime()) / 1000) + extraSec);
  if (r.status === 'paused') return Math.max(0, (r.remainingAtPauseSec ?? 0) + extraSec);
  if (r.status === 'draft' || r.status === 'scheduled' || r.status === 'ready') return r.durationSec;
  return 0;
}

/** Deadline for one team as an absolute time (only meaningful while live). */
export function teamDeadline(r: RoundTimerState, extraSec = 0): Date | null {
  if (r.status !== 'live' || !r.endsAt) return null;
  return new Date(r.endsAt.getTime() + extraSec * 1000);
}

/** Can a team still act (answer, submit, edit)? Paused rounds accept nothing. */
export function acceptingWork(r: RoundTimerState, now: Date, extraSec = 0): boolean {
  if (r.status !== 'live' || !r.endsAt) return false;
  return now.getTime() < r.endsAt.getTime() + extraSec * 1000;
}

/** Seconds elapsed since start, excluding paused time. */
export function elapsedSec(r: RoundTimerState, now: Date): number {
  return Math.max(0, r.durationSec - remainingSec(r, now));
}

// ---------------------------------------------------------------------------
// Lifecycle
// ---------------------------------------------------------------------------

export type RoundAction = 'schedule' | 'ready' | 'start' | 'pause' | 'resume' | 'end' | 'evaluate' | 'review' | 'publish' | 'unpublish' | 'reopen_draft';

const transitions: Record<RoundAction, { from: RoundStatus[]; to: RoundStatus }> = {
  schedule: { from: ['draft'], to: 'scheduled' },
  ready: { from: ['draft', 'scheduled'], to: 'ready' },
  start: { from: ['ready'], to: 'live' },
  pause: { from: ['live'], to: 'paused' },
  resume: { from: ['paused'], to: 'live' },
  end: { from: ['live', 'paused'], to: 'ended' },
  evaluate: { from: ['ended'], to: 'evaluating' },
  review: { from: ['ended', 'evaluating'], to: 'under_review' },
  publish: { from: ['under_review'], to: 'published' },
  unpublish: { from: ['published'], to: 'under_review' },
  reopen_draft: { from: ['scheduled', 'ready'], to: 'draft' },
};

export function nextStatus(current: RoundStatus, action: RoundAction): RoundStatus {
  const t = transitions[action];
  if (!t) throw new Error(`Unknown action ${action}`);
  if (!t.from.includes(current)) throw new Error(`Cannot ${action} a round that is ${current.replace('_', ' ')}`);
  return t.to;
}

export function allowedActions(current: RoundStatus): RoundAction[] {
  return (Object.keys(transitions) as RoundAction[]).filter((a) => transitions[a].from.includes(current));
}

/** Rounds whose content participants may load. */
export function contentVisible(status: RoundStatus): boolean {
  return status === 'live' || status === 'paused' || status === 'ended' || status === 'evaluating' || status === 'under_review' || status === 'published';
}
