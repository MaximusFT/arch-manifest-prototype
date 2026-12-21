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