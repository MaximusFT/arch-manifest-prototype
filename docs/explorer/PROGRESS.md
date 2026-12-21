# Explorer Delivery Log

Branch: `codex/explorer-frontend-journeys`. Base: `4d02da8`. Clean checkout; local main already current. Node 24.22.3, npm 11.19.1. Baseline: 211 tests, typecheck, build and `test:package` passed. No new dependencies installed.

Real application and human participants are not authorized or identified. No neighboring projects will be scanned. E2 and E3 require separate inputs.

## 1. Cedar data

Expected: customer results write the selected ID; order modules read it without inheriting calls into either MFE. `component:demo/customer-summary`, `component:demo/loyalty-information`, and `component:demo/discount-preview` declare `GetCustomer` response `tier` usage. `component:demo/customer-results` selects it without declaring use; `component:demo/purchase-history` has an unspecialized call. The order API receives `CreateOrder`, the service explicitly depends on its handler, and only the handler writes order data and publishes the purchase event. Analytics and conditional SMS are separate consumers.

Revision: `Expand Cedar CRM as a client architecture case study`.

| ID | Status | Reproduction and result |
| --- | --- | --- |
| A1 | PASS | [CRM build test](../../tests/crm-site.test.mjs): merge and build agree; one shell, two hosts, four pages, three state resources, three client teams, exact entity anchors, only reporting unresolved. |
| A2 | PASS | Same test: 5/3/2 field sets, exact tier groups, cross-MFE state, POST operation, order write and publication, two subscribers and conditional SMS. See the [synthetic walkthrough](../../examples/crm/README.md). |
| A3 | PASS | Same test: browser/Node parity for combined and workspace, duplicate/provider/cycle rejection, TTL and policies. `npm run demo` generated the Commerce catalog and drift report. |

Stage gates: `npm run verify` (211 tests), `npm run test:package`, `npm run demo:crm`, `npm run demo`, `git diff --check` passed. The examples describe declarations, not deployed behavior.

## 2. Frontend and Page views

Revision: `Add frontend and page views over declared relationships`. Stage 1 remote: `1ccea8fdf2072cdcda882874d57611047e7c0a86`.

| ID | Status | Reproduction and result |
| --- | --- | --- |
| B1 | PASS | [Frontend route](../../scripts/check-explorer-browser.mjs): 20 visible tree entries; collapse both desks, inspect original declarations, expand. [Projection test](../../tests/frontend.test.mjs) verifies no parent self-call and retains both providers. |
| B2 | PASS | Browser route: both page views, operation details, service Usage, selected-customer Storage and history. State access follows reads/writes, not shares-state. |
| B3 | PASS | Commerce and an independent fixture passed in Node/static: two same-name sites with distinct refs, separate empty page, external hosts without containment, both providers, and backend-only empty state. |
| B4 | PASS | Static and Node at 1440x900, 390x844, 780 and 781 px: keyboard branch toggle, Back, legacy fragment, Fit/zoom/pan and no document overflow. No Figma reference supplied; no Figma alignment claim. |

`npm run verify` (212 tests), `npm run test:package`, `npm run demo:crm` and browser routes in installed Edge passed. Run `COMMERCE_CATALOG=<commerce-combined> BROWSER_CHANNEL=msedge node scripts/check-explorer-browser.mjs <static-url> <node-url>` with Playwright already installed, or point `PLAYWRIGHT_MODULE` to an existing Playwright module entry point.

## 3. Journeys and research

Revision: `Add declared journeys, catalog research and local views`. Stage 2 remote: `51779a389003375ded0a86acaeec3c8ca6e522ea`.

| ID | Status | Reproduction and result |
| --- | --- | --- |
| C1 | PASS | [CRM parity](../../tests/crm-site.test.mjs) compares exact step IDs, operation names and conditions. [Browser route](../../scripts/check-explorer-browser.mjs) runs all three journeys, jumps to the last step, opens a second tab, restarts, exits and restores Frontend in Node snapshot and static. |
| C2 | PASS | Corrupt supplemental and primary inputs in the browser; mismatch and unknown edge in the parity test. Delayed sidecar resolution after workspace replacement leaves journeys empty. Nested startup, blank launch and disallowed startup paths checked. |
| C3 | PASS | Browser shows tier, GetCustomer, database, owner and nested block results. Owner/type/depth eliminate results; reset restores them. Used fields are indexed separately from selected and schema fields. |
| C4 | PASS | Same route: second-tab journey and step, Back/Forward for filters, save/rename/reopen/delete, old fragment and denied storage fallback. Saved views are scoped to the exact version identity and store navigation, not YAML. |

