# Architecture Catalog Toolkit

See the [proposed architecture verification pilot](docs/manifest/autonomous-engineering.md) for planned work on policies and agent context.

Describe important modules and their relationships next to your code. Generate a versioned, Backstage-compatible YAML catalog, review architecture changes, and combine several repositories into one declared model.

The toolkit is for business boundaries: applications, services, microfrontends, pages, modules, APIs and shared resources. It is not a dependency graph of every function or UI component, and it does not infer how your application behaves at runtime.

It provides:

- `@arch` annotations for JavaScript and TypeScript, with a configuration-only option for other languages.
- A deterministic `arch.catalog.yaml` that can be committed and checked in CI.
- Typed relationships such as calls, reads, writes, shared state and runtime composition.
- Multi-repository merging, architecture diffs, Mermaid export, and a local browser viewer.
- A standalone CLI, typed library API, examples and a reusable agent skill.

The current package is distributed as a local tarball; it is not published to npm. Its technical package name is `arch-manifest-prototype`, and its executable is `arch`.

## Quick Start

Requires Node.js 24+. Run from this directory:

```sh
npm ci
npm run verify
npm run demo
```

The demo creates a fresh `.demo/commerce-*` directory with three extracted catalogs, `combined.yaml`, `architecture.mmd`, and `arch.drift.json`. The report compares the combined catalog with the bundled synthetic evidence.

