/**
 * Reference behaviour of the demonstration problems, used ONLY by the mock Judge0 adapter so
 * that tests and local demos can exercise the full pipeline without executing code.
 * Real evaluation always goes through Judge0.
 */
type Solver = (stdin: string) => string;

const ints = (s: string) => s.trim().split(/\s+/).filter(Boolean).map(Number);

export const SOLVERS: Record<string, Solver> = {
  'pair-sum': (s) => {
    const [n, k, ...a] = ints(s);
    let c = 0;
    for (let i = 0; i < n!; i++) for (let j = i + 1; j < n!; j++) if (a[i]! + a[j]! === k) c++;
    return `${c}\n`;
  },
  'bracket-check': (s) => {
    const lines = s.split('\n').map((l) => l.trim());
    const t = Number(lines[0]);
    const out: string[] = [];
    const pair: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
    for (let i = 1; i <= t; i++) {
      const st: string[] = [];
      let ok = true;
      for (const ch of lines[i] ?? '') {
        if ('([{'.includes(ch)) st.push(ch);
        else if (')]}'.includes(ch)) {
          if (st.pop() !== pair[ch]) {
            ok = false;
            break;
          }
        }
      }
      out.push(ok && st.length === 0 ? 'YES' : 'NO');
    }
    return out.join('\n') + '\n';
  },
  'max-streak': (s) => {
    const [n, ...a] = ints(s);
    let best = -Infinity;
    let cur = 0;
    for (let i = 0; i < n!; i++) {
      cur = Math.max(a[i]!, cur + a[i]!);
      best = Math.max(best, cur);
    }
    return `${best}\n`;
  },
  palindrome: (s) => {
    const w = s.trim();
    return (w === [...w].reverse().join('') ? 'YES' : 'NO') + '\n';
  },
  fibonacci: (s) => {
    const n = Number(s.trim());
    const out: number[] = [];
    let a = 0;
    let b = 1;
    for (let i = 0; i < n; i++) {
      out.push(a);
      [a, b] = [b, a + b];
    }
    return out.join(' ') + '\n';
  },
  factorial: (s) => {
    let r = 1n;
    for (let i = 2n; i <= BigInt(s.trim()); i++) r *= i;
    return `${r}\n`;
  },
  'prime-check': (s) => {
    const n = Number(s.trim());
    let p = n >= 2;
    for (let i = 2; i * i <= n; i++) if (n % i === 0) p = false;
    return (p ? 'PRIME' : 'NOT PRIME') + '\n';
  },
  'reverse-number': (s) => `${Number([...s.trim()].reverse().join(''))}\n`,
  'spiral-matrix': (s) => {
    const [r, c, ...v] = ints(s);
    const m = Array.from({ length: r! }, (_, i) => v.slice(i * c!, i * c! + c!));
    const out: number[] = [];
    let top = 0, bottom = r! - 1, left = 0, right = c! - 1;
    while (top <= bottom && left <= right) {
      for (let j = left; j <= right; j++) out.push(m[top]![j]!);
      top++;
      for (let i = top; i <= bottom; i++) out.push(m[i]![right]!);
      right--;
      if (top <= bottom) {
        for (let j = right; j >= left; j--) out.push(m[bottom]![j]!);
        bottom--;
      }
      if (left <= right) {
        for (let i = bottom; i >= top; i--) out.push(m[i]![left]!);
        left++;
      }
    }
    return out.join(' ') + '\n';
  },
  'longest-unique': (s) => {
    const w = s.split('\n')[0]!.replace(/\r/g, '');
    const last = new Map<string, number>();
    let best = 0;
    let start = 0;
    [...w].forEach((ch, i) => {
      if (last.has(ch) && last.get(ch)! >= start) start = last.get(ch)! + 1;
      last.set(ch, i);
      best = Math.max(best, i - start + 1);
    });
    return `${best}\n`;
  },
};

export function mockSolverFor(slug: string): Solver | undefined {
  return SOLVERS[slug];
}
