# ANVAY judge runner

A Judge0-compatible code runner for machines where Judge0 itself cannot run. Judge0 1.13 needs
cgroup v1, and current Linux distributions only have cgroup v2.

It implements the part of the Judge0 CE API that ANVAY uses: `/about`, `/languages`, `/workers`,
`/submissions` and `/submissions/batch`. Each submission runs in a new Docker container with:

- no network
- a read-only root filesystem, no writable folder on the host, and no Linux capabilities
- an unprivileged user
- 1 CPU, 64 processes and a hard memory limit with no swap
- an 8 MB output cap
- a wall-clock kill

Tests sent in one batch with the same source and limits run one after another in the same container,
because starting a container takes far longer than running a test. Leftover processes and files are
removed after each test. ANVAY sends hidden tests in a separate batch from the ones teams can see.

Jobs are kept in memory. If the runner restarts, ANVAY notices the lost tests and sends them again.

## Run

```bash
docker pull python:3.12-slim
docker pull gcc:14
docker pull eclipse-temurin:21-jdk
```

Set these in `.env` (the runner reads the `RUNNER_` lines, ANVAY the others; both tokens must match):

```
JUDGE0_MODE=http
JUDGE0_URL=http://localhost:2358
JUDGE0_AUTH_HEADER=X-Auth-Token
JUDGE0_AUTH_TOKEN=change-me
RUNNER_TOKEN=change-me
RUNNER_CONCURRENCY=2          # submissions judged at once; use the number of CPUs
```

Then start it. It listens on 127.0.0.1:2358:

```bash
npm run judge:local
```

Check a judge machine with `npm run test:judge`. It runs real programs in every language, including
ones that try to break out or disturb other tests.

## Rules

- Never run it on the machine that serves ANVAY in production. It talks to the Docker daemon,
  which is root-equivalent. Put it on a separate judge machine. Expose it with `RUNNER_HOST=0.0.0.0`
  only behind a firewall that admits just the ANVAY worker, and always set `RUNNER_TOKEN`.
- Languages: Python 3.12, C and C++ (GCC 14), Java 21 (`public class Main`).
- Verified locally on 2026-12-11: every reference solution passed in every language through the full
  ANVAY pipeline. Checked cases: TLE, memory kill, network blocked, missing token rejected with 401.
