# Troubleshooting the hosted platform

| Symptom | Check first | Interpretation |
| --- | --- | --- |
| Website loads but chat disconnects | Inspect the WebSocket upgrade to `wss://sarembok.com/ws` and session expiry. | A static page can load while the runtime is unreachable. |
| Worker listed but job pending | Check capability, heartbeat, queue and task ID. | Registration alone cannot establish task execution. |
| Browser opens but extraction is incomplete | Check target accessibility, authentication and observed operations. | A successful page load can miss API calls. |
| Database busy | Identify concurrent writers, long transactions and disk pressure. | WAL still serializes writes. Preserve the database and sidecars. |
| Voice playback fails | Check selected mode, audio permissions and the corresponding provider or speech service. | An available voice endpoint does not establish microphone access. |

Use [runtime diagnostics](RUNTIME_OPERATIONS.md) and the [recovery procedure](OPERATIONS.md). Record sanitized errors and timestamps. Do not share session URLs, secrets or raw headers.
