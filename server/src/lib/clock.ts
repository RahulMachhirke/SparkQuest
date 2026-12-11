/**
 * Server-authoritative clock. All deadline logic reads time from here, never from clients.
 * The controllable variant exists for accelerated simulations and is refused in production
 * (see env.ts).
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

export class TestClock implements Clock {
  private offsetMs = 0;
  now() {
    return new Date(Date.now() + this.offsetMs);
  }
  advance(ms: number) {
    this.offsetMs += ms;
  }
  set(date: Date) {
    this.offsetMs = date.getTime() - Date.now();
  }
  reset() {
    this.offsetMs = 0;
  }
}
