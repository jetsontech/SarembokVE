# SarembokVE (Sarembok)

SarembokVE combines API contract analysis with an execution runtime. This public repository contains the CLI and developer tooling. Hosted Enterprise capabilities depend on the deployed revision.

[Documentation](https://sarembok.com/docs) · [Runtime questions and receipts](Docs/RUNTIME_OPERATIONS.md) · [Service status](https://sarembok.com/status) · [Changelog](CHANGELOG.md)

## Start here

- [Simple Chat](https://sarembok.com/legacy?mode=simple) for conversation and voice.
- [Cockpit](https://sarembok.com/legacy?mode=cockpit) for tasks and history.
- [Frontier Console](https://sarembok.com/?chat=1) for API analysis and runtime diagnostics.

Ask “Are you online?” for runtime health or “Can you browse the web?” for a single-endpoint connectivity check. Use `/workers` to inspect compute availability. A connected browser does not imply a GPU is available.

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
