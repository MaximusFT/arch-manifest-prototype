# Maintenance Safety Review Handoff

Independent review base: `a32c9ca1da37bc3193a05c40eba05d5c0ebd065c`. Updated specification: `673c49d`. Implementation: `2c1dbe1a28856f84453a1d5dcb4d86d2e687dcd4`; final portable preview and archive source: `10fbe0de892f8607091386c543a4c2f033d301b6`. The report commit adds no executable changes. Only synthetic projects, local loopback viewers and temporary Git repositories were used. No company pilot projects, pinned CLI, hosted jobs, user data or artifacts were accessed or changed.

## Findings and Evidence

| ID | Status | Baseline / candidate |
|---|---|---|
| S1 (F1/F2) | PASS, supported shapes | Four independent YAML regressions on the review archive reached successful apply and strict but wrote `items[].id.length`, `name.length`, `nested`, and `nested`. The candidate writes exactly `items[].id`, `name`, `nested.Tier`, and `nested.Tier`. It keeps literal selection and preserves exact `metrics.length` and `items` controls. A mixed plan presents a legitimate second API call and an unverified cast/index: strict is 1 in both Git modes, preview is blocked, apply is 2, and both JSON files, YAML, code and index are unchanged. Types from the local compiler and known schema are evidence, not a proof of runtime usage. Opaque casts, mutable aliases, computed keys and unsupported callback forms are not writeable. |
| S2 (F3/F4/F5) | PASS | Both disabling sequences returned `[0, 0]` on the review archive (existing unresolved adapter, and new adapter plus disable in the same comparison). Both now return 1 through audit and a separate process running the committed CI adapter, including the precise omitted client path. Disabling and an empty allowed list are distinct. Reordered equivalent directories return 0; a different directory with the same count is reported as narrower and includes the exact before/after paths. Corrupt local registry bytes do not affect committed output. No approval is inferred from configuration in the reviewed branch. Review disputed scope explicitly and record the clean accepted baseline instead of adding a global bypass. |
| S3 (F3/F5) | PASS, supported shapes | Old static method mapped; arrow, async arrow and function properties returned 0 without the new fact. An opaque tagged sibling was ignored, and only one of two composed imports reported a gap. All supported adapter forms now yield `Lookup`, the same canonical ref and consumer, and exact YAML `name`. Unsupported siblings, missing claimed client modules and duplicate routes retain review evidence. Composed constant paths enter the same review boundary as a literal import; an ordinary UI import does not. A committed first/second/third-client history exercises read-only CI, permission before writes, a changed plan, a newly added method, arrow substitution, a moved module, competing contracts, an owner-confirmed rebaseline, revoked approval and last-caller refusal. Reviewed provider or module changes are not inferred by the CLI. Arbitrary JS evaluation and remote contract resolution are not supported. |
| S4a (F6/F7) | PASS on macOS; Windows BLOCKED | Baseline `core.autocrlf=true` stripped carriage returns from diff content although apply kept them. Preview now renders under an isolated temporary Git configuration and keeps CRLF, missing final newline and the reviewed plan ID. Forward and reverse `git apply --check` and exact final bytes pass; the JSON patch includes new files and the default preview omits text. Fresh autocrlf checkout and checkout upgraded from `4b8ccc1` passed the EOL/integration tests at `2c1dbe1`; the latter actually retained CRLF with `eol=lf`. The final portability adjustment passed the two focused patch tests and the whole suite. Live competing writes, failure rollback and process recovery still pass. Native Git for Windows was not available. |
| S4b (F8) | PASS | Archived harness timed out on `place-order` after the delayed static import at `/explorer-review/site/`; `/site/` previously did not enter the static branch. The candidate explicitly selects Node/static and verifies the workspace is still active after Journey loading. It asserts the foreign ref is unavailable before opening the original Cedar entry, then checks depths 1 and 2, the contract path and narrow/wide layout. Identical full Edge routes passed at both `/site/` and `/explorer-review/site/`, plus Node. No unconditional reload, timeout increase or product UI workaround. |
| S4c (F9/M-10) | PASS | Old resume rejected a missing app only while the prior batch survived. Removing `batch-1.json` removed that proof and did not reject. Version 2 verifies the checksummed index, group membership and exact receipt bytes before opening a resumable run. Losing the first, middle or last group, index tampering, an old receipt, a bad digest, an extra batch and process exit before publishing the refreshed index all refuse resume without changing `latest`. Pausing after two groups and resuming in a new process reused two inputs and matched clean bytes in the focused test; the larger rehearsal reused six. Fingerprints reject stale or corrupt regenerable cache data. File sync and POSIX directory sync are covered; power-loss durability across filesystems and native Windows are not claimed. A rejected checkpoint requires an explicit new aggregate after inventory review. |

