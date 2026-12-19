# Runtime diagnostics and CPU recovery

These commands describe the hosted Enterprise runtime. A local CLI installation has its own version and configuration.

## Choose a workspace

Use [Simple Chat](https://sarembok.com/legacy?mode=simple) for everyday questions and voice. [Cockpit](https://sarembok.com/legacy?mode=cockpit) exposes tasks and history. [Frontier Console](https://sarembok.com/?chat=1) provides chat and API tools. Command Center is a separate private operator application.

## Check the runtime

Send one question or command at a time in chat. Only recognized whole questions use the direct diagnostic path. Other wording can reach a model.

| Question | Command | How to read the result |
| --- | --- | --- |
| Are you online? | `/health` | Runtime status, build revision, uptime and task counts. Counts alone cannot establish scheduler health. |
| How many GPU workers are online? | `/workers` | Worker registry counts. A CPU worker can be online with zero GPUs. |
| Is your memory healthy? | `/memory` | Database status and integrity. Test recall separately. |
| Which model are you using? | `/providers` | Configuration and previous success. A fresh inference test is separate. |
| What tools do you have? | `/capabilities` | Declared tools. Check individual executions and project state separately. |
| What is your status? | `/diagnostics` | Combined snapshot including the cached browser observation, when available. |
| Can you browse the web? | `/connectivity` | Fixed Chromium probe of https://httpbin.org/uuid with a unique query and UUID validation. Repeat after a few seconds if pending. Cached for up to 60 seconds. |

Use `/runtime` for a build and state snapshot. Copy a returned ID into `/receipt <id>` in the same session. Keep the ID private. Lookup can fail after session changes, storage errors or retention limits. The runtime prunes entries on write after seven days or beyond 2,048 recent records. A receipt describes recorded observations. It cannot independently establish every model claim. Operator authentication is required for `/audit`. Never enter credentials in chat.

## CPU arithmetic

The optional Enterprise worker accepts two bounded numeric operands and one of add, subtract, multiply or divide. It runs jobs serially. An operator submits a CreateTask request with the following parameters through an authenticated runtime connection. Supply authentication separately from this example.

```json
{"taskType":"compute","requiredCapability":"cpu_arithmetic","payload":{"operation":"subtract","a":17,"b":8,"retryOnRestart":true}}
```

Check GetTask with the returned taskId. Success requires COMPLETED and result.result equal to 9. A task may wait for an eligible worker. No GPU, inference, host commands or web automation are provided by this worker.

PR #37 in Enterprise allows one requeue of eligible opted-in arithmetic when the same worker ID authenticates again. A supervisor must restart the process. Work interrupted after calculation may execute twice. Duplicate completion and late failure reports are rejected for completed tasks. A second interruption can require operator intervention. Keep external actions outside this retry path.

## Operator reports

Enterprise builds with report support accept two additional operator jobs on the same serial queue. Use only non-sensitive examples. Task data persists in SQLite and may appear in task listings. Verify the deployed build before use.

Replace the arithmetic payload with `{"operation":"document_stats","data":"one two\nthree","retryOnRestart":true}` for line, whitespace-delimited word and Unicode character counts (1–4096 UTF-8 bytes). For a numeric summary use `{"operation":"numeric_report","data":[2,4,6],"retryOnRestart":true}` for count, minimum, maximum, total and mean (1–256 finite numbers with magnitude at most 10¹²). Report jobs accept no extra fields. The runtime recomputes the result before completion. The checksum covers the JSON object containing operation and metrics, serialized by Python with sorted keys and compact separators. It detects changes but does not authenticate the author. The dedicated worker can retry these jobs once on re-enrollment.

## Evidence and limits

On December 19, 2026, the PR #36 deployment log confirmed six question routes and a successful external probe against one endpoint. A separate isolated PR #37 test ran four CPU workflows with 12 completed tasks. The harness restarted each interrupted worker and reopened the SQLite store. These historical checks cannot establish current production capacity. Check the running build, worker heartbeat and an actual completed task before reporting availability.
