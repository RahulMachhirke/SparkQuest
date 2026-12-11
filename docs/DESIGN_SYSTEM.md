# Design system

## Direction

Three directions were mocked (`docs/design-explorations/workspace.html`; the screenshots were
removed on 2026-12-12 and are in git history before that date):

- **A — dark IDE.** Familiar to programmers, but washes out on lab projectors and bright rooms, and
  long dark sessions tire eyes during a 45-minute round.
- **B — editorial, red rules.** Strong identity, but red as the brand colour collides with red as
  "wrong answer" and "error" — the most important signal on the screen.
- **C — workbench (chosen).** Warm light neutrals, hairline structure and one ignition-orange accent.
  Reads well on lab monitors and projectors, keeps red free for errors, and lets verdicts and the
  timer carry the colour.

## Tokens (`web/src/styles/app.css`)

- Surfaces: `--bg #f6f5f2`, `--surface #fbfaf8`, `--raised #fff`, `--sunken #f1efea`; lines `--line`, `--line-strong`.
- Ink: `--ink #1b1b1f` down to `--ink-4`. Body text uses `--ink`/`--ink-2`; `--ink-3` only for secondary text (≥4.5:1).
- Accent: `--accent #d9480f` for the live signal, primary emphasis and brand marks; `--accent-text` for small accent text.
- Semantic: ok (green), err (red), warn (amber), info (blue), each with a soft background.
- Type: IBM Plex Sans, IBM Plex Sans Devanagari (for अन्वय), IBM Plex Mono for code, codes, timers and numbers.
- Scale: 12 / 13 / 14 / 16 / 20 / 26 / 36 / 56 px. Spacing on a 4 px grid.

## Rules

- Status is a coloured dot plus a word, never a pill.
- One accent per screen region. No gradients, glows or decorative icons.
- Numbers use tabular figures; timers and team codes are monospace.
- Every destructive or competition-changing action has a confirmation that says what will happen, and a reason when it is audited.
- Mock mode, paused and ended states are always shown as a full-width strip, never only as a toast.

## v2 refresh (2026-12-11, after checkpoint feedback)

The organisers asked for a more modern look. Changes from direction C:

- Inter (UI) and JetBrains Mono (code) replace IBM Plex; Plex Devanagari stays for अन्वय.
- Light **and dark** themes. Defaults to the system setting; the sun/moon button in every header remembers a choice per browser. The editor's syntax colours follow the theme.
- Cards with 14 px radius and soft shadows, tinted status badges, segmented tabs, blurred sticky top bar.
- Brighter ignition orange (`#ea580c`, dark `#f26a1b`). Red is still reserved for errors.
- Home page is a single splash: a huge ANVAY wordmark whose letters rise in once, one orange sheen across the word after the intro (it does not repeat), and a slow warm aurora (orange, amber, deep orange, light orange; kept subtle at 45% opacity) drifting behind it. Only a sign-in button. Motion is disabled under `prefers-reduced-motion`.
- The hero bands (home, sign-in side panel, the live-round card) are dark in both themes.
