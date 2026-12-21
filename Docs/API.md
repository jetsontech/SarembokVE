# Hosted JSON-RPC reference

This guide covers selected hosted methods. Local CLI commands and optional integrations have separate interfaces. Connect through the [WebSocket route](WEBSOCKET.md) using your authorized session. Replace the placeholder in memory only.

```json
{"jsonrpc":"2.0","id":1,"method":"Health","params":{"authToken":"<session-token>"}}
```

Match the response ID and inspect the result or error. A transport connection by itself does not indicate command success.

## Selected methods

| Method | Purpose |
| --- | --- |
| `Health` | Read service status. |
| `GetRuntimeInfo` | Inspect the runtime and its reported capabilities. |
| `ListWorkers` | Inspect registered workers. Check recent activity before assigning work. |
| `ListTasks` | Inspect task records visible to the caller. |
| `GetEntropyMetrics` | Read token diversity and alert status for the session. See [metric interpretation](SECURITY.md). |
| `BrowserSessionOpen`, `BrowserAction`, `BrowserSessionInspect`, `BrowserSessionClose` | Manage an authorized browser session. Close it when finished. |
| `ExtractSystemSpecification` | Request specification extraction for an authorized target. |
| `CreateTask`, `ClaimTask`, `CompleteTask`, `FailTask` | Manage task lifecycle transitions with the appropriate caller or worker credentials. |

## Before integrating

Check the deployed method registry and permissions for the exact build. A listed method may require a configured service, worker or operator role. Test with a controlled input and retain the sanitized result. Avoid retrying a state-changing request until its prior outcome is known.

For console commands and recovery guidance, see [runtime operations](RUNTIME_OPERATIONS.md).
