# ANVAY judge runner

A Judge0-compatible code runner for machines where Judge0 itself cannot run. Judge0 1.13 needs
cgroup v1, and current Linux distributions only have cgroup v2.

It implements the part of the Judge0 CE API that ANVAY uses: `/about`, `/languages`, `/workers`,
`/submissions` and `/submissions/batch`. Each test runs in a new Docker container with:

- no network
- a read-only root filesystem and no Linux capabilities
- an unprivileged user
- 1 CPU, 64 processes and a hard memory limit with no swap
- an 8 MB output cap
- a wall-clock kill

## Run

```bash
docker pull python:3.12-slim gcc:14 eclipse-temurin:21-jdk
RUNNER_TOKEN=change-me npm run judge:local          # listens on 127.0.0.1:2358
```

Then set these in ANVAY's `.env`:

```
JUDGE0_MODE=http
JUDGE0_URL=http://localhost:2358
JUDGE0_AUTH_HEADER=X-Auth-Token
JUDGE0_AUTH_TOKEN=change-me
```

## Rules

- Never run it on the machine that serves ANVAY in production. It talks to the Docker daemon,
  which is root-equivalent. Put it on a separate judge machine. Expose it with `RUNNER_HOST=0.0.0.0`
  only behind a firewall that admits just the ANVAY worker, and always set `RUNNER_TOKEN`.
- Languages: Python 3.12, C and C++ (GCC 14), Java 21 (`public class Main`).
- Verified locally on 2026-12-11: every reference solution passed in every language through the full
  ANVAY pipeline. Checked cases: TLE, memory kill, network blocked, missing token rejected with 401.
