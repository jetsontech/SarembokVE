# SarembokVE Black-Box QA

Run the six-phase local end-user check from the repository root:

```powershell
node qa-harness/run.mjs
```

The runner records one browser video covering the phase dashboard and the local SarembokVE UI journey. It also writes `report.json` and a final UI screenshot under `qa-harness/artifacts/<run-id>/`. The same command runs in the `SarembokVE Black-Box QA` GitHub Actions workflow, which uploads those artifacts for 14 days.

## What It Checks

1. CLI help, OpenShell status, local cluster status, and MCP tool listing.
2. The real `spec` and `audit` CLI against a local deterministic mock API, including a simulated breaking field-type change and non-zero gate result.
3. Policy-only probes for protected paths and environment-dump commands. `openshell verify` evaluates policy; it does not execute the probe.
4. Concurrent, read-only local cluster status and pending-HITL listing.
5. The local frontend: explicit docs opening, contextual “open it in a new tab” follow-up, and the blocked-popup link fallback.
6. The status page against successful endpoint fixtures and a simulated Cloudflare challenge, including the production spec response shape.

No production endpoint, account token, secret, runtime database, worker, or GPU is touched. The local UI's production WebSocket connection is intercepted. The drift endpoint is mocked locally. The report explicitly records that actual remote worker enrollment/failover and destructive resource-limit behavior are not tested by this safe default run.

For staging-only worker lifecycle or resource-limit tests, use a dedicated disposable cluster with isolated credentials and state. Do not point destructive tests at `sarembok.com`.
