# Independent Review Handoff

## Scope

Review `4d02da8c8d66332132f04aadf67d5f2794c4123b..origin/codex/explorer-frontend-journeys`. Obtain the final full SHA with `git rev-parse origin/codex/explorer-frontend-journeys`; the revision containing this report cannot include its own hash. The branch is separate from `main`. No Pages publication or merge was performed.

| Stage | Commit or subject |
| --- | --- |
| Cedar data | `1ccea8f` Expand Cedar CRM as a client architecture case study |
| Frontend and Page | `51779a3` Add frontend and page views over declared relationships |
| Research and journeys | `cf8ba31` Add declared journeys, catalog research and local views |
| Impact, Changes and Runtime | `72220c8` Add local impact, changes and runtime analysis |
| Pilot and readiness | Rehearse Explorer pilot and measure large catalog readiness |

[Progress evidence by acceptance ID](PROGRESS.md) records A1–A3, B1–B4, C1–C4, D1–D4, E1 and E4 as PASS, and E2/E3 as BLOCKED. Read the [specification](SPEC.md) and [acceptance protocol](ACCEPTANCE.md); treat the journal as an index, not an independent result. The final implementation keeps `part-of` separate from dependencies, binds calls through all declared providers, and keeps observed findings separate from the catalog. Node and static reuse the same comparison and runtime algorithms. Secondary files are parsed in the browser in both modes.

## Reproduce

From the repository root, with Node.js 24+, npm, dependencies installed from the lockfile, and optional Playwright and the selected browser already available. The base checks do not require Playwright. Use a fresh output path for each build.

```sh
node --version
npm --version
git status --short --branch
npm run --silent arch -- --help
npm run verify
npm run test:package
npm run demo:crm -- --output .demo/explorer-review
npm run demo
git diff --check
git diff --cached --check
```

Serve only synthetic outputs, with these commands in separate terminals. Set `COMMERCE_CATALOG` to the `combined.yaml` path printed by `npm run demo`. The first server command assumes `.demo` contains only synthetic files; otherwise serve only the generated Cedar directory on loopback.

```sh
python3 -m http.server 4180 --bind 127.0.0.1 --directory .demo
npm run --silent arch -- view --snapshot .demo/explorer-review/snapshot.json --port 4196
npm run --silent arch -- view --port 4197
```

```sh
export SITE=http://127.0.0.1:4180/explorer-review/
export COMMERCE_CATALOG=.demo/commerce-EXAMPLE/combined.yaml
export BROWSER_CHANNEL=msedge
EXPLORER_RESEARCH=1 EXPLORER_FIXTURES_URL="$SITE" \
  node scripts/check-explorer-browser.mjs "$SITE" http://127.0.0.1:4196/
node scripts/generate-explorer-load.mjs .demo/explorer-review/load.yaml
node scripts/benchmark-explorer.mjs "${SITE}?manifest=load.yaml" .demo/explorer-review/load.yaml
node scripts/rehearse-explorer-pilot.mjs .demo/explorer-review
npm run --silent arch -- diff .demo/explorer-review/combined.yaml .demo/explorer-review/after.yaml
npm run --silent arch -- drift .demo/explorer-review/combined.yaml --evidence .demo/explorer-review/runtime.json
```

Set `PLAYWRIGHT_MODULE` to an existing Playwright module entry if it is installed outside this checkout; omit `BROWSER_CHANNEL` to use Playwright Chromium when available. Stop the test servers when done. No new package is required by the viewer or CI checks.

## Final route

The [recorded browser test](../../scripts/check-explorer-browser.mjs) is the reproducible DOM evidence. Open Cedar `combined.yaml` → Frontend → `component:demo/create-order-page` → `component:demo/discount-preview` → `api:demo/customer-api / GetCustomer` → `response.tier` → Impact. Expect three direct users, two pages, two owners. Open the `component:demo/loyalty-information` declaration from Impact. It returns to Customer Profile with the same field exposed.

Run `create-order` through step 17: SMS only when notifications are enabled. `purchase-analytics` and `order-notifier` subscribe separately; neither is an HTTP response. Compare with `after.yaml`, swap sides, and load `runtime.json`. The evidence run ID is `order-preview-example`. Confirm all four statuses, show and clear the temporary layer, then replace the catalog with Commerce. Old journeys, analysis inputs and overlay must not follow. The CLI and browser parity tests use the same generated inputs, not a hand-built UI stub.

## Load results

Synthetic seed `20261221`, SHA-256 `6a99fd30ff0698d2adacc130a10552c5344b88905d86d421eb26ece783bb3a50`. 531,283 bytes; 100 services, 20 MFEs, 300 APIs (100 events), 50 resources, 567 entities, 2,685 unique edges and zero unresolved targets. The shared API has 175 direct consumers. The client tree retains 116 nodes after expansion. Tested headless Edge 159.0.4402.72, Darwin 25.6.0 arm64, Apple M4 Max (14 logical CPUs), 36 GiB. Each run used a clean context at 1440x900. Times include Playwright action, visible DOM result and two animation frames; this is not a human or production SLA.

| Action | Warm-up, ms | Five samples, ms | Median | Max | Target median |
| --- | ---: | --- | ---: | ---: | ---: |
| Open to interactive | 340 | 329, 304, 309, 313, 316 | 313 | 329 | 5000 |
| Search | 32 | 33, 34, 31, 33, 33 | 33 | 34 | 300 |
| Filter | 95 | 97, 98, 96, 96, 96 | 96 | 98 | 300 |
| Expand branch | 55 | 58, 55, 57, 56, 53 | 56 | 58 | 1000 |
| Impact | 108 | 109, 106, 106, 107, 90 | 106 | 109 | 1000 |

No browser errors, HTTP failures, hangs or lost nodes were observed in these runs. The initial and repeated runs met the targets. The generator test validates topology and anchors; there are no wall-clock assertions in CI.

## Readiness

| Audience | Decision | Basis |
| --- | --- | --- |
| Synthetic demo | Ready | A–D and final browser route passed; E1 within targets. |
| Internal pilot | Ready with limits | Safe to start an explicitly scoped, isolated read-only pilot. E2/E3 remain blocked; no measured real maintenance burden or human task success. |
| Wider use | Insufficient evidence | No real app, cross-device performance, human usability, or external deployment verification. |

| Priority | Remaining risk and check |
| --- | --- |
| High for rollout | Coverage and owner quality depend on authored declarations. Run the [approved real pilot](PILOT.md), record missing/incorrect/uncheckable links, and do not infer a runtime failure from missing imports. |
| Medium | Dense contracts can make a full diagram hard to read. Use the relationship list, filters and collapse; repeat E1 on a smaller laptop and review dense layouts with a human. Limit claims to the measured fixture. |
| Medium | Browser/clipboard/storage policy and accessibility across devices are not established. Repeat C4 and B–D on another machine, non-Chromium browser, mobile touch and assistive technology; test HTTPS static prefix with the target hosting policy before any publication. |
| Low | Figma alignment is not verified: no reference frames supplied. Rendered desktop/mobile screens were reviewed against the existing interface and written acceptance criteria. |

Use the [independent reviewer prompt](ACCEPTANCE.md#промпт-для-независимого-ревьюера). Compare source and results, especially containment, input replacement, incomplete imports, exact field identity, source-only changes and evidence scope. For each defect, report priority, file and line, reproduction, expected and actual behavior. Keep real pilot data outside Git and do not modify the implementation during the independent review.