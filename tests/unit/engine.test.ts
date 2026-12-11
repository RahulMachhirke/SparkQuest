import { describe, expect, it } from 'vitest';
import { acceptingWork, allowedActions, nextStatus, remainingSec } from '../../server/src/domain/timing';
import { buildSchedule, editorFor, relayPosition } from '../../server/src/domain/relay';
import { rankTeams, selectTopN, tiesAffectingPlaces } from '../../server/src/domain/ranking';
import { mapJudgeLanguages } from '../../server/src/domain/languages';
import { parseCompetitionConfig, parseRoundConfig } from '../../server/src/domain/config';

const now = new Date('2026-12-20T10:00:00Z');
const live = (secLeft: number) => ({ status: 'live' as const, durationSec: 1800, startedAt: now, endsAt: new Date(now.getTime() + secLeft * 1000), remainingAtPauseSec: null });

describe('timing', () => {
  it('remaining while live / paused / before start', () => {
    expect(remainingSec(live(90), now)).toBe(90);
    expect(remainingSec(live(90), now, 30)).toBe(120);
    expect(remainingSec({ ...live(0), status: 'paused', endsAt: null, remainingAtPauseSec: 42 }, now)).toBe(42);
    expect(remainingSec({ ...live(0), status: 'ready', endsAt: null }, now)).toBe(1800);
    expect(remainingSec(live(-5), now)).toBe(0);
  });
  it('accepts work strictly before deadline only', () => {
    expect(acceptingWork(live(1), now)).toBe(true);
    expect(acceptingWork(live(0), now)).toBe(false);
    expect(acceptingWork(live(0), now, 10)).toBe(true);
    expect(acceptingWork({ ...live(100), status: 'paused' }, now)).toBe(false);
  });
  it('lifecycle transitions are validated', () => {
    expect(nextStatus('ready', 'start')).toBe('live');
    expect(nextStatus('live', 'pause')).toBe('paused');
    expect(nextStatus('paused', 'end')).toBe('ended');
    expect(() => nextStatus('draft', 'start')).toThrow(/Cannot start/);
    expect(() => nextStatus('published', 'start')).toThrow();
    expect(() => nextStatus('ended', 'resume')).toThrow();
    expect(allowedActions('live').sort()).toEqual(['end', 'pause']);
  });
});

describe('relay', () => {
  const p = { brainstormSec: 600, relaySec: 1200, integrationSec: 600, slots: 4 };
  it('schedule rotates for 2, 3, 4 members', () => {
    expect(buildSchedule(['a', 'b'], 4).map((s) => s.userId)).toEqual(['a', 'b', 'a', 'b']);
    expect(buildSchedule(['a', 'b', 'c'], 4).map((s) => s.userId)).toEqual(['a', 'b', 'c', 'a']);
    expect(buildSchedule(['a', 'b', 'c', 'd'], 4).map((s) => s.userId)).toEqual(['a', 'b', 'c', 'd']);
    expect(() => buildSchedule([], 4)).toThrow();
  });
  it('phases and slots', () => {
    expect(relayPosition(p, 0).phase).toBe('brainstorm');
    expect(relayPosition(p, 599).phase).toBe('brainstorm');
    expect(relayPosition(p, 600)).toMatchObject({ phase: 'relay', slot: 0, phaseRemainingSec: 300 });
    expect(relayPosition(p, 1199)).toMatchObject({ phase: 'relay', slot: 1 });
    expect(relayPosition(p, 1799)).toMatchObject({ phase: 'relay', slot: 3, phaseRemainingSec: 1 });
    expect(relayPosition(p, 1800).phase).toBe('integration');
    expect(relayPosition(p, 2400).phase).toBe('over');
  });
  it('manual hand-off overrides automatic slot', () => {
    expect(relayPosition(p, 650, 2)).toMatchObject({ phase: 'relay', slot: 2 });
  });
  it('editor permissions', () => {
    const sched = buildSchedule(['a', 'b', 'c'], 4);
    expect(editorFor(relayPosition(p, 100), sched)).toEqual({ mode: 'none', userId: null });
    expect(editorFor(relayPosition(p, 1300), sched)).toEqual({ mode: 'slot', userId: 'c' });
    expect(editorFor(relayPosition(p, 1700), sched)).toEqual({ mode: 'slot', userId: 'a' });
    expect(editorFor(relayPosition(p, 2000), sched)).toEqual({ mode: 'lease', userId: null });
  });
});

