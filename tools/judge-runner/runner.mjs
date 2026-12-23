#!/usr/bin/env node
/**
 * ANVAY judge runner — a small, self-hosted service that speaks the subset of the Judge0 CE
 * HTTP API that ANVAY uses, and executes every submission inside a throwaway Docker container:
 *
 *   --network none, --read-only root, --cap-drop ALL, no-new-privileges, unprivileged user,
 *   hard memory limit (no swap), 1 CPU, 64 processes, 8 MB output files, wall-clock kill.
 *
 * Tests sent in one batch with the same source and limits share one container, one after another,
 * because starting a container costs far more than running a test. Do not mix tests whose output a
 * team may see with hidden ones in a batch: ANVAY sends those separately.
 *
 * Why it exists: stock Judge0 1.13 needs cgroup v1, which current Linux distributions
 * (systemd 256+, cgroup v2 only) no longer provide. This runner lets the real HTTP pipeline,
 * real compilers and real verdicts be exercised locally. Point ANVAY at it with
 *   JUDGE0_MODE=http  JUDGE0_URL=http://localhost:2358  JUDGE0_AUTH_TOKEN=<RUNNER_TOKEN>
 * On event day it can run on a separate machine as the judge, or real Judge0 can be used
 * instead; ANVAY does not need to know which. Never run it on the machine that serves ANVAY
 * in production: it needs access to the Docker daemon.
 *
 * Env: RUNNER_PORT (2358), RUNNER_HOST (127.0.0.1), RUNNER_TOKEN (optional; sent as X-Auth-Token),
 *      RUNNER_CONCURRENCY (4), DOCKER_BIN (docker)
 * No dependencies beyond Node 20+ and Docker.
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdtemp, writeFile, rm, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.RUNNER_PORT ?? 2358);
const HOST = process.env.RUNNER_HOST ?? '127.0.0.1';
const TOKEN = process.env.RUNNER_TOKEN ?? '';
const CONCURRENCY = Number(process.env.RUNNER_CONCURRENCY ?? 4);
const DOCKER = process.env.DOCKER_BIN ?? 'docker';
const VERSION = 'anvay-runner 1.0 (Judge0 CE API subset)';
const MAX_SOURCE = 64 * 1024;
const MAX_STDIN = 8 * 1024 * 1024;
const MAX_OUTPUT = 4 * 1024 * 1024;
const MAX_STDERR = 64 * 1024;
const RESULT_TTL_MS = 60 * 60 * 1000;
const COMPILE_TTL_MS = 15 * 60 * 1000;

const LANGS = {
  71: { name: 'Python (3.12)', image: 'python:3.12-slim', file: 'main.py', compile: null, run: 'python3 -B /prog/main.py' },
  54: { name: 'C++ (GCC 14)', image: 'gcc:14', file: 'main.cpp', compile: 'g++ -O2 -std=gnu++17 -pipe -o main main.cpp', run: '/prog/main' },
  50: { name: 'C (GCC 14)', image: 'gcc:14', file: 'main.c', compile: 'gcc -O2 -std=gnu11 -pipe -o main main.c -lm', run: '/prog/main' },
  62: { name: 'Java (OpenJDK 21)', image: 'eclipse-temurin:21-jdk', file: 'Main.java', compile: 'javac -J-Xmx384m -encoding UTF-8 Main.java', run: 'java -XX:+UseSerialGC -XX:TieredStopAtLevel=1 -XX:-UsePerfData -Xss64m -Xmx__XMX__m -cp /prog Main', jvm: true },
};

const STATUS = {
  1: 'In Queue', 2: 'Processing', 3: 'Accepted', 4: 'Wrong Answer', 5: 'Time Limit Exceeded', 6: 'Compilation Error',
  7: 'Runtime Error (SIGSEGV)', 8: 'Runtime Error (SIGXFSZ)', 9: 'Runtime Error (SIGFPE)', 10: 'Runtime Error (SIGABRT)',
  11: 'Runtime Error (NZEC)', 12: 'Runtime Error (Other)', 13: 'Internal Error', 14: 'Exec Format Error',
};

// ------------------------------------------------------------------------------------------
// Docker helpers
// ------------------------------------------------------------------------------------------
function docker(args, { timeoutMs, maxOut = 65536 }) {
  return new Promise((resolve) => {
    const p = spawn(DOCKER, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let size = 0;
    let err = '';
    let timedOut = false;
    const out = () => Buffer.concat(chunks).toString('utf8');
    p.stdout.on('data', (d) => { if (size < maxOut) { chunks.push(d); size += d.length; } });
    p.stderr.on('data', (d) => { if (err.length < 65536) err += d; });
    const name = args[args.indexOf('--name') + 1];
    const timer = setTimeout(() => {
      timedOut = true;
      spawn(DOCKER, ['rm', '-f', name], { stdio: 'ignore' });
    }, timeoutMs);
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out: out(), err, timedOut }); });
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: out(), err: String(e), timedOut }); });
  });
}

function sandboxArgs({ name, image, memMb, mounts, cmd, workdir = '/box' }) {
  return [
    'run', '--rm', '--name', name,
    '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--user', '65534:65534', '--cpus', '1', '--pids-limit', '64',
    '--memory', `${memMb}m`, '--memory-swap', `${memMb}m`,
    '--tmpfs', '/tmp:rw,exec,nosuid,size=64m',
    '--ulimit', 'fsize=8388608:8388608', '--ulimit', 'stack=67108864:67108864',
    ...mounts.flatMap(([host, inside, mode]) => ['-v', `${host}:${inside}:${mode}`]),
    '-w', workdir, '-e', 'HOME=/tmp', image, 'sh', '-c', cmd,
  ];
}

// ------------------------------------------------------------------------------------------
// Compile cache: one compilation per (language, source), shared by all tests of a submission.
// ------------------------------------------------------------------------------------------
const compiled = new Map(); // key -> { promise, at }

function compile(langId, source) {
  const key = createHash('sha256').update(`${langId}\0${source}`).digest('hex');
  const hit = compiled.get(key);
  if (hit) { hit.at = Date.now(); return hit.promise; }
  const lang = LANGS[langId];
  const promise = (async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'anvay-prog-'));
    await chmod(dir, 0o777);
    await writeFile(path.join(dir, lang.file), source, { mode: 0o644 });
    if (!lang.compile) return { ok: true, dir };
    const r = await docker(
      sandboxArgs({ name: `anvay-c-${randomUUID()}`, image: lang.image, memMb: 1024, mounts: [[dir, '/box', 'rw']], cmd: `timeout -s KILL 30s ${lang.compile} 2>&1` }),
      { timeoutMs: 40000 },
    );
    if (r.code === 0) return { ok: true, dir };
    if (r.code === 125 || r.code === -1 || r.timedOut) return { ok: false, internal: true, output: `compiler sandbox failed: ${r.err.slice(0, 500)}`, dir };
    return { ok: false, output: (r.out || r.err || `compiler exited with ${r.code}`).slice(0, 20000), dir };
  })();
  compiled.set(key, { promise, at: Date.now() });
  // A failure of the machine says nothing about the program: forget it, so a retry compiles again.
  const forget = () => compiled.delete(key);
  promise.then((c) => {
    if (!c.internal) return;
    forget();
    rm(c.dir, { recursive: true, force: true }).catch(() => {});
  }, forget);
  return promise;
}

setInterval(async () => {
  const now = Date.now();
  for (const [k, v] of compiled) {
    if (now - v.at > COMPILE_TTL_MS) {
      compiled.delete(k);
      v.promise.then((c) => rm(c.dir, { recursive: true, force: true })).catch(() => {});
    }
  }
  for (const [t, s] of subs) if (s.done && now - s.done > RESULT_TTL_MS) subs.delete(t);
}, 60000).unref();

// ------------------------------------------------------------------------------------------
// Execution
// ------------------------------------------------------------------------------------------
/**
 * Runs inside the container, once per submission. After every test it kills whatever the program
 * left running and empties the writable places, so tests cannot affect each other. Results leave
 * through docker's stdout: the container has no writable folder on the host.
 */