For the public-style Cedar walkthrough, run `npm run demo:crm:source -- --output .demo/pages` with a fresh output path. Serve only `.demo/pages/site` on loopback. [Cedar CRM: setup and walkthrough](examples/crm/README.md) covers the guided tour, illustrative UI, field Impact and source evidence. The expected Pages URL is [maximusft.github.io/arch-manifest-prototype](https://maximusft.github.io/arch-manifest-prototype/); publication is not confirmed. In **Settings → Pages → Source**, select **GitHub Actions**. Only a verified `main` build can deploy. Use **Run workflow** on `main` to repeat a deployment, or revert to a verified revision with a normal commit to roll back. `npm run demo:crm` still builds the reference catalog without the guided materials.

Run `npm run demo:crm:source` to build the same declared model from the three independent [TS fixture projects](examples/crm-source/README.md). `noSystem` explicitly omits the configured system default; `nativeDependsOn` emits only the native Backstage property. Existing `dependsOn` still emits both forms.

Open its combined catalog in the browser:

```sh
npm run --silent arch -- view combined.yaml --root .demo/commerce-EXAMPLE --port 4173
```

Use the directory printed by the demo. `view` binds only to `127.0.0.1` and prints the URL. It accepts one merged catalog or several repository catalogs. It does not install browser dependencies, require an account, or send catalog data to an external service.

### Use in Your Repository

Build and create a local installable archive:

```sh
npm pack
```

In the target repository, install that archive, then provide your actual system/owner names:

```sh
npm install --save-dev /path/to/arch-manifest-prototype-0.1.0.tgz
npx --no-install arch init --namespace storefront --application app-shell --system system:commerce/platform --owner group:default/platform-team
```

`init` creates config only. Add declarations at business-module entry points, for example:

```ts
/**
 * @arch component app-shell website -- Storefront application shell
 * @arch calls api:cart/cart-api -- Load and save the basket
 */
```

```sh
npx --no-install arch extract
npx --no-install arch check
npx --no-install arch graph arch.catalog.yaml > architecture.mmd
```

Cross-repository APIs and resources use full refs. Their providers declare the native API/Resource entities in their own config. Missing providers stay unresolved; they are never guessed. For languages without a source-comment adapter, use native entities in config as shown in `examples/sidecar/arch.config.yaml`.

### CI and Agent Use

In a consuming repository where the tarball/package is already a dependency:

```sh
npm ci
npx --no-install arch check --root .
```

Exit 0 means current, 1 means missing/stale, 2 means invalid/refused. This command does not publish comments or modify output. In this toolkit repository, `npm run verify` checks types, all tests and the distribution build; `npm run test:package` separately installs the tarball into a temporary production consumer and checks every command, examples and the typed API.

The reusable skill is bundled at `.agents/skills/architecture-catalog/SKILL.md`. Explicitly copy it into the consuming repository's corresponding skill directory when desired; package installation alone does not enable discovery there. Do not automatically modify user-level agent settings.

## Why Use It?

A codebase can show that a module makes an HTTP request without showing which service a runtime URL points to. A basket page can depend on a draft-cart service without owning that service's persistence logic. Several repositories may together form one product.

The toolkit lets developers declare that missing architectural context next to the relevant business module. The generated catalog can be reviewed alongside a pull request and read by another tool without executing the application's code or build.

Pure static analysis cannot recover the full picture:

- API clients often receive the target URL at runtime (config, env, DI), so the code does not say which service is called.
- Business relationships are invisible in code. Example: the `Basket` UI has no draft-cart logic, but a separate `cart-draft-service` persists the cart across devices. The relationship exists only through an endpoint.
- Agent-inferred graphs are guesses. Owner corrections made in a UI are lost or drift when the code changes.

## How It Works

Developers declare architecture facts in source comments or configuration. The extractor validates those declarations and writes a Backstage-compatible YAML stream. Consumers can read or merge the catalogs without importing application code.

```mermaid
flowchart LR
  A[Comment markup in code] --> B[Extractor CLI]
  C[Repo config: system, owner, defaults, app-level deps] --> B
  B --> M[Generated catalog YAML committed]
  M --> CI[CI freshness check and architecture diff]
  M --> V[Catalog consumer or viewer]
  M2[YAML repo B] --> V
  M3[YAML repo C] --> V
```

## Annotation Reference

See the [annotation examples](./examples/README.md) for a single repository, a callback passed through props, and contracts shared across repositories.

Design rules:

1. One tag per line, `@arch <verb> <arguments> [-- description]`. The delimiter is two ASCII hyphens surrounded by spaces. Descriptions are data, never executable instructions.
2. Declare an element once, at the module entry point (`index.ts`, controller, package file), never in every file.
3. Defaults come from a repo-level config (`system`, `owner`, `lifecycle`, namespace), so a typical block is 2–5 lines.
4. Input refs may be short. `partOf`/`hosts`/`dependsOn` default to Component; `owner` to Group; `system` to System; `provides`/`calls`/events to API; `reads`/`writes`/`sharesState` to Resource. Omitted namespace means the configured namespace. Generated refs are always full, lower-case `kind:namespace/name`. `uses` requires an explicit Component or Resource kind.
5. Extraction is language-aware. The TypeScript parser recognizes actual TS/JS comments, not strings containing `@arch`. Other languages use the configuration-only mode; their source comments are not parsed.
6. Verbs map to native Backstage fields or to the typed-relation extension described below.
7. `component <name> <type> -- <description>` is mandatory. Metadata tags (`owner`, `system`, `partOf`) may appear once per declaration; unknown verbs and repeated declarations are errors. Primitive UI elements are out of scope by convention.
8. `partOf` gives one logical parent, not a runtime call. HLD/LLD views select and summarize this hierarchy; they do not turn descendant or import dependencies into direct calls.
9. A block comment is one declaration block. Adjacent line comments separated only by whitespace form one block; executable code separates blocks. Tags must start a comment line (after an optional JSDoc `*`), not appear inside prose. Metadata and `provides` tags do not take relation descriptions; API descriptions belong to their config entity.

Verbs:

| Verb | Meaning | Backstage output |
|---|---|---|
| `@arch component <name> <type> -- <description>` | Declares a business element (`website`, `microfrontend`, `service`, `page`, `module`, `api-client`) | `kind: Component`, `spec.type`, `metadata.description` |
| `@arch partOf <component>` | Drill-down parent (LLD) | `spec.subcomponentOf` |
| `@arch owner <group>` | Overrides repo default | `spec.owner` |
| `@arch system <system-ref>` | Overrides repo default for a module in a different product | `spec.system` |
| `@arch provides api:<name>` | Exposes an API already defined in local config | `spec.providesApis`; never invents `API.spec.definition` |
| `@arch calls api:<name>` | Explicit synchronous call through a contract | `spec.consumesApis` + `calls` interaction |
| `@arch publishes` / `subscribes api:<name>` | Event contracts | `providesApis`/`consumesApis` + typed relation |
| `@arch dependsOn <ref>` | Plain build/code dependency | `spec.dependsOn` |
| `@arch reads` / `writes` / `sharesState <resource>` | Data access semantics | `spec.dependsOn` + typed relation |
| `@arch hosts <component>` | Runtime composition (shell hosts MFE) | `hosts` interaction only; containment is declared separately |
| `@arch uses resource:<name>` or `component:<name>` | Third-party/cross-cutting service (Sentry, Stripe) | `spec.dependsOn` + `uses` interaction; external entity is explicitly declared |

Example business module:

```ts
/**
 * @arch component checkout-domain module -- Totals, payment and order placement
 * @arch partOf checkout-mfe
 * @arch dependsOn pricing-module
 * @arch dependsOn payment-module
 * @arch dependsOn order-module
 * @arch dependsOn checkout-api-client
 */
```

```ts
/**
 * @arch component basket-adapter module -- Basket snapshot adapter
 * @arch partOf checkout-mfe
 * @arch sharesState resource:product-store -- Shares the basket snapshot owned by Catalog
 */
```

```ts
/**
 * @arch component checkout-api-client api-client -- Checkout contract client
 * @arch partOf checkout-mfe
 * @arch calls api:cart/checkout-api -- Create order, confirm payment
 */
```

Provider-side TypeScript annotation:

```ts
// @arch component checkout-service service -- Checkout backend
// @arch provides api:checkout-api
// @arch writes resource:commerce-db
```

The consumer never points at the service directly; both sides point at the API entity. Merge joins them through it.

The provider config must include a native API entity with `type`, `lifecycle`, `owner`, and an actual, nonempty `definition`. In `arch extract` and `arch check`, set `spec.definitionFile` instead of `spec.definition` to embed a repository-relative `.graphql`, `.gql`, `.yaml`, `.yml`, or `.json` file. Paths that escape the repository, traverse a symlink, or reference the config or output are refused. The generated catalog contains only the embedded definition. Consumer repositories only reference APIs; unavailable providers remain unresolved. Backstage's entity validator checks the definition field, not whether its OpenAPI/GraphQL contents are semantically correct.

## Repository Configuration

Application-level defaults and dependencies:

```yaml
# arch.config.yaml
version: '0.1'
namespace: storefront
application: component:storefront/app-shell
defaults:
  system: system:commerce/platform
  owner: group:default/checkout-team
  lifecycle: production
output: arch.catalog.yaml
include:
  - src/**/*
exclude:
  - '**/*.test.*'
uses:
  - resource:external/sentry
# Native API/Resource/System entities may be declared in `entities`.
# Sentry is a Resource with type external-service, not kind External.
```

## Generated Catalog

Example output:

```yaml
apiVersion: backstage.io/v1alpha1
kind: Component
metadata:
  name: basket-adapter
  namespace: storefront
  description: Basket adapter
  annotations:
    backstage.io/source-location: url:https://github.com/org/storefront/tree/main/src/checkout/basket/index.ts
spec:
  type: module
  lifecycle: production
  owner: group:default/checkout-team
  system: system:commerce/platform
  subcomponentOf: component:storefront/checkout-mfe
  dependsOn:
    - resource:catalog/product-store
  architecture:
    version: '0.1'
    provenance: declared
    source:
      path: src/checkout/basket/index.ts
      line: 1
    interactions:
      - type: shares-state
        target: resource:catalog/product-store
        description: Shares the basket snapshot owned by Catalog
        provenance: declared
```

## Multiple Repositories

Entity refs (`kind:namespace/name`) are the join keys. Namespaces are stable logical scopes, not necessarily repository names. Shared contracts may live in a common namespace; each entity must have exactly one declaring source across the imported catalogs. Duplicate ids fail instead of silently overwriting.

The merge retains containment, explicit interactions, source locations and neutral native consumption/provision edges. Contract bindings list all providers and consumers; multiple implementations are not reduced to an arbitrarily chosen provider. Missing API and known API with a missing provider are distinct states. A reference that no imported catalog defines is unresolved, not automatically an external service. Ownership references are metadata, not missing architecture nodes.

## Backstage Compatibility

Backstage `catalog-info.yaml` already models most of what is needed:

| Need | Backstage kind / field |
|---|---|
| Business module, service, website, microfrontend | `Component` (`spec.type`, `spec.system`, `spec.subcomponentOf`) |
| Endpoint/API contract (REST, GraphQL, events) | `API` + `providesApis` / `consumesApis` |
| Database, queue, bucket | `Resource` + `dependsOn` |
| Third-party service (Sentry, payment provider) | `Component`/`Resource` marked external, referenced via `dependsOn` |
| Application / product grouping | `System`; native `Domain` import can be added later |
| Ownership | `spec.owner` (`Group`/`User`) |

What the toolkit adds:

- Declarations live in code comments next to the module, not only in a hand-maintained YAML.
- The YAML is generated and verified (lockfile behaviour), not hand-edited.
- Source location and declared provenance per entity and relation; separate future inferred/curated overlays.
- Multi-repository merge with explicit unresolved references.
- Architecture diffs and declaration validation.

The generated catalog is a separate file and never replaces a hand-written `catalog-info.yaml`. Backstage users can register it as another catalog location while avoiding duplicate entity declarations.

### Compatibility Boundaries

The test suite checks the pinned Backstage runtime kind validators and standard envelope/field-format policies. They retain the extension on Component, API, Resource and System; invalid envelopes and missing required fields are rejected. Our profile and semantic checks validate the extension separately. This does not certify every Backstage backend, custom processor or UI integration.

| Architecture concept | Native Backstage | Additional semantics |
|---|---|---|
| HLD nodes: app shell, MFE, service, API gateway, datastore, state store | `Component` (`spec.type` is free text), `API`, `Resource` | none |
| Drill-down service → page → domain → modules | `Component.spec.subcomponentOf` chain + `System` | a business domain module is a Component with type module, not automatically Backstage kind Domain; view selection belongs to the viewer |
| Teams | `owner`, `Group` | none |
| REST/GraphQL/gRPC calls | API consumption/provision + `API.spec.type` | explicit calls and descriptions; protocol labels derive from the contract, not runtime observation |
| Events | AsyncAPI `API` | publish vs subscribe direction needs typed relation |
| `depends-on` | `dependsOn` | none |
| `reads`, `writes`, `shares-state` | untyped `dependsOn` | typed relation in extension |
| `hosts` | no equivalent execution relation; containment is separate | typed relation only, no automatic dependency/parent |
| Relation description, provenance | — | extension |
| Source location | `backstage.io/source-location` annotation | none |
| Architecture rules (forbidden dependencies, no cycles) | — | separate rules file, not in entities |
| Canvas layout | — | viewer concern, never in the manifest |

Native names are at most 63 characters with alphanumeric segments separated by `-`, `_` or `.`; namespaces are lower-case DNS-like names at most 63 characters. Generated ids/refs are deliberately lower-case and explicit. Components require `type`, `lifecycle`, `owner`; APIs additionally require `definition`; Resource requires `type` and `owner`; System requires `owner`. The generated profile also requires descriptions and source locations.

Conclusion: Backstage entities are the base format. Native fields retain their native meaning; `spec.architecture` carries finer semantics. Compatibility of the standard graph projection is not a claim that stock Backstage renders the HLD/LLD experience or custom edge labels.

### Application-Level Dependencies

Cross-cutting dependencies are declared in repo config `uses` and attached to `application`, a real root Component. They are not copied to every module or placed in non-standard `System.dependsOn`. A viewer may display them as application context; it must not claim each module directly calls the external service. Native external entities live in `entities` with `spec.architecture.external: true` in generated output.

### Validation Contract

- `catalog.schema.json` validates an array of YAML documents after parsing. It is an overlay profile, not a replacement for the upstream schemas: `validateCatalog` also runs the pinned Backstage validators and policies.
- `config.schema.json` validates defaults, scan paths, application-level uses and native inline entities; `validateConfig` also validates those entities with Backstage.
- Committed extension data uses version `0.1`, declared provenance and relative POSIX source paths with one-based lines. Interaction source is optional and inherits its declaring entity's location.
- calls/subscribes project to `consumesApis`; publishes to `providesApis`; data access/uses/dependencies to `dependsOn`. hosts remains extension-only. Missing or mismatched native projections fail validation.
- Provided APIs must be defined in the same generated catalog. Consumed APIs may remain unresolved across repositories. Event interactions require AsyncAPI when the API entity is available; synchronous `calls` cannot target AsyncAPI. Unknown custom API types have no inferred protocol label. Definition-content validation is a separate future check.
- Duplicate entities, duplicate typed interactions and containment cycles fail. Dependency cycles are not universally prohibited; those belong to separately configured architecture rules.
- Output excludes wall-clock times and the commit SHA that contains the output: embedding that SHA creates a self-referential lockfile. Importers record the fetched revision separately. The writer sorts output deterministically and the merger is input-order independent.
- Paths are constrained lexically by the schemas; the extractor additionally checks repository-root containment and rejects selected symlink paths before reading. This is not a complete sandbox for a concurrently hostile filesystem.

## Agent Skill

When a repository contains the markup or manifest, the skill instructs the agent to:

1. Read the manifest first to understand modules, contracts and external dependencies before exploring code.
2. On code changes, update annotations of affected business modules and regenerate the manifest.
3. On PR review, flag: new calls/dependencies without declarations, declarations whose code was removed, business modules without a description/owner, and constraint violations.
4. Never invent relations: unknown targets are reported as questions, not written as facts.

See the [maintenance guide](docs/manifest/MAINTENANCE.md) for client discovery without an existing binding map, committed auditing, reviewed multi-file maintenance and recovery, and resumable aggregation. Installing the integration supplies local guidance; it does not start an agent or activate CI.

## Development

Requires Node.js 24+. Run from the package root:

```sh
npm ci
npm test
```

Typecheck and build use this package's own dependencies:

```sh
npm run typecheck
npm run build
npm run test:package
```

The parser, Node types and YAML dependency are local. Source tests use Node's TypeScript support; installed consumers use the built JavaScript distribution. Test coverage includes YAML text, complete CLI workflows, config-only extraction, examples and an isolated production tarball. No real-product import, static inference or running Backstage backend is claimed.

### CLI

`--root` selects the target repository; `extract`/`check` use its `arch.config.yaml` unless a relative `--config` path is provided. Use npm's silent mode when stdout is consumed as YAML/JSON.

```sh
npm run --silent arch -- --help
npm run --silent arch -- init --root /path/to/repository --namespace storefront --application app-shell --system system:commerce/platform --owner group:default/platform-team
npm run --silent arch -- extract --root /path/to/repository
npm run --silent arch -- check --root /path/to/repository
npm run --silent arch -- diff before.yaml after.yaml --root /path/to/catalogs
npm run --silent arch -- drift storefront.yaml cart.yaml --evidence arch.evidence.json --root /path/to/catalogs
npm run --silent arch -- merge first.yaml second.yaml --root /path/to/catalogs
npm run --silent arch -- merge first.yaml second.yaml --root /path/to/catalogs --output combined.yaml
npm run --silent arch -- graph combined.yaml --root /path/to/catalogs
npm run --silent arch -- explore combined.yaml --root /path/to/catalogs > architecture.md
```

- `extract` reads source annotations and writes the config's output (default example: `arch.catalog.yaml`). It does not execute the repository's build, scripts or imports.
- `init` creates a validated config from explicit names/owner values. It does not guess modules, modify code or overwrite any existing config. The default lifecycle is experimental; change it to the repository's actual lifecycle when appropriate.
- `graph` writes a Mermaid flowchart of the declared model. Typed edges and unresolved targets remain explicit. Dashed `in-system` links show component membership without repeating it for children in the same system. It is an export format, not an interactive HLD/LLD viewer or evidence of runtime behavior.
- `explore` writes a Markdown report with a top-level map and linked component views. Overview arrows labeled `via` summarize resolved API bindings across components; they never assert a direct call by a parent. Each component view shows its immediate `subcomponentOf` children, declared connections, API bindings, and the declaring source. Open the report in a Markdown preview with Mermaid support. Library consumers can generate the same report with `catalogToMarkdown(catalogs)`.
- `view` serves a read-only visual workspace for the same model. Select a node or relation to inspect its declaration or contract. Open a component to see its immediate children; navigate back through breadcrumbs or browser history. Search includes nested components. The URL fragment preserves the current level and selected node. Zoom, pan and fit only affect the view, not the catalog.
- Run `arch view` without inputs to start empty, then use **Open manifest** to load a generated YAML stream (including the result of `arch merge`). The loopback server validates it and returns the view to the requesting tab without saving the file or replacing the server snapshot. Reloading returns to the launch state. Invalid files leave the current graph intact.
- Select a component and choose **Who uses this component?** to see a focused map of its direct incoming relationships and consumers of its provided APIs or published events. Containment is navigation context, not usage. Inspect the original edges to see their declared contracts and source references. This view does not follow transitive dependencies or infer runtime traffic.
- Select a resource and choose **Who reads or writes?** to show its declared readers and writers. Optional `dataCategories` on a `reads` or `writes` interaction lists category names for that edge, not field values, table schema, or access grants. Generic dependencies and `shares-state` do not count as reads or writes. An empty group means no such edges were declared in the opened manifest, not that no such access exists.
- Optional `spec.architecture.storagePolicy` on a `Resource` documents access and retention without creating graph edges. `access` entries specify `principal` (component, group, or user ref), `action` (`read` or `write`), `effect` (`allow` or `deny`), and an optional `condition`. `retention` specifies `mechanism`, `scope`, and optional `durationDays`. Both accept an optional relative `source` with `path` and `line`. Omit unknown facts; the viewer does not evaluate rule conflicts, check deployed permissions, or infer a duration.
- `view --snapshot snapshot.json`, `query`, and `mcp` read the same verified snapshot. `mcp` serves read-only tools over stdio; use the `arch` executable directly so npm does not write banners to its protocol stream.
- `view --snapshot snapshot.json --preview step.json` opens an optional step comparison on a declared edge. The file pins `snapshotId` and `edgeId`; it supplies the input, decision, current branches, output, proposed path, and field comparisons. It is a read-only illustration, not a catalog change, runtime trace, or compatibility check. Omit `--preview` to use the normal viewer.
- `check` regenerates in memory and compares exact canonical YAML bytes. It returns 1 for missing/stale output and does not repair or mutate it. This is declaration freshness, not proof that declarations match runtime behavior.
- `diff` reads two generated-profile catalogs and writes a structured JSON change report, including source-only entity changes.
- `drift` compares one or more catalogs with an evidence JSON file (up to 16 MiB) and writes a JSON report to stdout. Exit 0 means the analysis completed, including reports with findings. Invalid inputs return 2.
- `merge` writes a Backstage YAML stream to stdout, or atomically writes `--output`. Unresolved architecture references are listed on stderr and remain allowed for partial access. Duplicate entity ownership is an error; the command does not silently merge conflicting declarations.
- No force-overwrite option exists. Hand-written output must be preserved; use a separate configured generated filename instead. Writer output mode is 0600; this is a local prototype, not a shared cloud publication workflow.

YAML config must contain exactly one document. Catalogs are streams of native Backstage entity documents, not a custom top-level wrapper. Aliases and custom tags are deliberately unsupported in v0.1. YAML reads/output are limited to 16 MiB. Source-scan limits and symlink policy remain as documented above; no complete concurrent-hostile-filesystem sandbox is claimed.

### Library API

The extraction API accepts parsed configuration objects (matching `config.schema.json`), not YAML strings. It does not write a manifest. To resolve `definitionFile` through the library, pass a trusted reader to `parseConfigYaml` or `validateConfig` before extraction; extraction never opens a definition path on its own.

```js
import { extractCatalog } from './src/extract.ts';

const config = {
  version: '0.1',
  namespace: 'storefront',
  application: 'component:storefront/basket',
  defaults: {
    system: 'system:commerce/platform',
    owner: 'group:default/cart-team',
    lifecycle: 'production',
  },
  output: 'arch.catalog.yaml',
  include: ['src/**/*'],
};
const entities = await extractCatalog([
  {
    path: 'src/basket.ts',
    text: '// @arch component basket module -- Persistent basket',
  },
], config);
```

`extractRepository(root, config, configPath?)` reads selected real files and records the actual config path. `diffCatalogs(before, after)` compares entity arrays; an empty array represents an absent baseline. `encodeCatalogYaml(entities)` serializes the generated Backstage stream; `parseConfigYaml` and `parseCatalogYaml` load YAML safely into validated objects. `writeGeneratedCatalog` performs guarded atomic writes, while the CLI controls the command workflow.

### Synchronous Exchanges

In a native Component declaration, add optional `operations` to a `calls` interaction under `spec.architecture.interactions`. Keep the same API in `spec.consumesApis`. The generated YAML carries these details, so opening the YAML does not require the source checkout or an analysis sidecar.

```yaml
type: calls
target: api:catalog/item-api
provenance: declared
operations:
  - name: GetItem
    request:
      type: ItemInput
      format: JSON
      selectedFields: [id]
    response:
      type: Item
      format: JSON
      schemaFields: [id, label, category]
      selectedFields: [id, label]
      usedFields: [id]
```

Operation names are unique within a call. Request, response, and relative `source` (`path` and `line`) are optional. The field lists are independently documented subsets, not inferred or assumed exhaustive. Responses do not create reverse dependencies. This extension does not replace containment, storage, event, or composition relationships, and it does not describe what happened during an execution.

The same exchange can be declared next to a JS/TS business entry point (including JSX/TSX and MJS/CJS/MTS/CTS):

```ts
// @arch component item-summary module -- Display the selected item
// @arch calls api:catalog/item-api -- Load the item summary
// @arch operation GetItem
// @arch request {"type":"ItemInput","format":"JSON","selectedFields":["id"]}
// @arch response {"type":"Item","schemaFields":["id","label","category"],"selectedFields":["id","label"],"usedFields":["label"]}
```

An operation attaches to the current `calls` tag. Add another `operation` rather than repeating the call. A message must be one strict JSON object with `type`. Omitted lists describe unknown coverage. `@arch categories ["Item identifiers"]` attaches once to the current `reads` or `writes` tag, not to `sharesState`. A new ordinary tag ends the detail context. `@arch external true` explicitly marks a Component boundary.

In its own comment, use `@arch entity <JSON>` for a native API, Resource or System. For multiline JSON use one block comment and terminate with `@arch end`. For example:

```ts
/* @arch entity {
  "apiVersion":"backstage.io/v1alpha1", "kind":"Resource",
  "metadata":{"name":"basket","description":"Session basket"},
  "spec":{"type":"state","owner":"checkout","architecture":{
    "storagePolicy":{"retention":{"mechanism":"TTL","scope":"Basket","durationDays":1}}
  }}
}
@arch end
*/
```

Use inline definitions in comment entities. For long contracts, policy files or non-JS/TS repositories, use native `entities` in YAML and the existing guarded `definitionFile` option for API definitions. Define each full ref once. Existing YAML-created entities are now anchored at their declaration rather than all at line 1; regenerate and review coordinate-only changes. CLI generation remains read-only until the explicit `extract` write.

### Snapshot Analysis

A snapshot is a JSON sidecar next to its inputs. Each `inputs` record has `file` (relative YAML path), `repository` (stable label), `revision` (full Git commit SHA), `workingTree` (whether there are local annotations), and `sha256` (digest of the exact YAML bytes). Set `version` to `0.1`. `scenarios` optionally contain `id`, `title`, `scope` (component ref), and ordered `steps`. Each step has a `title`, optional `condition`, and `edge` with the declared `source`, `type`, and `target`. A scenario is documentation, not an execution trace.

Optional `rules` contain `id`, `reason`, and `forbid` with the same edge fields. A matching declaration fails the rule; a missing endpoint is unknown when no matching declaration exists. A pass only describes the supplied snapshot. Structural checks independently report unresolved targets and missing providers as unknown, not as security findings.

Optional `edgeDetails` attach consumer-side evidence to an existing `edge` by `source`, `type`, and `target`. Each entry has `operation`, `input`, `output`, `missing`, and `sources` (GitHub `repository` as `owner/name`, pinned `revision`, relative `path`, one-based `line`, and `label`). `condition`, `fallback`, and a synthetic `example` excerpt are optional. The viewer and snapshot queries show the same details. They are not provider schemas, table schemas, or observed responses and do not change whether a target or provider is imported.

```sh
arch view --snapshot snapshot.json
arch query --snapshot snapshot.json --tool run_checks
arch query --snapshot snapshot.json --tool get_scenario --args '{"id":"basket-lookup"}'
arch mcp --snapshot snapshot.json
```

The MCP client supplies the snapshot path at process launch. It can call `get_snapshot`, `search_components`, `inspect_component`, `get_scenario`, `trace_path`, and `run_checks`. Query limits apply across CLI, browser and MCP. `trace_path` uses declared relations and resolved API bindings only; it does not follow containment or prove a path was executed. `arch view --snapshot snapshot.json --webmcp` opts in to registering these queries and `show_view` with a supported browser. `show_view` only changes the active canvas selection. Normal browser navigation does not require WebMCP.

### Runtime Evidence Contract

The [v0.1 JSON schema](./evidence.schema.json) describes a separate evidence document for one execution of one application version. See the [synthetic commerce fixture](./examples/commerce/arch.evidence.json) for a complete example.

- `provenance` records the source, run ID within that source, application version, environment, and scenario.
- `coveredCallers` lists the components whose outgoing calls were monitored during the scenario. An empty list means no coverage was recorded. Even with coverage, an absent observation only describes this run.
- Each observation has an ID unique within the document and the type `calls`. The source is a component ref and the target is an API ref. Both use full, lowercase Backstage refs. Omit an endpoint when the mapping is unavailable and retain the observation ID for traceability. The same call may occur several times with distinct IDs.

`validateEvidence(input)` validates parsed JSON and enforces unique observation IDs. `await analyzeDrift(catalogs, evidence)` compares observations with explicit `calls` declarations in parsed catalogs and returns a report tied to the evidence run. An undeclared call is a finding to investigate. The report marks a declared call as `not_observed` only for a covered caller when no unresolved observation could match it.

## Limitations and Safety

- Declarations describe intended relationships, not observed runtime behavior. `check` detects stale generated output; it cannot prove that annotations still match the application's behavior.
- Source-comment extraction supports TS, TSX, JS, JSX, MTS, CTS, MJS and CJS. Other languages use native entities in configuration. Unmarked code is not analyzed for architectural dependencies.
- Logical containment, runtime composition, API consumption and data access are distinct. The local viewer projects these declarations; it is not a shared editing or publication tool.
- Catalogs can reveal internal topology. Keep private catalogs, snapshots, source references, and screenshots outside this toolkit repository. Only synthetic examples belong in its source or distribution. Use the ignored `.local/` directory only for disposable local artifacts, and treat imported text as untrusted data in agent workflows.
- Missing repositories remain explicit unresolved references. Multiple providers are retained; conflicting entity ownership is rejected rather than silently overwritten.
- No repository synchronization, automatic PR comments, runtime tracing, static architecture inference, API-version compatibility checks or configurable business-architecture policy engine is included.
- YAML input/output is limited to 16 MiB. Source scans are limited to 10000 files and 2 MiB per file. Selected symlinks and paths outside the root are rejected, but this is not a complete sandbox for a concurrently hostile filesystem.

## Project Layout

| Path | Purpose |
|---|---|
| `src/` | Extractor, validation, merge/diff, YAML handling and CLI |
| `viewer/` | Local browser workspace; served by `arch view` |
| `catalog.schema.json` | Generated Backstage catalog profile |
| `config.schema.json` | Repository configuration schema |
| `examples/commerce/` | Three-repository declaration example |
| `examples/sidecar/` | Configuration-only example |
| `.agents/skills/architecture-catalog/` | Reusable agent workflow |
| `tests/` | Unit and repository/CLI integration tests |
| `scripts/verify-package.mjs` | Isolated production-tarball verification |

Source, tests, documentation, schemas and the dependency lockfile belong in version control. Dependency directories, builds, demo outputs, tarballs, caches and local environment files do not. Generated catalogs belong in consuming repositories when used as reviewed lockfile-like artifacts.
