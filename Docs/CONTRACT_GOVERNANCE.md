# Review API drift in CI

Run the trusted baseline checkout against two independently validated OpenAPI JSON files. Keep the CLI and baseline outside the candidate checkout. For each pull request or scheduled observation, have your existing pipeline capture the candidate and then run

    node Tools/contract-review.js approved.json candidate.json > review.json

Preserve the process exit code when uploading the report. Zero means no covered regression, one requests compatibility review, and two blocks the check because analysis failed. Errors go to stderr. Keep reports private because paths and schema names can reveal internal information. Only update baselines after review.

Version 3 of the offline comparator includes required request bodies and writable input requirements, keyed by media type and path. A null path element denotes an array item. Local references are supported. Read-only inputs are skipped. A new requirement under an optional parent can still merit review. Removing a requirement alone is allowed. The persisted audit fingerprint format is unchanged.

The proposals are deterministic guidance. They do not edit code, infer business defaults, regenerate clients or approve migrations. Verify changes against consumer fixtures, including previous valid requests without the newly required data. Compile existing TypeScript consumers against the candidate definitions with your project's pinned compiler and strict type checking. Require review for regressions before deployment.

This command reads local inputs only. No endpoint watcher, TypeScript build, scheduled job or production changes are enabled by installing the CLI. General request type changes, media removal and full OpenAPI validation remain outside these checks.

## Directional compatibility

For matching parameter and body schemas, the offline CLI flags restrictions on accepted inputs and relaxation of response guarantees. For example, reducing a request string limit from 20 to 10 can reject an existing client. Increasing a response limit from 10 to 20 can exceed a client buffer. These checks cover enum membership, length, item and property counts, numeric bounds (including exclusive bounds), and uniqueItems. Each keyword is checked separately, so equivalent combinations can still require review.

Operations inherit document security unless they override it. Each previous alternative must still satisfy at least one candidate alternative using the same or fewer schemes and scopes. An empty security array or an anonymous alternative permits anonymous access. Review scheme definitions and any weakening of access controls separately.

At matching schema locations, unchanged oneOf, anyOf and allOf groups pass even if the immediate branches are reordered. Structural changes block analysis with exit 2. Even metadata edits within branches can require inspection. The checker does not prove semantic equivalence, validate every reference sibling, or classify changes to unmatched media types. Run the regression matrix with `node --test test/offline-compare.test.js`.

## Scheduled observations and consumer compilation

Run Tools/contract-monitor.js from a trusted checkout with Node 22 or newer. Each invocation reads a reviewed baseline and a local export or operator-controlled HTTPS OpenAPI JSON URL. It refuses redirects, caps input at 8 MiB, and limits network observation to 15 seconds. Never accept the source address or compiler path from an untrusted pull request. Restrict outbound access to approved hosts. Do not put credentials in the URL.

    node Tools/contract-monitor.js approved.json candidate.json ./evidence
    node Tools/contract-monitor.js approved.json candidate.json ./evidence ./node_modules/typescript/bin/tsc ./consumer/tsconfig.json

Point the trusted consumer project at the exact generated client under review before compiling. The monitor does not generate the client or prove a relationship between a project and an observed URL. The optional compiler runs strict and noEmit with incremental builds disabled. Use a non-composite project. A missing compiler or unusable observation blocks the check. The consumer remains unverified when omitted.

Example cron entry for an existing, atomically refreshed local export. Set absolute paths, capture exit status in your alerting system and rotate evidence files. Installation is opt-in.

    */15 * * * * cd /srv/contracts && /usr/bin/flock -n monitor.lock /usr/bin/node Tools/contract-monitor.js approved.json candidate.json evidence

Each run produces a private JSON receipt with timestamps, input hashes when available, compatibility findings and consumer status. Exit codes are 0 for no covered regression, 1 for review, 2 for unverified. Treat any nonzero exit as blocking. The proposal consists of guarded JSON Patch operations for newly required inline request bodies and top-level fields. Empty proposals need manual design. Check the candidate digest, inspect the proposed relaxation, obtain approval, apply only to a separate candidate copy and rerun API and consumer checks. No patch is applied automatically.