const sandboxScript = ({ count, limitSec, run, mark }) => `
oom() { while read -r k v; do [ "$k" = oom_kill ] && echo "$v"; done 2>/dev/null < /sys/fs/cgroup/memory.events; }
i=0
while [ $i -lt ${count} ]; do
  k0=$(oom); s=$(date +%s%N)
  timeout -s KILL ${limitSec}s ${run} < /in/$i > /tmp/.out 2> /tmp/.err
  c=$?
  kill -9 -1 2>/dev/null
  e=$(date +%s%N); k1=$(oom)
  m=$(cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo 0)
  o=; [ -f /tmp/.out ] && o=1
  echo "${mark} $i $c $(( (e - s) / 1000000 )) $m $(( \${k1:-0} - \${k0:-0} ))"
  if [ -n "$o" ]; then head -c ${MAX_OUTPUT} /tmp/.out | base64 -w0; fi; echo
  if [ -f /tmp/.err ]; then head -c ${MAX_STDERR} /tmp/.err | base64 -w0; fi; echo
  rm -rf /tmp/* /tmp/.[!.]* /dev/shm/* 2>/dev/null
  i=$((i + 1))
done`;

/** Run every test of one submission in one container. Calls `report(i, result)` for each. */
async function executeGroup(group, report) {
  const { language_id, source } = group[0];
  const lang = LANGS[language_id];
  const c = await compile(language_id, source);
  if (!c.ok) {
    const res = c.internal ? { status: 13, message: c.output } : { status: 6, compile_output: c.output };
    group.forEach((_, i) => report(i, res));
    return;
  }
  const limitSec = Math.min(Math.max(Number(group[0].cpu_time_limit) || 2, 0.5), 15);
  const memKb = Math.min(Math.max(Number(group[0].memory_limit) || 262144, 32768), 1048576);
  const memMb = Math.ceil(memKb / 1024);
  const boxMem = memMb + (lang.jvm ? 144 : 32); // the JVM, the shell and captured output need headroom
  const run = lang.run.replace('__XMX__', String(Math.max(64, Math.floor(memMb * 0.85))));

  // Normally one pass. If a program takes the whole container down, the tests after it get a new one.
  for (let first = 0; first < group.length; ) {
    const tests = group.slice(first);
    const io = await mkdtemp(path.join(tmpdir(), 'anvay-io-'));
    let r;
    const mark = `ANVAY-${randomUUID()}`;
    try {
      await chmod(io, 0o755);
      await Promise.all(tests.map((t, i) => writeFile(path.join(io, String(i)), t.stdin ?? '', { mode: 0o644 })));
      r = await docker(
        sandboxArgs({ name: `anvay-r-${randomUUID()}`, image: lang.image, memMb: boxMem, workdir: '/tmp', mounts: [[c.dir, '/prog', 'ro'], [io, '/in', 'ro']], cmd: sandboxScript({ count: tests.length, limitSec, run, mark }) }),
        { timeoutMs: tests.length * (limitSec * 1000 + 1000) + 15000, maxOut: tests.length * 2 * MAX_OUTPUT },
      );
    } finally {
      rm(io, { recursive: true, force: true }).catch(() => {});
    }
    const lines = r.out.split('\n');
    let done = 0;
    let lastPeak = 0;
    for (let at = lines.findIndex((l) => l.startsWith(mark)); at >= 0 && done < tests.length; ) {
      const [, i, code, ms, peak, ooms] = lines[at].split(' ').map(Number);
      if (i !== done || lines.length < at + 4) break; // cut off: treated as not finished
      const text = (l) => Buffer.from(l ?? '', 'base64').toString('utf8');
      report(first + i, verdict({ code, timeMs: ms, peakKb: Math.round(peak / 1024), grew: peak > lastPeak, oom: ooms > 0, limitSec, memKb, stdout: text(lines[at + 1]), stderr: text(lines[at + 2]) }, group[first + i]));
      lastPeak = peak;
      done++;
      at = lines.findIndex((l, n) => n > at && l.startsWith(mark));
    }
    if (done === tests.length) return;
    if (r.code === 137 && !r.timedOut) {
      report(first + done, { status: 12, memory: memKb, time: null, message: 'Killed: memory limit' });
      first += done + 1;
      continue;
    }
    const message = r.timedOut ? 'sandbox did not finish in time' : `sandbox error (exit ${r.code}): ${r.err.slice(0, 500)}`;
    for (let i = first + done; i < group.length; i++) report(i, { status: 13, message });
    return;
  }
}

