# Drift candidate migration

Use a separate baseline for this candidate. Version 2 fingerprints from 3.0.3 lack request body, effective security, composition and response header evidence. They return exit 2. Keep the old baseline until a reviewer approves a fresh comparison against the known-good API.

    node bin/sarembok.js audit https://example.org/orders --baseline .sarembok/review.json.gz --update-baseline
    node bin/sarembok.js audit https://example.org/orders --baseline .sarembok/review.json.gz

Replace the example with an authorized public target. Never initialize in CI. A .gz suffix enables gzip, with a 128 MiB expanded limit. Plain files use compact JSON. Either format can contain sensitive field names and target metadata.

By default the gate treats a missing template as removal. For observed traffic only, --observed-paths pairs a missing template with one unambiguous new numeric or UUID path for the same method. It does not prove other IDs work. Separate parameter changes can still trigger review. Keep strict mode for declared contracts.

Composition branch fingerprints ignore order and track the selected schema fields. Branch changes and security requirement changes can trigger conservative review even for compatible cases. This is not full JSON Schema equivalence. It does not compare the implementation of a named security scheme. Unobserved behavior cannot be tested from the baseline.
