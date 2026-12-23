import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HttpJudge } from '../../server/src/judge/http';
import { statusToVerdict } from '../../server/src/judge/types';

/**
 * The judge runner on real compilers. Needs Docker and the three images, so it only runs with
 * `npm run test:judge`. Run it on every machine that will act as the judge.
 */
const on = process.env.JUDGE_RUNNER_TEST === '1';
const TOKEN = 'runner-test-token';
const PY = 71, CPP = 54, C = 50, JAVA = 62;
const procs: ChildProcess[] = [];

async function startRunner(port: number, env: Record<string, string> = {}) {
  const p = spawn(process.execPath, ['tools/judge-runner/runner.mjs'], { env: { ...process.env, RUNNER_PORT: String(port), RUNNER_TOKEN: TOKEN, RUNNER_CONCURRENCY: '2', ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  procs.push(p);
  await new Promise<void>((res, rej) => { p.stdout!.once('data', () => res()); p.once('exit', () => rej(new Error('runner did not start'))); });
  return new HttpJudge({ baseUrl: `http://127.0.0.1:${port}`, authHeader: 'X-Auth-Token', authToken: TOKEN, timeoutMs: 10_000, maxConcurrency: 4, useBatch: true });
}

async function run(judge: HttpJudge, languageId: number, source: string, inputs: string[], o: { sec?: number; memKb?: number } = {}) {
  const tokens = await judge.submitBatch(inputs.map((stdin) => ({ languageId, source, stdin, cpuTimeLimitSec: o.sec ?? 5, memoryLimitKb: o.memKb ?? 262144 })));
  for (;;) {
    const r = await judge.getBatch(tokens);
    if (r.every((x) => x.statusId >= 3)) return r.map((x) => ({ ...x, out: x.stdout?.trim() ?? '', verdict: statusToVerdict(x, o.memKb ?? 262144) }));
    await new Promise((res) => setTimeout(res, 150));
  }
}

describe.skipIf(!on)('judge runner', () => {
  let j: HttpJudge;
  beforeAll(async () => { j = await startRunner(2391); });
  afterAll(() => procs.forEach((p) => p.kill()));

  it.each([
    ['Python', PY, 'print(int(input())*2)'],
    ['C', C, '#include <stdio.h>\nint main(){int n;scanf("%d",&n);printf("%d",n*2);}'],
    ['C++', CPP, '#include <iostream>\nint main(){int n;std::cin>>n;std::cout<<n*2;}'],
    ['Java', JAVA, 'import java.util.*;public class Main{public static void main(String[] a){System.out.println(new Scanner(System.in).nextInt()*2);}}'],
  ])('gives each %s test its own input and output', async (_n, lang, src) => {
    expect((await run(j, lang, src, ['1', '20', '300'])).map((x) => x.out)).toEqual(['2', '40', '600']);
  });

  it('judges every test on its own: slow, crashing, hungry and good ones mixed', async () => {
    const src = 'n=int(input())\nif n==1:\n  while True: pass\nif n==2: 1/0\nif n==3: x=bytearray(1<<30)\nprint("fine")';
    const r = await run(j, PY, src, ['0', '1', '2', '3', '2', '0'], { sec: 1, memKb: 131072 });
    expect(r.map((x) => x.verdict)).toEqual(['ran', 'time_limit', 'runtime_error', 'memory_limit', 'runtime_error', 'ran']);
    expect(r[5]!.out).toBe('fine');
  });

  it('clears files and background processes between tests', async () => {
    const src = `import os,time
left=[p for p in ('/tmp/x','/dev/shm/x') if os.path.exists(p)]
procs=[p for p in os.listdir('/proc') if p.isdigit() and b'python' in open('/proc/'+p+'/cmdline','rb').read() and b'timeout' not in open('/proc/'+p+'/cmdline','rb').read() and int(p)!=os.getpid() and int(p)!=1]
print(left,len(procs))
open('/tmp/x','w').write('1');open('/dev/shm/x','w').write('1')
if os.fork()==0:
  os.setsid();time.sleep(60)`;
    expect((await run(j, PY, src, ['', '', ''])).map((x) => x.out)).toEqual(['[] 0', '[] 0', '[] 0']);
  });

  it('survives a fork bomb and still judges the next test', async () => {
    const src = 'import os\nif input()=="b":\n  while True:\n    try: os.fork()\n    except OSError: pass\nprint("ok")';
    const r = await run(j, PY, src, ['b', 'a'], { sec: 1 });
    expect(r[0]!.verdict).toBe('time_limit');
    expect(r[1]!.out).toBe('ok');
  });

  it('has no writable path to the judge machine and no network', async () => {
    const src = `import os,urllib.request
def w(p):
  try: open(p,'w');return 1
  except OSError: return 0
try: urllib.request.urlopen('http://1.1.1.1',timeout=2);n=1
except OSError: n=0
print(w('/in/0'),w('/prog/main.py'),w('/etc/x'),n)`;
    expect((await run(j, PY, src, ['']))[0]!.out).toBe('0 0 0 0');
  });

  it('caps huge output and reports compile errors', async () => {
    expect((await run(j, C, '#include <stdio.h>\nint main(){for(;;)puts("xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx");}', ['']))[0]!.statusId).toBe(8);
    const bad = await run(j, C, 'int main(){ return x }', ['', '']);
    expect(bad.map((x) => x.verdict)).toEqual(['compile_error', 'compile_error']);
    expect(bad[0]!.compileOutput).toMatch(/undeclared/);
  });

  it('reports unknown tokens as lost, singly and in a batch', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    expect((await j.getBatch([id]))[0]!.lost).toBe(true);
    expect((await j.getBatch([id, id])).every((x) => x.lost)).toBe(true);
  });

  it('does not remember a failure of Docker itself', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'anvay-docker-'));
    const bin = path.join(dir, process.platform === 'win32' ? 'docker.exe' : 'docker');
    const real = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['docker'], { encoding: 'utf8' }).split(/\r?\n/).find((l) => process.platform !== 'win32' || l.endsWith('.exe'))!;
    const k = await startRunner(2392, { DOCKER_BIN: bin });
    const src = 'int main(){return 0;}';
    expect((await run(k, C, src, ['']))[0]!.verdict).toBe('infra_error');
    copyFileSync(real, bin);
    expect((await run(k, C, src, ['']))[0]!.verdict).toBe('ran');
    procs.pop()!.kill();
    await new Promise((r) => setTimeout(r, 500));
    rmSync(dir, { recursive: true, force: true });
  });
}, 60_000);