Baseline replay used `git archive a32c9ca` in a separate temporary directory, copied only the new tests, and ran `node --test --test-name-pattern=S1`, `S2`, `S3`, and `S4a|F9` with the relevant test files. The browser counterexample used the exact archived browser script against a fresh synthetic Cedar. Expected baseline failures were observed in every group. No independent fixtures or canonical hashes were modified to pass.

## Verification and Package

- macOS 26.7.3, Node 24.22.3, npm 11.19.1, Apple Git 2.54.0, installed Edge and Playwright. `npm run verify` on `10fbe0d`: **283/283**, typecheck and build. `npm run test:remediation`: **61/61**. `npm run test:pilot-fixes` and `npm run test:maintenance-safety`: **62/62** each and their complete browser routes. No skips in these runs.
- Cedar was generated before exposing the three `e493629` expected YAML catalogs. The independent parse and comparison passed: **52 entities, 88 edges, 8 contracts, 3 journeys** (17/8/4 in snapshot order), with `api:demo/reporting-api` the sole unresolved ref. Existing four-way UTF-8/CRLF and exact fixture checks remain in the suite.
- Rehearsal passed on **33 Git repositories / 34 apps** using the real `61893cf` CLI, including resume, corrupt cache, changed contract and latest retention. Combined YAML SHA-256 stayed `d9ec91490ce6582148dcdbff4f779b3de6947022429ccb15f19bff0acca822fd`. Old `a32c9ca` integration was installed using its archived CLI, then removed and replaced with the candidate on a synthetic root.
- Closed tarball `arch-manifest-prototype-0.2.0.tgz`, built from `10fbe0d`: SHA-256 `fdd571bc8eb4468b9d06bf4ace522032094eec9b74ec50fb47e3d1c1b669e4c7`. The extracted package passed the real legacy 33-repo rehearsal with existing dependencies in a temporary directory, not the source checkout. This is not an npm-install test. `npm ci`, `npm run test:package`, and `ARCH_REHEARSE_INSTALLED=1 npm run test:package` are **NOT RUN** because installation permission was unavailable. Native Windows and native Linux are **BLOCKED** in this environment. No hosted agent, runtime instrumentation or publication was run.

## Repeat

Use the existing Node 24+ dependencies and browser. Generate Commerce with `npm run demo` and a fresh Cedar with `npm run demo:crm:source -- --output .demo/safety-explorer/explorer-review`. Serve the same generated `site` on loopback at `/site/` and `/explorer-review/site/`, and start the Node viewer from its `snapshot.json`. Point `PLAYWRIGHT_MODULE` to the installed Playwright entry if it is outside this checkout.

```sh
BROWSER_CHANNEL=msedge COMMERCE_CATALOG=/path/to/synthetic/combined.yaml \
  PILOT_NODE_URL=http://127.0.0.1:4234/ \
  PILOT_STATIC_URL=http://127.0.0.1:4235/site/ \
  PILOT_STATIC_NESTED_URL=http://127.0.0.1:4235/explorer-review/site/ \
  npm run test:maintenance-safety
```

PowerShell for the native Windows repeat, using a local toolkit clone and approved dependencies:

```powershell
$source = (Get-Location).Path
$fresh = Join-Path $env:TEMP ('arch-fresh-' + [guid]::NewGuid())
$upgrade = Join-Path $env:TEMP ('arch-upgrade-' + [guid]::NewGuid())
git clone --no-checkout --config core.autocrlf=true $source $fresh
git clone --no-checkout --config core.autocrlf=true $source $upgrade
git -C $upgrade checkout 4b8ccc1
foreach ($dir in @($fresh, $upgrade)) {
  git -C $dir checkout 10fbe0d
  git -C $dir ls-files --eol examples/crm/journeys.mjs
  Push-Location $dir
  npm.cmd ci
  node --test '--test-name-pattern=S4a|F6 previews|integration|M-07|M-11' tests/manifest-maintenance.test.mjs
  npm.cmd run verify
  Pop-Location
}
```

Set the same environment variables with `$env:` and run `npm.cmd run test:maintenance-safety` for the browser checks. Use the actual legacy commands in [FIX-REPORT](FIX-REPORT.md#reproduce-and-interpret) and run `ARCH_REHEARSE_INSTALLED=1` with `test:package` only after installation permission. Verify `git diff --check` and `git diff --cached --check`; never change global EOL settings.

## Automation Decision

Read-only audit and local diff preparation are suitable for independent repeat on the covered shapes. A write requires a proven owner/contract, an active grant and human review of the exact plan. A candidate derived from a branch change cannot grant itself access or acknowledge its own loss of coverage. Keep unattended automatic writes disabled. The candidate still reads manual v1 bindings and leaves existing catalogs readable; origin metadata must not travel back to CLI `3a8782b`, and old resume formats require a new explicit run. No published package, main merge, production rollout, or change to the separately pinned pilot is implied.