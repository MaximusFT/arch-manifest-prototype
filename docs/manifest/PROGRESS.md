# Manifest Toolkit Delivery Log

Branch: `codex/manifest-maintenance`. Starting main: `afb85fdac61178659ccdc0e0d7c50f02d4cebf5a`. Specification base: `61893cf`; the only difference is the five manifest specification files. The prior Explorer work, including subsequent fixes, is already on main. No company scope was supplied; no neighboring repositories were inspected.

## T1. Baseline

Node 24.22.3, npm 11.19.1. Before implementation: `arch --help`, `npm run verify` (220 tests, types and build), `npm run test:package`, `npm run demo`, `npm run demo:crm` and whitespace checks passed. Commerce: 13 entities; canonical `combined.yaml` SHA-256 `2c08a620a1b61c68fee299f6c974caf6bd3d510cb78acb5d33743eaf49ffee38`. The source-only catalog remains the truth for each shipped example. A future change to declaration coordinates must be justified separately from semantics.

| ID | Status | Evidence and reproduction |
| --- | --- | --- |
| T1.1 | PASS | [Baseline test](../../tests/manifest-baseline.test.mjs) pins the full projection of the three hand-authored catalogs: 52 entities, 88 edges, eight bindings and only `api:demo/reporting-api` unresolved; the authored journeys are pinned separately. Commerce and the config-only path passed the package and baseline suite. |
| T1.2 | PASS | Existing [extractor](../../tests/extract.test.mjs) and [CLI](../../tests/cli.test.mjs) tests pass before changes, covering legacy comment groups, references, native projection and `check` exit codes. |

| Catalog value | Truth and validation | Main consumers |
| --- | --- | --- |
| Component identity, kind, type, description | Component line or native config; refs and Backstage schema | merge, search, Frontend, Page |
| Owner, system, lifecycle | Explicit metadata or configured defaults; native schema and full refs | Inspector, filters, Impact grouping |
| Containment and hosting | `subcomponentOf` vs. typed `hosts`; cycle validation for containment only | Explorer hierarchy vs. host arrows |
| Typed relations and native fields | Comment/tag or native config; valid target kind and matching native projection | Overview, Usage, Storage, graph and diff CLI |
| API definition and protocol | Authored API entity; provider requires local definition; protocol computed from type | bindings, Inspector, Impact |
| Operation and messages | Authored lists; schema validation; absent means unknown | Inspector, exact field Impact and search |
| Categories, policy and external | Authored tags or native architecture extension; schema and principal refs | Storage and boundary context; not effective rights |
| Entity, relation and operation source | Relative file and one-based declaration line; schema and resolved file boundary | Inspector, export and source index |
| Journey, coverage and runtime evidence | Separate authored sequence and supplied evidence, validated against the import | Snapshot, Runtime; no derived runtime order |

Baseline extractor gaps: no operation/message/category/external tags, no native source blocks, config entities all anchored at line 1. Static analysis and maintenance are separate workflows, not implicit additions to extraction. Next: implement and test T2 against the existing 0.1 profile.

## T2. Detailed declarations

Revision: `Extract detailed operations and native architecture annotations` (T1: `034d428`).

| ID | Status | Evidence and reproduction |
| --- | --- | --- |
| T2.1 | PASS | [Annotation tests](../../tests/manifest-annotations.test.mjs): two distinct operations on one call, names repeated across APIs, request/response and separate read/write categories, BOM/LF/CRLF/JSX and exact lines. |
| T2.2 | PASS | Same suite covers orphan, repeated direction/call, strict JSON/duplicate keys, incorrect kind/ref and limits. Existing syntax and invalid-output tests remain in [CLI tests](../../tests/cli.test.mjs). |
| T2.3 | PASS | Inline Resource with policy and an explicitly configured API; positive source-only example below in T3. Native projection and config-only path remain supported; duplicate refs rejected. |
| T2.4 | PASS | Determinism and source movement in focused tests; existing CLI and YAML guardrails cover outside config/definition paths, symlinks and refusing manual files. Config entity and global-use anchors now identify YAML declarations; programmatic input without text retains the previous fallback. |

No catalog format change. Focused verification: types and 110 tests. Next: `npm run demo:crm:source` after independent source fixtures and parity harness are added.

## T3. Cedar from source

Revision: `Build Cedar CRM from independent TypeScript projects` (T2: `c5cd9e6`). Full [source parity test](../../tests/manifest-source-demo.test.mjs) compares three isolated TS-driven input trees to the independent reference. `nativeDependsOn` and `noSystem` retain intentionally native-only and omitted values. The only ignored data are coordinates, empty optional interaction lists, and order of declared sets.

| ID | Status | Evidence and reproduction |
| --- | --- | --- |
| T3.1 | PASS | 28/15/9 entities by boundary; 52 merged, same definitions, relationships and policy; only reporting unresolved. |
| T3.2 | PASS | Isolated test changes one input comment, rebuilds and checks downstream messages and digest. Independent namespaces and multiple-provider projection covered by existing Frontend tests. |
| T3.3 | PASS | Existing Edge route ran in both modes; exact semantic test verifies the type-only response becomes `details-unknown`. |
| T3.4 | PASS | Edge Node/static route exercises Journey, Usage, Storage, Impact and partial inputs. Source snapshot verifies all steps; basket handoff has distinct read/write IDs; alternate build gets a different digest. |

Reproduce with `npm run demo:crm:source` and the [source example instructions](../../examples/crm-source/README.md). Next: implement explicit local bindings and code-vs-declaration audit.

## T4. Audit and maintenance

Revision: `Audit mapped source changes and maintain managed declarations` (T3: `b05d157`). See the [agent and CI runbook](MAINTENANCE.md) and [executed mutation matrix](../../tests/manifest-maintenance.test.mjs).

| ID | Status | Evidence and remaining scope |
| --- | --- | --- |
| T4.1 | PASS | On line-preserving source edits, `check` stayed green and strict audit returned 1 with an explicit ref/operation/field and source location. Missing base returned 2. |
| T4.2 | NOT RUN | Tested automatic same-file field add/remove, nested destructuring, second operation, new other API/state, formatting-only and idempotent rerun. Last call removal and dynamic access are reported. Full acceptance matrix (including all move, two-module state and owner/policy cases) is not independently reproduced. |
| T4.3 | NOT RUN | Executed deterministic maintenance and committed/worktree detection locally; unsupported, staged/untracked, lock contention and safe rollback demonstrated. The skill and CI procedure are packaged, not a hosted runner or an automatically invoked AI model. Shallow history and the full developer/CI rollout still require dedicated rehearsal. |

Production audit is intentionally limited to explicit named local import bindings, literal selections and recognized AST use shapes. Ambiguity remains a review input. No model, third-party network, Git write, or CI mutation is performed by audit. Next: stage and verify the portable rollout bundle on synthetic Git repositories.