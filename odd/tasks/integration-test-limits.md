# Integration test limits: named checks and limits that fire

Branch: `test/integration-probe-limits` from `main` (`5daaf14`) | Delivery: ask-on-risk | Runner: `corepack pnpm test`, `corepack pnpm test:integration`

## Specs

- S1: Each probe of the integration test runs as its own named subtest with its own time limit, so the report shows what each one takes.
- S2: A probe that passes its limit fails naming it, even if it ignores SIGTERM, and the test database container is removed.
- S3: Same checks, order, environment, per-probe limits and output rules as before. The first failure still stops the run.
- S4: The only overall limit is 5 minutes in the runner, as a safety net. The 90 s test limit, which could not interrupt the checks, is removed.
- S5: Out of scope: parallel runs, more containers, changes to the probes.

## Tasks

- T1 [S1-S4] inline — complete — named checks and limits; high-risk item 5

## Log

- L1: User: "si, diseña" (design separating the integration test), then "si, implimentalo".
- Found before: the test body awaits only the container start and then blocks, so its 90 s limit never fired; the runner's 120 s kill was the real one and it skips cleanup. The CI step took about 70 s.
- Change from the proposal: it also included running probes without blocking. Not needed: each probe's `spawnSync` limit already kills it, and a failed assertion runs the cleanup.
- Engram mirror pending: memory writes are blocked by the auto mode check.
- T1 evidence: the runner test failed first (the module did not exist), then passed. A deliberately slow check that ignored SIGTERM, with a 2 s limit, failed naming itself, stopped the run and left no container.
- Independent verification: no blockers; S1-S5 met, with the spawns and assertions of the old and new test matching in order, arguments, environment and limits. Its notes were fixed: failures from too much output or a signal now name the check and are tested, the leftover hint lists stopped containers, and "could never fire" was corrected (the old limit could fire only while the container was starting).
- Limit, as before this change: when the runner limit is reached, the test process keeps running on its own and its container is left behind.
- Native review of `506dd13` (high, item 5; resilience and reliability lenses; granted by the user): approved and acknowledged. Non-blocking: SIGKILL gives a timed-out probe no chance to clean up (both lenses); without the 90 s limit, a stall the container's own startup limit does not cover ends at the runner's 300 s kill, which skips cleanup; failure messages are worded differently, and nothing matches on the old ones; no automated test covers stopping at the first failed check (the independent verification did, by injecting failures). Checked: no probe nor the API installs a signal handler, so the previous SIGTERM also ended them without cleanup.
- L2: User: "si" (2026-11-28: push and open one pull request, accepting that it exceeds about 400 changed lines). That pull request holds `506dd13`, `f6e2469` and this record.
