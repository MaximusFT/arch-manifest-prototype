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