# CLI qualification for 3.0.3

Run `sarembok doctor --json` for local evidence. The schema version is 1. An unconfigured local observer is reported explicitly. An optional check omitted from the output did not run.

Run `sarembok doctor --production --json` to make one HTTPS request to the public /session endpoint. This may create a short-lived session. The output includes the distinct scope count and elapsed milliseconds. No session token or method payload is printed. No advertised methods are invoked. Do not automatically exercise mutating methods. Test those with isolated fixtures and explicit per-method contracts.

Run `sarembok doctor --providers` to query Google model metadata using GEMINI_API_KEY. This sends no prompts. The command checks generateContent support only. The local router accepts SAREMBOK_PRIMARY_MODEL and SAREMBOK_SECONDARY_MODEL. Its defaults are gemini-3.1-flash-lite and gemini-3.5-flash-lite. Confirm availability and latency with the intended account before rollout. Provider metadata alone cannot establish inference availability.

## Local runtime observations

Pass diagnosticsPath to FabricKernel in the long-running runtime, using a separate file in a private directory with one writer per file. Set SAREMBOK_DIAGNOSTICS_DB to that absolute path for CLI readers. The runtime writes on startup, schema registration, every 15 seconds and on close. The installation identifier persists in that file. Node IDs describe individual runtime instances. The file holds the latest observation only. It does not restore a Raft log or service registrations.

Run `sarembok cluster status` and `sarembok registry list`. Exit 1 indicates missing, stale, stopped or unreadable evidence. Observations older than 45 seconds are stale. Recent observations do not establish peer reachability. Doctor exits 1 for failed requested checks or a configured observer that is stale, stopped or unreadable. Invalid flags exit 2.

## Operations and upgrades

Keep JSON reports private. Import only the expected fields and show the timestamp alongside the counts. Treat snapshots as local evidence. Confirm OS isolation separately on the actual host. Back up the SQLite database consistently before first cache use. Earlier aggregate estimates cannot be recovered from the corrected counters. Avoid running old and new writers against the same database. Rates default to $0.003 per thousand estimated tokens and can be supplied to getStats. Estimates are not invoices.
