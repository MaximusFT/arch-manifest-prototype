# Cedar CRM Demo

Cedar CRM is a fictional customer and order management platform. This is a read-only model, not a running CRM. All contracts, categories, policies, and owners are synthetic. There are no endpoints to call, customer records, credentials, or internal company assets in the demo.

## Three Repositories

| Catalog | Owns | Notable connections |
|---|---|---|
| [workspace.yaml](workspace.yaml) | Agent console, two microfrontends, four pages, business blocks, libraries and shared state | Loads microfrontends; blocks declare their own calls and state access |
| [core.yaml](core.yaml) | Customers, orders, promotions, products, and purchase events | Two PostgreSQL stores, Redis cache, and API/event contracts |
| [integrations.yaml](integrations.yaml) | Account sync, analytics, notifications, and local declarations for external services | External CRM and account storage, SMS, purchase subscriptions, unresolved reporting API |

These files stand in for YAML exported by three repositories. The `source` anchors point to declarations in these inputs, not to a fictional implementation. [Catalog schema](../../catalog.schema.json) defines the artifact format. [Configuration schema](../../config.schema.json) defines the extractor inputs.

## Run And Publish

From the toolkit checkout, with its dependencies installed and Node.js 24+:

```sh
npm run demo:crm
```

The command prints a fresh site directory under `.demo/`. It contains the viewer, `combined.yaml`, three input catalogs, and the manifest schema. Serve that directory over localhost or HTTPS; do not open the page with `file://`. For example, with Python already installed:

```sh
npm run demo:crm -- --output .demo/cedar-site
python3 -m http.server 4180 --bind 127.0.0.1 --directory .demo
```

Open `http://127.0.0.1:4180/cedar-site/`. The output path must be new. For GitHub Pages, publish **only that generated site directory** as the Pages artifact. Assets and manifest paths are relative to the page; no Node server or browser build is needed at runtime. This command always builds the synthetic demo; do not copy private files into the published directory.

- By default the static viewer opens `combined.yaml`. Use `?manifest=catalogs/workspace.yaml` for another YAML served under the same site directory, or `?manifest=` for a blank start. Change the generated `default-manifest` meta value when configuring a different default for a static site.
- **Open manifest** replaces the graph for this tab. In static mode the file is parsed in the browser, not uploaded. A reload restores the configured startup file. The static validator checks the generated catalog profile and shared graph constraints; the Node CLI additionally runs Backstage validators.
- For the Node viewer, start empty with `npm run --silent arch -- view` or preload a file with `npm run --silent arch -- view .demo/cedar-site/combined.yaml`. To merge three inputs yourself: `npm run --silent arch -- merge examples/crm/workspace.yaml examples/crm/core.yaml examples/crm/integrations.yaml`.
- For the same three checked journeys in Node, launch `npm run --silent arch -- view --snapshot .demo/cedar-site/snapshot.json`. The build reads [the authored scenarios](journeys.mjs), resolves every step against the catalogs, and emits `journeys.json` for the exact bundled YAML bytes. A manual replacement clears journeys. A matching standalone sidecar can be opened explicitly in the viewer.
- Start at **Frontend**, open a page, or use **Journeys** to walk a documented sequence. Find `tier`, a contract, an owner or an operation with catalog search. Saved views store the selection and filters locally for the current catalog version, not the catalog itself.
- On **Create Order**, inspect the discount block's `GetCustomer` exchange and select **Analyze response.tier**. Direct usages, selected-but-not-used fields, and unknowns are distinct. **Changes** accepts two local manifests; the build includes `after.yaml` (new dependency, removed block, owner and field changes, and an independent source move). **Runtime** accepts an evidence JSON; the build includes `runtime.json`. Use the included buttons in the static demo or open the same files in Node. Neither layer edits or transmits the input documents.

## Follow a dependency

- In Architecture, open `agent-console` → `order-desk` → `create-order-page`.
  Select `product-selector` to highlight its incoming and outgoing arrows.
  **Fit selection** zooms to those connections. **Fit diagram** restores the whole graph.
  Click the empty canvas or press Escape inside the graph to remove the highlight.
  Node colors follow the declared type and external flag. Read and write arrows
  point from the participating module to the resource.
- In **Create order**, move from step 2 to step 3. Both modules stay visible
  around `basket-store`. The two arrows are separate declarations. They do
  not establish a direct call, a particular value transfer, or a runtime trace.
  The order comes from [journeys.mjs](journeys.mjs), packaged as journey data.
- Bookmarks and links preserve the frontend layout mode, dependency layer,
  collapsed branches and Impact query on the active manifest. Open the same
  manifest to reproduce the view. Separate versions opened for comparison
  and evidence files are not included. Field Impact reports type-only
  messages under **Needs verification**.

## Try These Cases