function verdict({ code, timeMs, peakKb, grew, oom, limitSec, memKb, stdout, stderr }, sub) {
  // The peak covers the container so far. A failure is only blamed on memory if this test raised it.
  const base = { stdout, stderr, time: (timeMs / 1000).toFixed(3), memory: code === 0 || grew ? peakKb : null };
  if (code === 0) {
    if (sub.expected_output != null) {
      const norm = (s) => s.replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trimEnd();
      return { ...base, status: norm(stdout) === norm(sub.expected_output) ? 3 : 4 };
    }
    return { ...base, status: 3 };
  }
  if (oom) return { ...base, status: 12, memory: Math.max(peakKb, memKb), message: 'Killed: memory limit' };
  if (code === 137 && timeMs >= limitSec * 1000 * 0.95) return { ...base, status: 5, message: 'Time limit exceeded' };
  if (code === 137) return { ...base, status: 12, message: 'Killed (SIGKILL)' };
  if (code === 139) return { ...base, status: 7, message: 'Segmentation fault' };
  if (code === 136) return { ...base, status: 9, message: 'Floating point exception' };
  if (code === 134) return { ...base, status: 10, message: 'Aborted' };
  if (code === 153) return { ...base, status: 8, message: 'Output limit exceeded' };
  return { ...base, status: 11, message: `Exited with error status ${code}` };
}

