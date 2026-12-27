# Cedar CRM: independent review handoff

## Follow-up to the review of 2ff4410

- C1 and C2. The five Business frames now include the relations for each group. The final group also retains the publisher. Start guided tour continues from the order to Discount Preview, field Impact, source evidence, YAML and a local manifest action. The 17 Technical steps retain their individual selections.
- C3 and C4. The initial desktop map uses the demo's column order and opens the Inspector on selection. At 1280×720 in Edge the unselected map rendered names at 18.8 CSS pixels and edge captions at 14.1. The browser test checks minimum sizes and detects overlapping cards, labels and zoom controls at 1280 and 1440. It also checks the actual endpoints and relation types in every Business frame. The Pages workflow now installs Chromium and runs this suite before upload.
- C5 through C8. The order illustration includes product search, line items and a confirmation action. Overview counts come from the snapshot. Source shows code, annotation and YAML side by side where space permits. Back to field impact restores the chosen depth and question. A browser test goes through depth 3, source reload and return.
- Local checks on Windows with Node 24 included offline npm ci in a separate checkout with the patch applied, all three demo builds, test:package, test:cedar-demo at four viewport sizes and check-explorer-browser against Node and static /site/. GitHub-hosted CI, public deployment and a spoken rehearsal remain unconfirmed.

## Original delivery

Implementation tested: `eacd0716eac117782e620a73126a60af9fb7bbbc`. Baseline: `9212434` (task branch from `907ea4c`). The follow-up commit is documentation only. This is a synthetic demonstration candidate, not a deployed site or a record of independent human review.

## Acceptance evidence

Unless stated otherwise, checks use the implementation revision above and the source-built site in Edge. `PASS` means the stated local check passed; `PARTIAL` names the gap.

| ID | Status | Reproduction and observed evidence | Limit |
|---|---|---|---|
| D1.1 | PASS | Compare `.demo/cedar-review/before` and `.demo/cedar-review/after`: Architecture, Frontend, Order Page, Journey 2/3, Inspector and Impact at 1440x900, 1280x720, 1024x768 and 390x844. Set `CEDAR_SCREENSHOTS` to capture the after set. | Generated captures are local and excluded from Pages and Git. Viewport emulation, not physical hardware. |
| D1.2 | PASS | Open Architecture and Present. Names precede types; Cedar graph names are readable while accessible labels and tooltips retain identifiers. Node, catalog and legend markers use the same shape/color for each type. Relationship legend swatches show an arrowhead. | Not compared to Figma: no selection link supplied. |
| D1.3 | PARTIAL | At 1280x720, the canvas controls and selected relation are in the viewport. Browser test selects a graph edge with Enter and checks one active edge. Discount Preview's Inspector gives its purpose before declaration and outgoing links. List, Fit and zoom remain available. | No exhaustive overlap audit for arbitrary graphs or manual high-zoom/accessibility audit. |
| D2.1 | PASS | Open the empty Pages hash, then use Overview shortcuts or Start guided tour. Confirm computed inventory, repository link and Open manifest. Direct links open the requested view instead of Overview. | The Overview is only available with matching Cedar materials. |
| D2.2 | PASS | Open the four Overview questions: step 1 of 17; GetCustomer response tier; Order Service dependents through Order API; UpsertAccount to external CRM with storage policy not established. Use Back or Cedar overview, and reload the tier answer route. | These are declared relationships, not runtime behavior or policy verification. |
| D2.3 | PASS | Edge serves only the static folder under `/arch-manifest-prototype/`. Exercise cold load, Back, reload, a descriptor with the wrong catalog hash and a local YAML containing Cedar names. The latter has a neutral Explorer header and no tour content; Cedar overview returns to the original catalog. | Separate original browser suite exercises explicit manifests and delayed Journeys. Hosted behavior is not inferred. |
| D3.1 | PASS | Use Present, Previous/Next, the section selector, keyboard Right and Escape. Explore step 17 in Inspector. Compact controls, progress and graph render at all four sizes. | The implementation does not request fullscreen. No physical projector or device rotation test. |
| D3.2 | PASS | Switch Business/Technical on the Create order journey. Validation requires exactly one group per technical step; the test visits all 17 selector entries and checks the final group. Other journeys retain their ungrouped technical steps. | Group narration is author-supplied, not generated from traces. |
| D3.3 | PASS | Steps 2/3 retain the three node transforms, switch the active edge from writes to reads and have no selector-to-basket call. End group shows two subscribes arrows, a publisher and the conditional SMS step. | Arrows show declaration direction. No delivery ordering or subscriber-to-subscriber call is inferred. |
| D4.1 | PASS | Show UI preview on Create Order Page and Customer Profile. On Order, $48 + $12 = $60; Gold 10% yields $6 off and $54 total. Both previews say Illustrative UI. Browser request checks reject off-site or non-GET requests. | Values and geometry illustrate a possible UI, not a working CRM. |
| D4.2 | PASS | Pick Discount Preview using Enter and check Inspector: Selected Customer and Basket Store reads, Feature Flags use, GetCustomer and EstimateDiscount calls. Switch to Diagram, then List, then Back to the same selected block. Click source story's declared relation to inspect its exact GetCustomer edge. | Source story proves the tier transfer only, not all effects of the block. |
| D4.3 | PASS | Product Selection and Shopping Basket follow Journey steps 2/3. Both previews support keyboard selection. Reference pages and imports fall back to ordinary Frontend. Import a synthetic YAML with overlapping names and check that no preview or source remains. | No device-specific touch or screen-reader certification. |
| D5.1 | PARTIAL | Open GetCustomer -> response -> tier at depth 2. Three declared readers, one selected-not-used. Customer Results returns displayName; Discount Preview passes returned tier into pricing. The existing Impact suite also checks depth and field navigation. | The new Cedar test does not independently enumerate every alternate operation and unknown-field case. Impact identifies candidates for review, not guaranteed failures. |
| D5.2 | PASS | Open both source stories, compare code, actual annotation and YAML, then open the declared edge. Three input YAMLs and combined YAML are linked. The build checks allowlisted symbols and evidence against extracted fields; wrong evidence fails the fixture test. Clean builds pin source links to the snapshot revisions; the reference viewer does not link excerpts. | Hand-written declarations are not arbitrary code inference; source and contract changes still need review. |
| D5.3 | PARTIAL | [Presenter script](CEDAR-PRESENTATION.md) schedules 8:05 with backup deep links. The timed Edge route/assertion and screenshot run across four sizes took 7.164 seconds and exercised the key transitions. | An actual 7–10 minute spoken rehearsal was **NOT RUN**; browser time is not presentation time. |
| D5.4 | PARTIAL | [Workflow](../../.github/workflows/cedar-pages.yml) YAML checked locally: PR checks only; successful `main` build gates upload and deploy; serialized per ref; only `.demo/pages/site` uploaded. The checker verifies exact file set, regular files/no symlinks, vendor assets/licenses, content hashes and relative asset paths. | Hosted CI and deployment **NOT RUN**. Pages API returned HTTP 404; no public deployment or published SHA confirmed. No Settings changes or merge performed. |

