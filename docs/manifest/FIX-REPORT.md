# Manifest Remediation Report

Review baseline: `e493629b38d3e79bae13e020659462387f660dc0`. Starting revision: `4b8ccc161033d4a9c7064942c47e23de361cb6aa`. Implementation: `b8d3cf3a4f2d156a2c99bbc48f420e07c0cf4b36` (tree `e191422ae110622571b723b17e05760e2d35a406`). Baseline: 245 tests/typecheck/build on macOS. Candidate: 260/260 tests/typecheck/build in an isolated candidate tree with existing Node 24.22.3, npm 11.19.1, and Apple Git 2.54.0. All runs used synthetic inputs. Existing Impact changes are outside the tree. Corporate worktrees, corporate data, hosted CI activation, publication, and merge are **NOT RUN**.

## Remediation by ID

Run `npm run test:remediation` for the focused suite, and `npm run rehearse:manifest` for the batch, migration, and CI scenario. Use `node --test --test-name-pattern=M-01 tests/manifest-maintenance.test.mjs` as a template for an individual maintenance regression. The reported outcomes apply to this revision and the tested shapes, not complete TypeScript analysis.

| ID | Before | Fix and expected result | Observed outcome and remaining coverage |
|---|---|---|---|
| M-07 | Native review reported 243/245; LF/CRLF changed freshness and managed-template equality. | [.gitattributes](../../.gitattributes), [integration](../../src/integration.ts), [writer](../../src/yaml.ts): use canonical LF for fixture/generation comparison while preserving checked user bytes. | PASS on macOS with real CRLF inputs and a fresh `core.autocrlf=true` checkout. Guideline reinstall is a no-op; removal preserves the original exact user text; real YAML edits still fail freshness. Native Windows and Linux BLOCKED in this environment. |
| M-03 | `audit` read config from the worktree before comparing SHA inputs. | [Audit](../../src/audit.ts) resolves each tree independently; app moves use `--base-app` and `--base-config`. [CI](../../examples/rollout/ci-check.mjs) checks the selected committed catalog. | PASS: local config/map/catalog changes do not alter the committed result; committed scope and binding loss fail strict; moved app retains the old response fact; nonexistent history is an error. Read-only CI ran locally; shallow-clone and separate local definition-file mutation cases NOT RUN. |
| M-01 | Response paths could include method names. | [Audit](../../src/audit.ts) separates known typed string transforms and typed array projection from data paths. | PASS: optional `trim().toUpperCase()` retains `name`; emitted path is exactly `items[].id`; nested case-sensitive destructuring works; computed keys report incomplete. Opaque wrappers and nonliteral selections are not eligible for automatic writes. |
| M-02 | Direct namespace calls could disappear from audit. | [Audit](../../src/audit.ts) verifies local TS symbols for named, default, namespace and statically resolved named re-exports. | PASS for direct/aliased, namespace and one named re-export; no name-only assignment. Exhaustive default/CommonJS/shadowing/barrel combinations NOT RUN. |
| M-06 | Previous nearby component received calls from an unannotated neighbor. | [Audit](../../src/audit.ts) associates facts with the enclosing annotated top-level TS declaration. | PASS: adjacent helper has no inferred owner and blocks maintenance. Runtime dispatch and shared helpers without a declaration are not attributed. |
| M-05 | Two new operations created repeated relations. | [Audit](../../src/audit.ts) groups by full source/type/target and inserts operations before a new adjacent relation. | PASS: two operations on one API produce one relation; a new operation after a multiline response stays on its API while a different API receives its own `Get`; repeat is empty. |
| M-08 | No onboarding path without manually creating bindings. | [Discovery](../../src/bindings.ts) verifies configured local client and OpenAPI evidence; strict [audit](../../src/audit.ts) reports missing, changed and ambiguous evidence. | PASS for no-map onboarding, two static clients sharing `List` in different contracts, conflict and explicit registry resolution, moved client refusal, changed operation, last caller and empty repeat. A separate local CI process detected new clients in a commit with the agent off and map absent. CLI runs were triggered by this coding session; external agent discovery/execution BLOCKED. Full generator invocation and an end-to-end third-client/later-method chronology NOT RUN. |
| M-09 | One-file restriction; no interrupted-write recovery. | [Maintenance](../../src/maintenance.ts) pins the reviewed plan and preflights outputs; [transaction](../../src/maintenance-transaction.ts) journals original data and checks ownership before rollback. | PASS: two sources, new map and YAML applied; stale source or contract refused; competing process, output conflict, abrupt exit and concurrent permissions covered. No multi-file OS atomicity, power-loss guarantees, or adversarial filesystem sandbox. |
| M-11 | Request and response JSON had to fit one line. | [Extraction](../../src/extract.ts) and [maintenance](../../src/audit.ts) support an explicit `@arch end`; see the Cedar request example in the [guide](MAINTENANCE.md). | PASS for preserving a multiline CRLF response and appending an operation after it; legacy one-line/structured annotations still pass. |
| M-12 | Language capabilities were not expressed consistently. | [Source support](../../src/source-support.ts) is used by extraction, audit and inventory. | PASS: three Python-app YAML entities aggregate; Python is explicitly YAML-only with no AST claim or source writes. Implementing any further source-language adapter is NOT RUN, pending an approved stack and fixtures. |
| M-04 | Traversal stopped at the first Git root and could promote incomplete results. | [Rollout](../../src/rollout.ts) accounts for nested boundaries, deduplicates roots, and withholds full promotion when a gitlink is unverified. | PASS: nested source belongs only to its own checkout; root order stable, duplicate scope input rejected, explicitly excluded gitlink distinguished from an unopened one, and `latest` retained on failure. Native worktree and filesystem-permissions matrix NOT RUN. |
| M-10 | Batch counts were inferred; no reusable checkpoints. | [Rollout](../../src/rollout.ts) runs real groups, verifies scope and artifacts on resume, and rechecks reused declarations conservatively after an invalidation. | PASS: two groups of three paused without `latest`; six inputs reused from a new process; one corrupted input refused and rebuilt; both outputs equal clean rebuild. Contract change rejected one input, reused and revalidated 33; clean output agreed. Changed slice scope rejected. Pause is controlled; OS crash durability and a complete deleted-checkpoint matrix NOT RUN. |

