# SarembokVE solutions and verification guide

## 1. System Architecture Overview

SarembokVE combines offline API comparison with hosted AI workflows. The [architecture guide](Architecture.md) separates their dependencies and shows where each service runs.

```mermaid
flowchart TD
    Goal["What do you need to verify?"] -->|Existing contracts| Compare["Offline comparison"]
    Goal -->|Live application| Observe["Hosted browser extraction"]
    Goal -->|Worker execution| Task["Controlled task"]
    Compare --> Diff["Review findings and exit code"]
    Observe --> Coverage["Check observed endpoint coverage"]
    Task --> Result["Check output and worker identity"]
```

## 2. Twelve workflows to evaluate

These are acceptance scenarios. Record the build, inputs, environment and results before making deployment claims.

### 1. Pre-release contract check

Compare reviewed and proposed OpenAPI JSON using the public CLI. Exit 0 means no covered break was found, 1 requires review and 2 indicates an unreliable comparison. Test the gate with a removed operation.

### 2. Legacy application discovery

Exercise an authorized workflow and compare the observed operations against a known endpoint inventory. Record missing paths and authentication failures.

### 3. Vendor monitoring

Schedule repeated checks outside the comparison command. Change a controlled fixture and verify that the intended recipient receives an alert.

### 4. Service migration

Review extracted schemas against real consumer requests. Compile the target client separately and exercise old and new versions.

### 5. Loop investigation

Read GetEntropyMetrics and inspect the relevant conversation. Use the security guide to identify the active evaluator and verify any recovery separately.

### 6. Persistent memory

Save a harmless test record and retrieve it after a controlled restart. Check access scope, retention and backup recovery independently.

### 7. Tool integration

List configured MCP tools, invoke an approved read-only tool and verify the returned data. Check denial handling separately.

### 8. Voice responsiveness

Measure time to first audible output and interruption behavior on the target device. Record network conditions and latency percentiles.

### 9. Market data aggregation

Use a configured data source. Compare timestamps, instrument identifiers and values against that source. Flag stale data.

### 10. Filing analysis

Retrieve a known public filing. Verify reported figures against the original table, date, units and currency.

### 11. Distributed execution

Submit a known task to a registered worker. Verify the worker identity and output, then check duplicate handling in isolation. Require hardware evidence for GPU claims.

### 12. Browser isolation

Run a disposable lifecycle test and inspect renderer controls separately. Record failed checks even when the page loads.

## 3. Record evidence

Keep isolated simulations separate from live observations. See [security controls](SECURITY.md) and [runtime operations](RUNTIME_OPERATIONS.md).
