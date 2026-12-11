/**
 * Relay coding phase / slot model. Default: 10 min brainstorm, 20 min relay split into 4
 * hand-off slots, 10 min integration. Works for teams of 2, 3 or 4: members rotate through
 * slots in member order (slot i -> member i mod n).
 */
export interface RelayPhases {
  brainstormSec: number;
  relaySec: number;
  integrationSec: number;
  slots: number;
}

export type RelayPhase = 'brainstorm' | 'relay' | 'integration' | 'over';

export function totalRelaySec(p: RelayPhases) {
  return p.brainstormSec + p.relaySec + p.integrationSec;
}

export function buildSchedule(memberIds: string[], slots: number): { slot: number; userId: string }[] {
  if (memberIds.length === 0) throw new Error('Team has no members');
  return Array.from({ length: slots }, (_, i) => ({ slot: i, userId: memberIds[i % memberIds.length]! }));
}

export interface RelayPosition {
  phase: RelayPhase;
  slot: number | null;
  /** Seconds remaining in the current phase (or slot during relay). */
  phaseRemainingSec: number;
  slotStartSec: number | null;
  slotEndSec: number | null;
}

/** Where the team is given elapsed (unpaused) seconds since round start. */
export function relayPosition(p: RelayPhases, elapsed: number, manualSlot: number | null = null): RelayPosition {
  const slotLen = p.relaySec / p.slots;
  if (elapsed < p.brainstormSec) return { phase: 'brainstorm', slot: null, phaseRemainingSec: p.brainstormSec - elapsed, slotStartSec: null, slotEndSec: null };
  const relayStart = p.brainstormSec;
  const relayEnd = relayStart + p.relaySec;
  if (elapsed < relayEnd) {
    const autoSlot = Math.min(p.slots - 1, Math.floor((elapsed - relayStart) / slotLen));
    const slot = manualSlot ?? autoSlot;
    const start = relayStart + slot * slotLen;
    const end = start + slotLen;
    return {
      phase: 'relay',
      slot,
      phaseRemainingSec: manualSlot === null ? Math.max(0, Math.ceil(end - elapsed)) : Math.max(0, Math.ceil(relayEnd - elapsed)),
      slotStartSec: start,
      slotEndSec: end,
    };
  }
  const end = relayEnd + p.integrationSec;
  if (elapsed < end) return { phase: 'integration', slot: null, phaseRemainingSec: Math.ceil(end - elapsed), slotStartSec: null, slotEndSec: null };
  return { phase: 'over', slot: null, phaseRemainingSec: 0, slotStartSec: null, slotEndSec: null };
}

/**
 * Who may write code right now.
 *  - brainstorm: nobody edits code (discussion only)
 *  - relay: only the member scheduled for the active slot
 *  - integration: any team member, one at a time via a short renewable lease
 */
export function editorFor(pos: RelayPosition, schedule: { slot: number; userId: string }[]): { mode: 'none' | 'slot' | 'lease'; userId: string | null } {
  if (pos.phase === 'relay' && pos.slot !== null) return { mode: 'slot', userId: schedule.find((s) => s.slot === pos.slot)?.userId ?? null };
  if (pos.phase === 'integration') return { mode: 'lease', userId: null };
  return { mode: 'none', userId: null };
}