## Technical acceptance

| ID | Synthetic status | Evidence or gap |
|---|---|---|
| T1.1 | PASS | Baseline commit and checks above; 13-entity Commerce; Python and manual YAML covered by rehearsal and full suite. |
| T1.2 | PASS | Full suite, source annotation tests and old CLI migration preserve declarations, referenced operations and native fields. |
| T2.1 | PASS | Annotation fixtures LF/CRLF and exact YAML for multiple API operations and state edges. |
| T2.2 | PASS | Negative annotation tests, including malformed data, duplicate refs, invalid source, size guards and no generated write on error. |
| T2.3 | PASS | Isolated Cedar source projects, mixed native API definitions, and the Python sidecar. |
| T2.4 | PASS | Identical repeat bytes, source-only migration, manually owned catalog and symlink protection. |
| T3.1 | PASS | Built without the three checked-in YAML references. Then extracted the references from `e493629` and ran both Cedar baseline and source comparisons. 52 entities, 88 edges, 8 contracts, 3 journeys; only `api:demo/reporting-api` unresolved. |
| T3.2 | PASS | Test changes only the loyalty response declaration and checks the resulting field classification; separate profile and Commerce fixtures cover other names. |
| T3.3 | PASS | Existing Edge/Playwright DOM routes passed in Node and static from the clean candidate. Source test checks `GetCustomer` `tier` going from used to details unknown. |
| T3.4 | PASS | Node/static browser routes, snapshot and source tests. Journey lengths 17/8/4 in snapshot order; the repeated store has distinct declaration edges. |
| T4.1 | PASS | Code-only Cedar `tier` mutation keeps check current; strict audit cites missing response field before maintenance. |
| T4.2 | PASS | Focused synthetic changes produce managed edits or refuse ambiguity. No-op repeats, removed callees, exact tuple grouping and input conflict covered by suite. This is CLI execution, not independent model execution. |
| T4.3 | BLOCKED | PASS for local CI, read-only worktree/committed modes, unsupported sources, renames, removals and recovery. No authorized independent agent execution or hosted CI; shallow-specific scenario not rerun. |
| T5.1 | BLOCKED | Source and previously managed integration install/remove passed, including upgrade from `e493629`. Fresh package install and agent discovery were not authorized/available. |
| T5.2 | BLOCKED | Local 33-repository rehearsal and actual `61893cf` migration passed. Installed npm rehearsal and dependency installation are pending explicit approval. |

## Rollout acceptance

