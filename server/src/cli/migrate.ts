import { createContext } from '../runtime.js';
import { bootstrap } from '../engine.js';

const ctx = createContext();
const applied = await bootstrap(ctx);
console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
await ctx.sql.end();