## Before and after

- At 390x844, the baseline Architecture canvas controls ended at y=901, below the viewport. After the canvas sizing adjustment the measured bottom was about y=792; the final browser test checks that the entire control row fits on all four sizes. The final 390x844 Present capture shows the controls, conditional SMS and both subscription branches without overlapping the graph.
- At 1280x720, the baseline page showed a declaration list. The after view opens four selectable UI blocks without a duplicate list below. Focus and selected state are visible on Discount Preview. Inspector purpose, ref and the first relations fit beside it; the details panel can scroll independently.
- The after Architecture/Present views prioritize readable names and keep types as secondary text. Existing graph layout and edge routing are reused. The explicit Basket Store frame and final event sink make these two sections stable; the work does not promise collision-free routing for every catalog.
- A direct tier question replaces manual subject, operation and field selection. The return link and browser Back restore previous views. Two source stories add a way to check provenance rather than infer use from field names.

## Repeat locally

With Node 24 and Playwright plus an already provisioned browser, run in a checkout with a fresh `.demo/pages`:

```sh
npm run verify
npm run demo
npm run demo:crm
npm run demo:crm:source -- --output .demo/pages
npm run test:cedar-demo
python3 -m http.server 4181 --bind 127.0.0.1 --directory .demo/pages/site
```

Open `http://127.0.0.1:4181/`. For Edge, set `BROWSER_CHANNEL=msedge`. If using Playwright outside the checkout, set `PLAYWRIGHT_MODULE` to its entry point. [Browser test](../../scripts/check-cedar-browser.mjs), [site checker](../../scripts/check-cedar-site.mjs) and [material tests](../../tests/cedar-materials.test.mjs) run from `test:cedar-demo`. Inventory stayed **52 entities, 88 edges, 8 contracts**, with `customer-profile` **8**, `create-order` **17** and `external-account` **4** steps. The `reporting-api` gap remains visible.

The clean detached checkout passed typecheck, 284 tests, build, all three demo builds and `test:cedar-demo` using copied existing dependencies. [Previous browser suite](../../scripts/check-explorer-browser.mjs) passed Node, `/site/` and `/explorer-review/site/`, including delayed Journey imports. Offline `npm pack` and a loopback smoke test of the extracted archive confirmed index, `demo.js` and `mark.svg` match the packaged bytes. `npm ci` and `npm run test:package` were **NOT RUN** locally because they install dependencies and explicit consent was unavailable; archive smoke is not a substitute for that gate.

With YAML alone, Architecture, Frontend, search, Inspector, field Impact, and existing Changes/Runtime inputs continue to work. Journeys require a matching companion file or snapshot. Overview, questions, Present narration, UI Preview and source excerpts are bound to the Cedar source-demo materials. The `demo:crm` reference build, Node viewer and arbitrary YAML still open without them.

## Publication handoff

[README](../../README.md) and [Cedar instructions](../../examples/crm/README.md) describe Pages setup, repeat and revert. The owner can enable **Settings -> Pages -> Source -> GitHub Actions** and request review. After authorized merge and green `main` deploy, verify the deploy job's actual URL and SHA against [the expected URL](https://maximusft.github.io/arch-manifest-prototype/), then open all three journeys, a direct tier link, a UI preview and return to Overview. Record hosted CI and deployment separately from the local gate.