`npm run verify` (212 tests), `npm run test:package`, fresh `npm run demo:crm`, and browser routes passed. Add `EXPLORER_RESEARCH=1` to the stage 2 browser command and run Node with `--snapshot <static-directory>/snapshot.json`. Snapshot step `operation` is optional; prior manifests and IDs are unchanged when absent. The generated static sidecar uses a byte digest and is not attached by matching entity names.

## 4. Impact, Changes and Runtime

Revision: `Add local impact, changes and runtime analysis`. Stage 3 remote: `cf8ba3104b4e87b5c0925b45b92034f04c100947`.

| ID | Status | Reproduction and result |
| --- | --- | --- |
| D1 | PASS | [Cedar test](../../tests/crm-site.test.mjs): three declared users of `GetCustomer` response `tier`, two pages and correct selected/unknown groups. [Browser route](../../scripts/check-explorer-browser.mjs): Discount Preview → tier → Impact → Loyalty Information's declaration. |
| D2 | PASS | [Pure tests](../../tests/impact.test.mjs): exact API, path, direction, operation and case, diamond/alternative, cycle, depth truncation, event and ambiguous producers, no `part-of` dependency. |
| D3 | PASS | Same Cedar pair produces identical CLI/library and browser comparison in both directions. Browser: identical inputs, source-only, removed component in Before Impact, swapped sides, malformed After leaves prior comparison. |
| D4 | PASS | Same algorithm and schema for CLI/browser. Cedar exercises one of each status; Commerce exercises confirmed, undeclared and unresolved, with no false not-observed. Browser filter, observed diagram, clear and bad evidence pass. |

`npm run verify` (215 tests), isolated `npm run test:package`, fresh `npm run demo:crm`, `git diff --check`, and Edge B–D routes in both builds passed. DOM test asserts no POST or off-origin request during secondary imports and literal display of markup. File boundary and disallowed path checks run in the focused test. Add `EXPLORER_FIXTURES_URL=<static-root-url>` to the stage 3 browser command. Changes and Runtime parse additional files locally in both builds. Runtime confirms calls for the supplied evidence set only.

## 5. Readiness and review handoff

Revision: `Rehearse Explorer pilot and measure large catalog readiness`. Stage 4 remote: `72220c8d75d73b4014a6b033ffcaa4990212e854`.

| ID | Status | Reproduction and result |
| --- | --- | --- |
| E1 | PASS | [Generator](../../scripts/generate-explorer-load.mjs), [benchmark](../../scripts/benchmark-explorer.mjs), and [raw results](REVIEW.md#load-results). 567 entities, 2,685 edges, no missing targets or lost tree entries. All five median targets met on the recorded local Edge profile. |
| E2 | BLOCKED | No authorized application, connected service repositories/exports, workflow owner, or approved revisions. [Protocol and blank record](PILOT.md). Synthetic rehearsal: 12 matched, 0 absent, 0 incorrect, 0 uncheckable; two changes validated; Commerce extract/check/merge passed. No real maintenance or authoring time measured. |
| E3 | BLOCKED | No approved participants. [Synthetic answer key](PILOT.md#synthetic-rehearsal-not-participant-evidence) is not participant data. No completions, timings or usability claims. |
| E4 | PASS | [Separate readiness decisions and remaining risks](REVIEW.md#readiness). Demo ready; isolated pilot ready with limits; broader readiness not established. |

Resolved in this iteration: custom component types under client ancestors disappeared; nested page blocks leaked into their parent's Page View; applying filters could remove visible tree ancestors; first mobile Page entry inherited the list's scroll. Regression tests cover custom types, nested page ownership and first Page entry; the full browser route and benchmark were rerun.

Final checks: help, verify (217 tests), isolated package, fresh static build, Commerce, clean diff, empty Node and the final route in Edge static and Node including 1440x900, 390x844, 780/781 px. See [review handoff](REVIEW.md) for commands, exact input IDs and limitations. No Pages publication or merge into main.