# SarembokVE (Sarembok)

SarembokVE is an enterprise software platform for API contract verification and AI workflow orchestration. This public repository contains the CLI and developer tooling. Hosted Enterprise capabilities depend on the deployed revision.

[Documentation](https://sarembok.com/docs) · [Runtime questions and receipts](Docs/RUNTIME_OPERATIONS.md) · [Service status](https://sarembok.com/status) · [Changelog](CHANGELOG.md)

## Start here

- [Simple Chat](https://sarembok.com/legacy?mode=simple) for conversation and voice.
- [Cockpit](https://sarembok.com/legacy?mode=cockpit) for tasks and history.
- [Frontier Console](https://sarembok.com/?chat=1) for API analysis and runtime diagnostics.

Ask “Are you online?” for runtime health or “Can you browse the web?” for a single-endpoint connectivity check. Use `/workers` to inspect compute availability. A connected browser does not imply a GPU is available.

## Compare two OpenAPI files offline

From this checkout with Node 22 or later, compare a reviewed OpenAPI JSON document with a candidate. This command reads local files and never updates either input. It works with just package.json and the three files bin/sarembok-cli.js, bin/compare.js and bin/contract-diff.js. No service startup or dependency installation is required for this path.

```sh
node bin/sarembok-cli.js compare before.json after.json --json
```

For CI, use the trusted base revision of the tool and a reviewed baseline. Exit 0 means no breaking changes detected within coverage, 1 means breaking changes or constraints requiring review, and 2 means the check could not run reliably. JSON output contains sorted breaking and additive findings or an error. Omit --json for a readable summary. Treat reports as potentially sensitive.

Supply two OpenAPI 3.0 or 3.1 JSON documents up to 8 MiB each, with at least one supported operation each. The hosted audit baseline format is separate. The comparison uses version 3 fingerprints for paths, operations, response status codes and fields, and selected parameter and constraint changes. It is a focused drift check. It does not validate all OpenAPI semantics, required response fields, general request-body type changes, security scheme definitions, or per-media-type compatibility. External references, path item references and TRACE are unsupported. The offline check flags narrower request constraints, wider response constraints and stricter authentication requirements. Changes to matched composition groups require manual review. See [contract governance](Docs/CONTRACT_GOVERNANCE.md) for coverage and limits. Use trusted files and validate specifications separately.

Newly mandatory request bodies and required writable input fields trigger review. Input paths include the media type and use null for an array item. Removing a requirement alone is allowed. Nested requirements under optional objects can trigger conservative reviews. See [contract governance](Docs/CONTRACT_GOVERNANCE.md).

Run `node --test test/offline-compare.test.js` for isolation and regression tests. Run `node Tools/benchmark-compare.js` for 20 fresh Node processes comparing 1,000 operations against 999. Each run must detect the single removed operation. Timing includes process startup and file reads. Results depend on the machine.

## Reproducible contract checks from this checkout

Fingerprint format 2 requires a reviewed baseline refresh. Keep the original baseline for comparison. Local references, parameter types, required parameters and enum changes are checked conservatively. Composed schemas, route equivalence and complete request body compatibility are outside this check.

Use Node 24 and run `npm ci`. Use only a public URL you are authorized to inspect. Never include secrets in the path. Authenticated extraction is disabled. Initialize once locally, review the observed operations, then commit the baseline.

```sh
node bin/sarembok.js audit https://example.org --update-baseline
```

In this repository, replace the example URL in both steps with the same approved target. Missing or invalid baselines and extraction errors exit 2. Breaking findings exit 1 by default. Coverage depends on observed traffic. Review the license before production use.

```yaml
name: Observed contract check
on: [push, pull_request]
jobs:
  compare:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '24'
      - run: npm ci
      - run: node bin/sarembok.js audit https://example.org
```

## Development

Install the locked Node dependencies with `npm ci` before running `npm test`. Verify the result for your checkout. Generated contracts cover observed traffic and need review.

- [Architecture decisions](Docs/ADR.md)
- [Use cases](Docs/SOLUTIONS_AND_USE_CASES.md)
- [Security design and evidence limits](Docs/SECURITY.md)

## Leadership & Architecture

Sarembok VE is developed and architected by the SarembokVE team, led by **Tim Hall**, its Founder and AI Systems Architect. Tim founded SarembokVE and leads its overall technical vision, systems architecture, and development direction.

---

## License

SarembokVE is licensed under the **Business Source License 1.1 (BSL-1.1)**. See [LICENSE](LICENSE) and [TRADEMARK.md](TRADEMARK.md) for commercial licensing and brand protection terms.
