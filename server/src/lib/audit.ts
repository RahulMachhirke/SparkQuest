import type { Db } from './db.js';

export interface Actor {
  id: string | null;
  role: string;
  ip?: string;
}

export const SYSTEM_ACTOR: Actor = { id: null, role: 'system' };

export async function audit(db: Db, actor: Actor, action: string, targetType: string | null, targetId: string | null, data: Record<string, unknown> = {}) {
  await db`
    insert into audit_events (actor_id, actor_role, action, target_type, target_id, data, ip)
    values (${actor.id}, ${actor.role}, ${action}, ${targetType}, ${targetId}, ${db.json(data as any)}, ${actor.ip ?? null})`;
}