// ------------------------------------------------------------------------------------------
// Queue
// ------------------------------------------------------------------------------------------
const subs = new Map(); // token -> submission state
const queue = [];
let working = 0;

/** Queue tests; those with the same program and limits become one job. Returns them in order. */
function enqueue(payloads) {
  const groups = new Map();
  const added = payloads.map((payload) => {
    const s = { token: randomUUID(), ...payload, status: 1, result: null, done: 0, waiters: [] };
    subs.set(s.token, s);
    const key = JSON.stringify([s.language_id, s.cpu_time_limit, s.memory_limit, s.source]);
    groups.set(key, [...(groups.get(key) ?? []), s]);
    return s;
  });
  queue.push(...groups.values());
  pump();
  return added;
}

function finish(s, result) {
  if (s.done) return;
  s.result = result;
  s.status = result.status;
  s.done = Date.now();
  delete s.source; delete s.stdin; delete s.expected_output;
  for (const w of s.waiters.splice(0)) w();
}

function pump() {
  while (working < CONCURRENCY && queue.length) {
    const group = queue.shift();
    working++;
    for (const s of group) s.status = 2;
    executeGroup([...group], (i, res) => finish(group[i], res))
      .catch((e) => { for (const s of group) finish(s, { status: 13, message: `runner error: ${e?.message ?? e}` }); })
      .finally(() => { working--; pump(); });
  }
}

const b64e = (s) => (s == null ? null : Buffer.from(s, 'utf8').toString('base64'));
const b64d = (s) => (s == null ? null : Buffer.from(String(s), 'base64').toString('utf8'));

function view(s, base64, fields) {
  const r = s.result ?? {};
  const enc = base64 ? b64e : (x) => x ?? null;
  const full = {
    token: s.token,
    status_id: s.status,
    status: { id: s.status, description: STATUS[s.status] ?? 'Unknown' },
    language_id: s.language_id,
    stdout: enc(r.stdout ?? null),
    stderr: enc(r.stderr ?? null),
    compile_output: enc(r.compile_output ?? null),
    message: enc(r.message ?? null),
    time: r.time ?? null,
    memory: r.memory ?? null,
  };
  if (!fields || fields === '*') return full;
  const keep = new Set(String(fields).split(',').map((f) => f.trim()));
  keep.add('token');
  return Object.fromEntries(Object.entries(full).filter(([k]) => keep.has(k)));
}

