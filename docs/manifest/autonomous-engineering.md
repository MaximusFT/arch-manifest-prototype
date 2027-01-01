# Architecture Catalog Toolkit — architecture checks for delegated work

**Draft for review, proposed for month 2.** Help a reviewer determine what changed, what evidence covers it and which checks a worker should run. Preserve existing CLI behavior during the experiment.

## 1. Reproduce the baseline

- [ ] Run the [commerce walkthrough](../../README.md) in a fresh output directory. Save the input revisions, combined catalog, synthetic observations and drift report. Record what the fixture can actually demonstrate.
- [ ] Compare two catalog revisions with `diff`. Separate source coordinate changes from ownership, contract and dependency changes. Compare a catalog with observations using `drift`. Preserve the distinction between declared relationships and runtime observations.
- [ ] Validate [evidence](../../evidence.schema.json), version, provenance and caller coverage. Flag stale or missing inputs. An unobserved edge may simply be outside the exercised paths.

**Acceptance.** A reviewer can reproduce a declared change, an unexpected observation and an uncovered caller, and explain why they require different responses.

## 2. Trial a policy evaluator in report-only mode

- [ ] Keep policy evaluation downstream of the CLI. Today `drift` returns 0 for completed analysis even with findings and 2 for invalid inputs. Read the report before deciding whether a change is acceptable.
- [ ] Define a small owner-reviewed rule set for a synthetic service. Record rule ID, scope, permitted dependencies, severity, owner and any time-limited exceptions. Keep policy edits outside worker permissions.
- [ ] Compare baseline and candidate under the same policy. Include affected references, source locations, evidence and recommended action in each result.

| Rehearsal | Expected proposal |
| --- | --- |
| Source location moved only | Report without blocking |
| Newly observed forbidden dependency | Identify rule and propose a block |
| Missing caller coverage or unresolved target | Mark unknown and request evidence |
| Malformed input or analyzer failure | Record failed analysis and withhold a pass |
| Approved exception expires | Re-evaluate the finding and notify the reviewer in the report |

**Acceptance.** Replay all cases deterministically. Measure false blocks and missed violations before enabling enforcement. Keep a documented switch back to reporting.

## 3. Select context and checks for one change

- [ ] Start with a changed component and list its owner, responsibilities, dependencies, affected consumers, contracts, relevant ADRs and linked checks. Reference existing project sources. Keep optional mappings separate until a schema decision is justified.
- [ ] Explain every selected item and any traversal limits. For ambiguous impact, widen the review and retain the full required suite. Never silently omit a mandatory check.
- [ ] Compare results with a manually reviewed impact list for a shared API change and an isolated edit. Measure omissions, extra context, review time and reproducibility on pinned inputs.

**Handoff.** Give the proposed runner a read-only report with revisions, findings, unknowns, selected checks and reasons. Send reusable policy lessons to Engineering Playbook for review. Keep project-specific rules here.

**Open decisions.** Which observations are trustworthy enough to block work? Who approves exceptions? Should the evaluator remain a CI wrapper or become a versioned CLI feature?
