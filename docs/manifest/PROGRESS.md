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

## T5. Transfer and R rehearsal

Revision: `Ship scoped manifest rollout and verified rehearsal` (T4: `a35a649`). [Transfer and reviewer steps](REVIEW.md). No real scope was provided. A temporary, owner-only synthetic suite was built anew from the installed tarball; no internal names, sources, credentials or artifacts were imported.

| ID | Status | Evidence and remaining scope |
| --- | --- | --- |
| T5.1 | PASS | `npm run test:package`: clean tarball install, module availability, preview without writing, install twice, discovery frontmatter and restoration of pre-existing AGENTS bytes. No claim of activation in an external agent or hosted CI. |
| T5.2 | PASS | `ARCH_REHEARSE_INSTALLED=1 npm run test:package` runs the packaged 33-repo command in a fresh directory and verifies 34 input catalogs, size limits, migration, local CI and rollback. See the criterion details below; limits are not hidden by the overall harness exit code. |

| ID | Synthetic rehearsal | Company project | Evidence and unresolved part |
| --- | --- | --- | --- |
| R1.1 | PASS | BLOCKED | Empty returns zero; repeat with explicit plus discovered roots counted 33 once, 34 apps. Symlink ignored; no implicit scope expansion. |
| R1.2 | PASS | BLOCKED | Baseline before writes, legacy bytes, manual catalog, dirty worktree, inaccessible and archived inputs; inventory preserved worktree status and source bytes. |
| R2.1 | NOT RUN | BLOCKED | Stable `migration.json` refs and cross-repo provenance verified on Cedar and the synthetic shared state; duplicate claims report both origins. Multiple-provider rollout not rehearsed end-to-end. |
| R2.2 | PASS | BLOCKED | The archived `61893cf` CLI wrote and checked its v0.1 output. Current extraction produced a source-only diff, retained owner and retention policy, preserved the manual catalog, and was unchanged on repeat. |
| R3.1 | NOT RUN | BLOCKED | 12/12 declaration anchors match, no failed/uncheckable entries. Source fixture route and TS call sites available, but independent bidirectional human sampling and modeling time not performed. |
| R3.2 | PASS | BLOCKED | Cedar source-browser route plus aggregate provenance index: workspace field to core provider and integration subscriber; Journey derived only from authored steps. |
| R3.3 | PASS | BLOCKED | Installed harness executed both a selected-field use and a new state dependency mutation/repair. Strict audit/check passes and rollback restores the source/catalog. Tool times: 5,142 ms and 5,162 ms; no human effort inferred. |
| R4.1 | PASS | BLOCKED | 34 inputs, reversed list exactly equal, 2-input client slice with snapshot, indexed ref and edge origins for full run. |
| R4.2 | PASS | BLOCKED | Missing, archived, invalid digest, duplicate ref, stale SHA and over-16 MiB result; partial or smaller slice explicit, latest known good retained after refusals. |
| R4.3 | NOT RUN | BLOCKED | After failures a new run and updated contract were rebuilt and all 34 verified. No killed-process resume or persisted per-job cache tested; rerun safely instead. |
| R5.1 | PASS | BLOCKED | Installed local CI adapter checks exact head, committed YAML and strict audit. No hosted job or external agent dispatch enabled. |
| R5.2 | PASS | BLOCKED | Integration removal preserves user rules, previous source/catalog restored, reinstallation and check verified. Outputs excluded from package. |
| R5.3 | PASS | BLOCKED | [Fresh install and handoff](REVIEW.md), exact rehearsal command, output counts and provenance lookup; company runbook awaits approved scope. |

T4 follow-up: duplicate call removal and path-only move retain the ref; shallow checkout fails with a specific diagnostic; packaged CI adapter ran on a committed synthetic update. These do not establish hosted execution or coverage for every mutation shape. Next on the approved machine: verify the tarball, complete the [scope template](SCOPE.example.json), then run `arch inventory --scope <approved-file.json>` before any modifications.

Final checks on T5: `arch --help`, `npm run verify` (245 passed, typecheck and build), isolated `test:package` with the installed rehearsal and archived `61893cf`, `demo`, `demo:crm`, `demo:crm:source`, local Node/static Edge routes and documentation link checks passed. Tool runs on macOS, not Windows or hosted CI. Release checksum and package manifest are generated separately from the source revision to avoid self-reference.