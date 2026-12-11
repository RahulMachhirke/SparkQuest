import { createContext } from '../runtime.js';
import { bootstrap } from '../engine.js';
import { hashPassword } from '../lib/crypto.js';

/** Usage: npm run create-admin -- <username> "<Display Name>" <password> */
const [username, displayName, password] = process.argv.slice(2);
if (!username || !displayName || !password || password.length < 10) {
  console.error('Usage: npm run create-admin -- <username> "<Display Name>" <password (10+ chars)>');
  process.exit(1);
}
const ctx = createContext();
await bootstrap(ctx);
await ctx.sql`
  insert into users (username, display_name, role, password_hash) values (${username.toLowerCase()}, ${displayName}, 'admin', ${await hashPassword(password)})
  on conflict (username) do update set password_hash = excluded.password_hash, display_name = excluded.display_name, role = 'admin', active = true`;
await ctx.sql`insert into audit_events (actor_role, action, target_type, target_id, data) values ('cli', 'staff.create_cli', 'user', ${username}, ${ctx.sql.json({ role: 'admin' })})`;
console.log(`Admin account "${username}" is ready.`);
await ctx.sql.end();