function validate(p, base64) {
  if (!p || typeof p !== 'object') return 'submission must be an object';
  const lang = LANGS[Number(p.language_id)];
  if (!lang) return `language_id ${p.language_id} is not supported`;
  const source = base64 ? b64d(p.source_code) : p.source_code;
  const stdin = base64 ? b64d(p.stdin) : p.stdin;
  const expected = base64 ? b64d(p.expected_output) : p.expected_output;
  if (typeof source !== 'string' || !source.length) return 'source_code is required';
  if (source.length > MAX_SOURCE) return 'source_code is too long';
  if (stdin != null && String(stdin).length > MAX_STDIN) return 'stdin is too long';
  return { language_id: Number(p.language_id), source, stdin: stdin ?? '', expected_output: expected ?? null, cpu_time_limit: p.cpu_time_limit, memory_limit: p.memory_limit };
}

// ------------------------------------------------------------------------------------------
// HTTP
// ------------------------------------------------------------------------------------------
function send(res, code, body) {
  const s = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(s) });
  res.end(s);
}

function authorised(req) {
  if (!TOKEN) return true;
  const got = Buffer.from(String(req.headers['x-auth-token'] ?? ''));
  const want = Buffer.from(TOKEN);
  return got.length === want.length && timingSafeEqual(got, want);
}

async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024 * 1024) throw Object.assign(new Error('body too large'), { http: 413 });
    chunks.push(c);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const base64 = url.searchParams.get('base64_encoded') === 'true';
  const fields = url.searchParams.get('fields');
  try {
    if (url.pathname === '/about' && req.method === 'GET') return send(res, 200, { version: VERSION, homepage: 'tools/judge-runner/README.md' });
    if (!authorised(req)) return send(res, 401, { error: 'Authentication failed' });
    if (url.pathname === '/languages' && req.method === 'GET') return send(res, 200, Object.entries(LANGS).map(([id, l]) => ({ id: Number(id), name: l.name })));
    if (url.pathname === '/workers' && req.method === 'GET') return send(res, 200, [{ queue: 'default', size: queue.length, available: CONCURRENCY, idle: CONCURRENCY - working, working, paused: 0, failed: 0 }]);

    if (url.pathname === '/submissions/batch' && req.method === 'POST') {
      const b = await body(req);
      const list = Array.isArray(b?.submissions) ? b.submissions : null;
      if (!list || list.length === 0 || list.length > 50) return send(res, 422, { error: 'submissions must be an array of 1..50 items' });
      const checked = list.map((p) => validate(p, base64));
      const added = enqueue(checked.filter((v) => typeof v !== 'string'));
      return send(res, 201, checked.map((v) => (typeof v === 'string' ? { error: v } : { token: added.shift().token })));
    }
    if (url.pathname === '/submissions/batch' && req.method === 'GET') {
      const tokens = (url.searchParams.get('tokens') ?? '').split(',').filter(Boolean).slice(0, 100);
      return send(res, 200, { submissions: tokens.map((t) => (subs.has(t) ? view(subs.get(t), base64, fields) : null)) });
    }
    if (url.pathname === '/submissions' && req.method === 'POST') {
      const v = validate(await body(req), base64);
      if (typeof v === 'string') return send(res, 422, { error: v });
      const [s] = enqueue([v]);
      if (url.searchParams.get('wait') === 'true') {
        await new Promise((r) => (s.done ? r() : s.waiters.push(r)));
        return send(res, 201, view(s, base64, fields));
      }
      return send(res, 201, { token: s.token });
    }
    const m = /^\/submissions\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (m && req.method === 'GET') {
      const s = subs.get(m[1]);
      return s ? send(res, 200, view(s, base64, fields)) : send(res, 404, { error: 'Not found' });
    }
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    return send(res, e?.http ?? 400, { error: e?.message ?? 'bad request' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`${VERSION} listening on http://${HOST}:${PORT} · concurrency ${CONCURRENCY} · auth ${TOKEN ? 'on' : 'OFF (set RUNNER_TOKEN)'}`);
});
