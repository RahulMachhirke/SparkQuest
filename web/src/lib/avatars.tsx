import { Anchor, Atom, Bird, Bot, Brain, Bug, Cat, Code, Coffee, Cpu, Crown, Dog, Fish, Flame, Gamepad2, Gem, Ghost, Heart, Leaf, Moon, Mountain, Music, Pizza, Plane, Puzzle, Rabbit, Rocket, Shield, Squirrel, Star, Sun, Swords, Target, Terminal, Turtle, Zap, type LucideIcon } from 'lucide-react';

/** Same names as server/src/domain/avatars.ts. */
export const ICONS: Record<string, LucideIcon> = {
  rocket: Rocket, zap: Zap, flame: Flame, star: Star, crown: Crown, ghost: Ghost, bug: Bug, cpu: Cpu, code: Code, terminal: Terminal, brain: Brain, atom: Atom,
  bot: Bot, cat: Cat, dog: Dog, bird: Bird, fish: Fish, rabbit: Rabbit, turtle: Turtle, squirrel: Squirrel, shield: Shield, swords: Swords, anchor: Anchor, plane: Plane,
  mountain: Mountain, sun: Sun, moon: Moon, leaf: Leaf, gem: Gem, heart: Heart, music: Music, gamepad: Gamepad2, puzzle: Puzzle, target: Target, coffee: Coffee, pizza: Pizza,
};
/** White icons stay readable on every one of these. */
export const COLOURS = ['#ea580c', '#dc2626', '#db2777', '#7c3aed', '#2563eb', '#0891b2', '#059669', '#4d7c0f'];

const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

export function TeamAvatar({ avatar, name, size = 32 }: { avatar?: string | null; name: string; size?: number }) {
  const [icon, colour] = (avatar ?? '').split(':');
  const Icon = icon ? ICONS[icon] : undefined;
  const bg = Icon ? COLOURS[Number(colour)] ?? COLOURS[0] : '#71717a';
  return (
    <span className="avatar" style={{ width: size, height: size, background: bg, fontSize: size * 0.38, borderRadius: size * 0.3 }} aria-hidden="true">
      {Icon ? <Icon width={size * 0.58} height={size * 0.58} /> : initials(name)}
    </span>
  );
}

export function AvatarPicker({ value, onChange }: { value: string | null; onChange: (v: string) => void }) {
  const [icon = 'rocket', colour = '0'] = (value ?? '').split(':');
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="avatar-colours" role="radiogroup" aria-label="Colour">
        {COLOURS.map((c, i) => (
          <button key={c} type="button" role="radio" aria-checked={String(i) === colour} aria-label={`Colour ${i + 1}`} data-tip="Choose this colour" style={{ background: c }} onClick={() => onChange(`${icon}:${i}`)} />
        ))}
      </div>
      <div className="avatar-grid" role="radiogroup" aria-label="Logo">
        {Object.entries(ICONS).map(([k, Icon]) => (
          <button key={k} type="button" role="radio" aria-checked={k === icon && !!value} aria-label={k} data-tip={`Choose the ${k} logo`} style={{ background: COLOURS[Number(colour)] }} onClick={() => onChange(`${k}:${colour}`)}>
            <Icon />
          </button>
        ))}
      </div>
    </div>
  );
}