| ID | Synthetic | Company | Evidence or gap |
|---|---|---|---|
| R1.1 | PASS | NOT RUN | Empty scope scans zero; nested/overlapping roots and archive boundaries checked; full inventory 33/34. |
| R1.2 | PASS | NOT RUN | Legacy/manual detection and unchanged worktree statuses around inventory. |
| R2.1 | PASS | NOT RUN | Explicit stable refs, same-named operations on separate APIs, duplicate provider reports with both origins. |
| R2.2 | PASS | NOT RUN | Extract/check using the actual `61893cf` source CLI, followed by modern regeneration; storage policy preserved and the only entity diff is source coordinates. |
| R3.1 | PASS | NOT RUN | Twelve matching declaration locations. `sample-code.json` records 11 AST call expressions and corresponding target declaration coordinates; one event subscription has no visible wiring. No runtime binding assertion. |
| R3.2 | PASS | NOT RUN | Cedar customer UI to core provider, reverse field consumers, and Journey/Usage/Storage browser routes. |
| R3.3 | PASS | NOT RUN | Cedar `tier` and a basket storage read; rehearsal captured about 9 seconds each for CLI detection/maintenance/verification on this machine, not human time. |
| R4.1 | PASS | NOT RUN | 34 inputs, stable order, origin index, slice beyond the first 32 inputs and full aggregate without a too-large snapshot. |
| R4.2 | PASS | NOT RUN | Missing/archive, duplicate, corrupt artifact, wrong SHA and size limits; latest complete output retained on failure. |
| R4.3 | PASS | NOT RUN | Controlled pause, new process, bad cache, contract update, conservative revalidation, and comparison with clean builds. |
| R5.1 | PASS | NOT RUN | Local read-only CI subprocess checked committed HEAD plus manual/authed preview/apply test. No integration activates a model or hosted CI. |
| R5.2 | PASS | NOT RUN | Source integration removal/reinstallation; old receipt upgrade; previous catalog check after restore; transaction recovery in a fresh process. |
| R5.3 | BLOCKED | NOT RUN | Commands and local evidence below. Installed package evidence, native platform reruns and independent review remain open. |

## Reproduce and interpret

From a clean checkout with Node 24+ and the locked dependencies already available, run:

```sh
npm run verify
npm run test:remediation
npm run demo
npm run demo:crm
npm run demo:crm:source -- --output .demo/fix-review
npm run rehearse:manifest
git diff --check
git diff --cached --check
```

Use the [browser procedure](../explorer/REVIEW.md) with the generated Cedar `site/snapshot.json`; only serve synthetic output. `npm run demo`, both CRM builds and Node/static browser routes passed. The complete synthetic catalog SHA-256 is `d9ec91490ce6582148dcdbff4f779b3de6947022429ccb15f19bff0acca822fd`.

Actual legacy migration on POSIX, from the toolkit root:

```sh
legacy=$(mktemp -d)
legacy=$(realpath "$legacy")
git archive 61893cf src catalog.schema.json config.schema.json evidence.schema.json | tar -xf - -C "$legacy"
ln -s "$PWD/node_modules" "$legacy/node_modules"
ARCH_LEGACY_CLI="$legacy/src/cli.ts" npm run rehearse:manifest
```

PowerShell equivalent with existing dependencies (use a private directory and a fresh archive path):

```powershell
$legacy = Join-Path ([System.IO.Path]::GetTempPath()) ("arch-legacy-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $legacy | Out-Null
$archive = Join-Path $legacy 'legacy.tar'
git archive -o $archive 61893cf src catalog.schema.json config.schema.json evidence.schema.json
tar -xf $archive -C $legacy
Copy-Item -Recurse node_modules (Join-Path $legacy 'node_modules')
$env:ARCH_LEGACY_CLI = Join-Path $legacy 'src/cli.ts'
npm.cmd run rehearse:manifest
Remove-Item Env:ARCH_LEGACY_CLI
```

For native Windows/Linux, use fresh checkouts and run the same suite with `npm.cmd` on Windows and `npm` on Linux. For a CRLF checkout run `git clone --config core.autocrlf=true <local-toolkit> <temporary-checkout>` and inspect `git ls-files --eol`. Toolkit text stays pinned to LF; the consumer fixtures exercise `CRLF` without global configuration changes. Native Windows: BLOCKED, no available host. Linux: BLOCKED, no running local Docker API. Neither is inferred from macOS.

`npm ci`, `npm run test:package`, and `ARCH_REHEARSE_INSTALLED=1 npm run test:package` are **NOT RUN**: installation was not approved. On PowerShell set `$env:ARCH_REHEARSE_INSTALLED = '1'` before `npm.cmd run test:package`, then remove the variable. Use `npm pack --ignore-scripts --pack-destination <private-output>` after `npm run build` to generate the npm archive without installing it. A packed/archive-based CLI check is not an installed-package test.

Installed skill file discovery by the test and local triggers: PASS (integration writes the skill and the owned `AGENTS.md` rule). Discovery by an independently launched model: BLOCKED. Independently launched model availability and invocation: BLOCKED; the coding assistant ran local commands, not a second model or scheduled agent. Only a maintainer with write authorization may apply a reviewed plan. Ambiguity, provider changes and last-caller removal still require an owner's decision. The independent reviewer should rerun the blocked gates and the remaining M-08 history before any real adoption.