| Case | Where to look | What it demonstrates |
|---|---|---|
| Overview across repositories | Open the demo; select `via customer-api` between `agent-console` and `customer-service` | A summary edge through a contract, not a direct call by the shell. Supporting declarations jump to the original edges. |
| Drill-down, search, and return | `agent-console` → `order-desk` → `order-history-page` → `purchase-history`; or search `discount-rules` | Nested ownership boundaries, search across levels, breadcrumbs and browser Back. `hosts` is runtime composition, separate from `part-of`. |
| Request and response | `customer-profile-page` → `customer-summary` → `calls` → `customer-api` | `GetCustomer` sends `customerId`. The manifest lists five schema fields, three selected fields, and two used fields. The response is part of the exchange, not a reverse dependency. |
| Incoming dependencies | Select `customer-service` → **Who uses this component?** | Customer and order blocks, `place-order` and `account-sync` use the same API. The shell and desks are context, not duplicate callers. |
| Shared state | Open `selected-customer` → **Who reads or writes?** | Customer results write the ID; order confirmation and discount preview read it from a different MFE. For `session-store`, only authentication and navigation declare directional access. |
| Direct use and discounts | `order-service` → `place-order` → select `discount-rules` | `depends-on` is separate from containment; discount rules read promotions. The catalog does not include pricing algorithms. |
| Reads, writes, and categories | `order-service` → `place-order` → `order-db` → **Who reads or writes?** | Distinct readers and writer, each with its own documented categories. Open their edges to see the details. |
| Cache and retention | `product-catalog` → `catalog-cache` → **Who reads or writes?** | The same catalog reads and writes Redis, while its other read targets the order store. A one-day TTL is a declaration, not an observation. |
| Access declarations | `customer-service` → `customer-db` | Explicit `Allow` and `Deny` with a condition. Policy entries do not affect graph edges or prove deployment permissions. |
| Events and notifications | `order-service` → `place-order` → **Who uses this component?** → `purchase-events` | A publisher connects through AsyncAPI to two subscribers. `order-notifier` has a separate SMS call. No synthetic HTTP response is invented for an event. |
| External CRM and storage | `integration-worker` → `account-sync` → `external-crm-api`, then open the provider | Selected account fields cross an external API boundary. Its provider writes to `external-account-store`; its access and retention are unknown here. |
| Missing coverage | `integration-worker` → `purchase-analytics` → `reporting-api`; or open only `workspace.yaml` | References outside the imported scope stay unresolved. That is neither a runtime failure nor a fabricated service. |
| Inspector and canvas controls | Select a node or edge, zoom or pan, select **Fit diagram** | A local view change only. Invalid replacement files leave the current view intact. |

For `api:demo/customer-api / GetCustomer / response.tier`, declared users are `component:demo/customer-summary`, `component:demo/loyalty-information`, and `component:demo/discount-preview`. `component:demo/customer-results` selects it without declaring use. `component:demo/purchase-history`, `component:demo/place-order`, and `component:demo/account-sync` lack operation details. `component:demo/customer-search` documents a different operation. Commerce exercises the same containment, contract and resource primitives, with independent names and evidence.

## Backlog

- Extend documented journeys with branches and field mappings only when explicitly declared.
- Add optional typed payloads for resource reads/writes and per-event schemas extracted from contracts; a category is not a field list.
- Add first-class trust boundaries and data classifications. Do not infer effective authorization or encryption from ownership or a storage arrow.
- Extend the static journey sidecar with snapshot checks and agent tools. Those features still require the Node entry point.

## Guided demo and GitHub Pages

Choose **Start guided tour** to follow five stages of an order. Each Business view shows the declarations for its whole group. Switch to Technical for a single step and its immediate context. The event view retains the publisher and both subscribers.

Continue with **Next: order screen** to inspect Discount Preview, **Next: field impact** to review tier consumers, then **Next: trace the code** to compare the function, annotation and generated YAML. The order controls are illustrations. Selecting a block inspects its dependencies and never submits an order.

[The Pages workflow](../../.github/workflows/cedar-pages.yml) builds the source demo with `npm run demo:crm:source -- --output .demo/pages` and uploads only `.demo/pages/site`. Select **Settings → Pages → Source → GitHub Actions** before deploying. The [expected site URL](https://maximusft.github.io/arch-manifest-prototype/) is not a confirmed deployment. Pull requests verify without publishing; a `main` push or manual run on `main` can deploy after checks. Repeat from **Run workflow** on `main`; to roll back, restore the last verified revision with a normal revert commit. The site links back to the repository and supports local manifest imports without upload.

For a local rehearsal, build with a fresh `.demo/pages` path. Install Chromium once with `npx playwright install chromium` or use an existing browser. Run `npm run test:cedar-demo`. The workflow runs this same check before upload. Set `BROWSER_CHANNEL=msedge` for Edge and `PLAYWRIGHT_MODULE` if Playwright is installed outside this checkout. The test serves the artifact under `/arch-manifest-prototype/` with no server-side route fallback. The guided materials are bound to the site catalog; imported YAML and the reference viewer do not get a Cedar Overview, presentation, mockups, or source excerpts.

See the [presenter script](../../docs/explorer/CEDAR-PRESENTATION.md) and the [independent review handoff](../../docs/explorer/CEDAR-DEMO-REPORT.md) for verified routes and remaining gates.
