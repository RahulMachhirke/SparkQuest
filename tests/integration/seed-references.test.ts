/**
 * Compiles and runs the shipped demonstration programs (reference fixes and buggy starters)
 * with local toolchains, checking them against the stored test data. This runs only the
 * project's own seed content — participant code is never executed outside Judge0.
 * Skips languages whose toolchain is missing.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLIND_TASKS, BUG_HUNT, RELAY_PROBLEM, SPRINT_PROBLEM } from '../../server/src/seed/problems';
import { compareOutput } from '../../server/src/domain/scoring';

const has = (cmd: string) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
const toolchains: Record<string, boolean> = { python: has('python3'), c: has('gcc'), cpp: has('g++'), java: has('javac') && has('java') };

function build(lang: string, source: string): { run: (stdin: string) => { stdout: string; ok: boolean } } | { compileError: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'anvay-ref-'));
  try {
    if (lang === 'python') {
      const f = path.join(dir, 'main.py');
      writeFileSync(f, source);
      const chk = spawnSync('python3', ['-m', 'py_compile', f]);
      if (chk.status !== 0) return { compileError: chk.stderr.toString() };
      return { run: (stdin) => exec('python3', [f], stdin) };
    }
    if (lang === 'c' || lang === 'cpp') {
      const f = path.join(dir, lang === 'c' ? 'main.c' : 'main.cpp');
      writeFileSync(f, source);
      const out = path.join(dir, 'a.out');
      const r = spawnSync(lang === 'c' ? 'gcc' : 'g++', ['-O2', '-o', out, f]);
      if (r.status !== 0) return { compileError: r.stderr.toString() };
      return { run: (stdin) => exec(out, [], stdin) };
    }
    const f = path.join(dir, 'Main.java');
    writeFileSync(f, source);
    const r = spawnSync('javac', [f]);
    if (r.status !== 0) return { compileError: r.stderr.toString() };
    return { run: (stdin) => exec('java', ['-cp', dir, 'Main'], stdin) };
  } catch (e: any) {
    return { compileError: String(e) };
  }
}

function exec(cmd: string, args: string[], stdin: string) {
  const r = spawnSync(cmd, args, { input: stdin, timeout: 20000, maxBuffer: 64 * 1024 * 1024 });
  return { stdout: r.stdout?.toString() ?? '', ok: r.status === 0 };
}

const all = [...BUG_HUNT, ...BLIND_TASKS, RELAY_PROBLEM, SPRINT_PROBLEM];

describe('seed reference solutions pass their own tests', () => {
  for (const p of all) {
    for (const [lang, src] of Object.entries(p.version.referenceSolution)) {
      it.skipIf(!toolchains[lang])(`${p.slug} [${lang}]`, () => {
        const b = build(lang, src);
        if ('compileError' in b) throw new Error(b.compileError);
        for (const t of p.version.tests) {
          const r = b.run(t.input);
          expect(r.ok, `${p.slug} ${lang} crashed on test ${t.kind}`).toBe(true);
          expect(compareOutput(r.stdout, t.expectedOutput, p.version.compareMode, p.version.floatTolerance), `${p.slug} ${lang} test ${t.kind}: got ${r.stdout.slice(0, 80)}`).toBe(true);
        }
      }, 120000);
    }
  }
});

describe('Bug Hunt starters are actually broken', () => {
  for (const p of BUG_HUNT) {
    for (const [lang, src] of Object.entries(p.version.starterCode)) {
      it.skipIf(!toolchains[lang])(`${p.slug} [${lang}] fails`, () => {
        const b = build(lang, src);
        if ('compileError' in b) return; // a planted syntax error is a valid failure
        const allPass = p.version.tests.every((t) => {
          const r = b.run(t.input);
          return r.ok && compareOutput(r.stdout, t.expectedOutput, p.version.compareMode);
        });
        expect(allPass).toBe(false);
      }, 120000);
    }
  }
});

void execFileSync;
