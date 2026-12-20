# Review API drift in CI

Run the trusted baseline checkout against two independently validated OpenAPI JSON files. Keep the CLI and baseline outside the candidate checkout. For each pull request or scheduled observation, have your existing pipeline capture the candidate and then run

    node Tools/contract-review.js approved.json candidate.json > review.json

Preserve the process exit code when uploading the report. Zero means no covered regression, one requests compatibility review, and two blocks the check because analysis failed. Errors go to stderr. Keep reports private because paths and schema names can reveal internal information. Only update baselines after review.

Version 3 of the offline comparator includes required request bodies and writable input requirements, keyed by media type and path. A null path element denotes an array item. Local references are supported. Read-only inputs are skipped. A new requirement under an optional parent can still merit review. Removing a requirement alone is allowed. The persisted audit fingerprint format is unchanged.

The proposals are deterministic guidance. They do not edit code, infer business defaults, regenerate clients or approve migrations. Verify changes against consumer fixtures, including previous valid requests without the newly required data. Compile existing TypeScript consumers against the candidate definitions with your project's pinned compiler and strict type checking. Require review for regressions before deployment.

This command reads local inputs only. No endpoint watcher, TypeScript build, scheduled job or production changes are enabled by installing the CLI. Request types, media removal, composed schemas and full OpenAPI validation remain outside these new checks.
