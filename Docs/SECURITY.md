# Security controls and evidence

## Hosted access

Use the deployment's approved sign-in and session flow. Keep session links, bearer tokens and provider credentials out of messages, logs and exported reports. Check authorization for each operation. An authenticated connection alone does not establish access to another workspace.

For tenant isolation, test two separate identities with known records in staging. Confirm each can access its own records and that cross-tenant reads and writes fail. Preserve sanitized results. Local fixtures cover only the exercised code paths.

## Browser containment

Inspect the effective browser image, user, capability sets, resource limits, AppArmor and seccomp settings. Check the parent and renderer processes separately. Record namespace mappings, filter counts and the exact policy used. A successful navigation or cookie separation test establishes only that behavior. A failed strict containment check remains a failed check even when lifecycle tests succeed.

## Loop diagnostics and recovery

| Component | Signal | Interpretation |
| --- | --- | --- |
| Hosted `GetEntropyMetrics` | Normalized token diversity over up to five recent chat entries | At or above 0.88 the handler reports ALERT. The initial 0.14 value can be a fallback when history is insufficient. |
| [Runtime state evaluator](../Runtime/EntropyDefense.js) | Low state diversity after at least five samples | The default comparison uses entropy at or below 1 minus the configured threshold, approximately 0.12. |
| [Fabric guardrail](../fabric/src/guardrails/entropy_evaluator.js) | Similarity between turns | The default similarity threshold is 0.88. This is a different measure from token diversity. |

An alert alone cannot prove repetition or a rollback. To verify recovery, record a checkpoint, trigger the relevant handler in isolation, inspect the resulting state and check for duplicate external effects. Record the component and version with the result.

## Audit access

Use session-scoped receipt lookup for recorded results and the authenticated operator audit for recent summaries. Verify retention, access controls and export integrity separately. A file digest alone cannot establish an independent chain of custody.

## Deployment-specific policies

For any OpenShell integration, approval workflow or credential broker, document the installed version, enforced policy and denial tests. A CLI profile name alone cannot establish that the hosted browser or every remote worker inherits that policy.