describe('ranking', () => {
  const W = { r1: 1, r2: 1 };
  const row = (teamId: string, r1: number, r2: number, extra: Record<string, number> = {}) => ({ teamId, code: teamId, roundScores: { r1, r2, ...extra }, pending: false });
  it('competition ranking with ties', () => {
    const rows = rankTeams([row('A', 10, 5), row('B', 8, 7), row('C', 20, 0), row('D', 1, 1)], { weights: W, tieBreakers: [], resolutions: [] });
    expect(rows.map((r) => [r.teamId, r.rank, r.tied])).toEqual([['C', 1, false], ['A', 2, true], ['B', 2, true], ['D', 4, false]]);
    expect(tiesAffectingPlaces(rows, 3)).toHaveLength(1);
  });
  it('weights apply', () => {
    const rows = rankTeams([row('A', 10, 0), row('B', 0, 6)], { weights: { r1: 0.5, r2: 1 }, tieBreakers: [], resolutions: [] });
    expect(rows[0]!.teamId).toBe('B');
  });
  it('tiebreak round resolves tie only where both have sprint score', () => {
    const rows = rankTeams([row('A', 10, 5, { tiebreak: 3 }), row('B', 8, 7, { tiebreak: 9 }), row('C', 7, 8)], {
      weights: W, tieBreakers: ['tiebreak_round'], resolutions: [],
    });
    expect(rows.map((r) => [r.teamId, r.rank])).toEqual([['B', 1], ['A', 2], ['C', 2]]);
  });
  it('round criterion', () => {
    const rows = rankTeams([row('A', 10, 5), row('B', 8, 7)], { weights: W, tieBreakers: ['round:r2'], resolutions: [] });
    expect(rows.map((r) => [r.teamId, r.rank, r.resolvedBy])).toEqual([['B', 1, null], ['A', 2, 'round:r2']]);
  });
  it('organiser resolution', () => {
    const rows = rankTeams([row('A', 10, 5), row('B', 8, 7)], { weights: W, tieBreakers: [], resolutions: [{ orderedTeamIds: ['B', 'A'], method: 'coin' }] });
    expect(rows.map((r) => [r.teamId, r.rank])).toEqual([['B', 1], ['A', 2]]);
  });
  it('selectTopN reports boundary ties', () => {
    const rows = rankTeams([row('A', 9, 0), row('B', 5, 0), row('C', 5, 0), row('D', 1, 0)], { weights: W, tieBreakers: [], resolutions: [] });
    expect(selectTopN(rows, 2)).toEqual({ selected: ['A'], boundaryTie: [rows[1], rows[2]] });
    expect(selectTopN(rows, 3).boundaryTie).toBeNull();
  });
});

describe('language discovery', () => {
  it('maps by name, prefers newest, never assumes ids', () => {
    const m = mapJudgeLanguages([
      { id: 70, name: 'Python (2.7.17)' },
      { id: 71, name: 'Python (3.8.1)' },
      { id: 92, name: 'Python (3.11.2)' },
      { id: 54, name: 'C++ (GCC 9.2.0)' },
      { id: 105, name: 'C++ (GCC 14.1.0)' },
      { id: 50, name: 'C (GCC 9.2.0)' },
      { id: 62, name: 'Java (OpenJDK 13.0.1)' },
    ]);
    expect(m.python?.id).toBe(92);
    expect(m.cpp?.id).toBe(105);
    expect(m.c?.id).toBe(50);
    expect(m.java?.id).toBe(62);
  });
  it('missing language stays unmapped', () => {
    expect(mapJudgeLanguages([{ id: 1, name: 'Bash (5.0.0)' }])).toEqual({});
  });
});

describe('config defaults', () => {
  it('proposal defaults', () => {
    const c = parseCompetitionConfig({});
    expect(c.fees).toEqual({ host: 50, external: 100 });
    expect(c.prizes.reduce((s, p) => s + p.amount, 0)).toBe(15000);
    expect(c.capacity).toBe(15);
    expect(c.teamSize).toEqual({ min: 2, max: 4 });
    expect(c.qualification.method).toBe('none');
  });
  it('round config merges common + kind', () => {
    const r = parseRoundConfig('relay', { weight: 2 });
    expect(r.weight).toBe(2);
    expect(r.brainstormSec + r.relaySec + r.integrationSec).toBe(2400);
    expect(r.slots).toBe(4);
  });
});
