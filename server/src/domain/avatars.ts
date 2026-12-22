/**
 * Team logos are picked from a fixed set, never uploaded, so nothing unexpected reaches the
 * projector. Stored as "icon:colour", e.g. "rocket:2". The web app draws them (web/src/lib/avatars.tsx).
 */
export const AVATAR_ICONS = [
  'rocket', 'zap', 'flame', 'star', 'crown', 'ghost', 'bug', 'cpu', 'code', 'terminal', 'brain', 'atom',
  'bot', 'cat', 'dog', 'bird', 'fish', 'rabbit', 'turtle', 'squirrel', 'shield', 'swords', 'anchor', 'plane',
  'mountain', 'sun', 'moon', 'leaf', 'gem', 'heart', 'music', 'gamepad', 'puzzle', 'target', 'coffee', 'pizza',
] as const;
export const AVATAR_COLOURS = 8;

export function isAvatar(v: string): boolean {
  const [icon, colour, rest] = v.split(':');
  return rest === undefined && (AVATAR_ICONS as readonly string[]).includes(icon!) && /^[0-7]$/.test(colour ?? '');
}
