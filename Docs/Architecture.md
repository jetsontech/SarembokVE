# SarembokVE architecture

SarembokVE is an enterprise software platform for API contract verification and AI workflow orchestration. Choose the execution path that fits the job.

## What runs where

```mermaid
flowchart TD
    Files["Reviewed and proposed OpenAPI JSON"] --> CLI["Offline comparison in Node.js"]
    CLI --> Report["Findings and exit code"]
    Client["Frontier console"] -->|HTTPS and WSS| Edge["Edge proxy"]
    Edge -->|WebSocket /ws| Runtime["Hosted runtime on port 9000"]
    Runtime -->|Extraction request| Browser["Browser service on port 9100"]
    Browser -->|Visit target| Site["Target application"]
    Browser -->|OpenAPI and TypeScript output| Runtime
    Runtime --> Router["Provider routing"]
    Runtime --> Queue["Task scheduler"]
    Queue --> CPU["Registered CPU worker"]
    Queue -.-> GPU["Optional GPU worker"]
    Runtime --> State["SQLite storage"]
```

The arrows describe selected requests and results. The diagram omits authentication, voice traffic and administrative services. Ports are internal defaults. Worker availability varies by deployment.

## Compare existing contracts

The public CLI runs on Node.js 22 or later. Its local comparison path needs neither a hosted session nor a browser. With the same version and inputs, it produces sorted findings for supported changes. It cannot establish full OpenAPI compatibility. See the [public CLI guide](https://github.com/jetsontech/SarembokVE#compare-two-openapi-files-offline).

## Observe a running application

The hosted runtime requests extraction from the browser service. That service uses Playwright and Chromium to observe the pages it reaches and generate specifications. A login screen, missing user interaction or failed request can leave operations out. Review observations before adopting a baseline. Live discovery and offline comparison use different inputs.

## Schedule work and inspect results

The runtime tracks tasks, workers, conversations and checkpoints. A worker registration indicates availability. Verify execution with a known input, completed task and checked output. A simulated GPU protocol exchange cannot establish hardware execution.

SQLite write-ahead logging allows readers to overlap a writer. Writes still serialize. Recovery from a committed database state does not reverse calls already made to an external service. Inspect retries and side effects separately.

## Interpret evidence

Read the [API reference](API.md) for diagnostic methods and [security guide](SECURITY.md) for the difference between an alert and a recovery action. In [Frontier](https://sarembok.com/?chat=1), enter `/qualification` to check the build revision, isolated test scope and pending verification. Match the revision to the deployment before citing measurements.
