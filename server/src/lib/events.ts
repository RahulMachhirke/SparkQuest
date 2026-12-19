import { EventEmitter } from 'node:events';
import type { Db, Sql } from './db.js';

/**
 * Change notifications. Payloads only name what changed ("topic"); clients refetch through
 * the authorised API. Nothing sensitive is ever broadcast.
 *
 * Topics: round, quiz, leaderboard, announcement, team:<id>, relay:<teamId>, submission:<teamId>, staff
 */
export const CHANNEL = 'anvay_events';

export class EventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(1000);
  }
  /** Publish across processes through Postgres NOTIFY (delivered after commit). */
  async publish(db: Db, topic: string) {
    await db`select pg_notify(${CHANNEL}, ${JSON.stringify({ topic, at: Date.now() })})`;
  }
  /** Deliver locally (used when LISTEN is not available). */
  local(topic: string) {
    this.emit('event', { topic, at: Date.now() });
  }
  async listen(sql: Sql, onError?: (e: unknown) => void) {
    await sql.listen(
      CHANNEL,
      (payload) => {
        try {
          this.emit('event', JSON.parse(payload));
        } catch (e) {
          onError?.(e);
        }
      },
    );
  }
}
