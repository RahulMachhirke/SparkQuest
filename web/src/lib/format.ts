export function clock(totalSec: number) {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(ss)}` : `${p(m)}:${p(ss)}`;
}

export function ago(iso: string | Date | null | undefined, now = Date.now()) {
  if (!iso) return '—';
  const s = Math.round((now - new Date(iso).getTime()) / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function time(iso: string | Date | null | undefined) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function dateTime(iso: string | Date | null | undefined) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export const VERDICT_LABEL: Record<string, string> = {
  accepted: 'Accepted',
  partial: 'Partially correct',
  wrong_answer: 'Wrong answer',
  compile_error: 'Compilation error',
  runtime_error: 'Runtime error',
  time_limit: 'Time limit exceeded',
  memory_limit: 'Memory limit exceeded',
  infra_error: 'Evaluation delayed',
  manual: 'Evaluated manually',
  ran: 'Ran',
};

export function verdictText(status: string, verdict: string | null) {
  if (status === 'queued') return 'Queued';
  if (status === 'running') return 'Running';
  if (status === 'invalidated') return 'Invalidated';
  if (status === 'infra_error') return 'Evaluation delayed';
  return verdict ? VERDICT_LABEL[verdict] ?? verdict : '—';
}

export function verdictClass(status: string, verdict: string | null) {
  if (status === 'queued' || status === 'running') return 'v-pending';
  if (status === 'infra_error') return 'v-infra_error';
  return `v-${verdict ?? 'pending'}`;
}

export const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  ready: 'Ready',
  live: 'Live',
  paused: 'Paused',
  ended: 'Ended',
  evaluating: 'Evaluating',
  under_review: 'Under review',
  published: 'Results published',
};

export function statusClass(s: string) {
  if (s === 'live') return 'live';
  if (s === 'paused') return 'warn';
  if (s === 'published') return 'ok';
  if (s === 'ended' || s === 'evaluating' || s === 'under_review') return 'info';
  return 'idle';
}

export const LANG_LABEL: Record<string, string> = { python: 'Python 3', cpp: 'C++', c: 'C', java: 'Java' };
