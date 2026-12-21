# Explorer Pilot Protocol

## Authorization and isolation

The real pilot is **BLOCKED**. Before starting, obtain an explicitly approved frontend and at least two connected backend repositories or approved catalog exports; pinned revisions; a known business path and knowledgeable owner; allowed local paths and visibility; and permission for any annotation edits. Obtain two approved versions and separate consent before involving participants. No secrets are needed. Do not scan adjacent repositories. Keep inputs, logs, screenshots, names and results outside the public checkout. In read-only mode, use approved exports and mark extraction or code checks that could not be repeated.

## Procedure

1. Record the allowed scope, defaults, supported source languages, owners and output paths. Use `arch extract --root <approved-copy>` and `arch check --root <approved-copy>` only in that isolated copy. For unsupported languages use a configuration sidecar; never overwrite a hand-written catalog. Merge generated catalogs on the approved machine and open the result on loopback.
2. Pick an agreed workflow. Follow page → business block → operation → provider → storage/integration and back to the source. Audit at least ten edges, or all if fewer. Review the declared relationship, exact source, endpoints and owner. Track confirmed, absent, incorrect and uncheckable separately. Fresh output is not a completeness result.
3. Repeat with a field change and another dependency change using two approved revisions. Use Impact for documented dependents and Changes to separate content from source moves. List unknowns and manual decisions. Measure initial modeling and one dependency update as active human time, not tool wall-clock time.
4. Record issues and redacted findings only after checking permission. Do not publish internal catalogs or links with private refs. Run participant prompts from a clean starting view with no navigation hints; require the source in the answer and record first answer time, correctness, errors and assistance independently for each person.

## Blank record

| Item | Result |
| --- | --- |
| Approved sources, revisions, owner and workflow | |
| Access mode and permitted outputs | |
| Extract, check, merge results and gaps | |
| Edge sample: confirmed / absent / incorrect / uncheckable | |
| Field-change question, findings and gaps | |
| Dependency-change question, findings and gaps | |
| Active initial-model / one-update time | |
| Manual decisions, ownership gaps and maintenance concerns | |
| Defect, reproduction, severity and proposed action | |

| Participant alias | Task ID | Correct with source? | Seconds | Errors | Prompt needed? |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

## Synthetic rehearsal, not participant evidence

1. Run `npm run demo` to extract, check and merge the three Commerce repositories, testing configuration and TypeScript declarations. Run `npm run demo:crm -- --output .demo/explorer-review` for hand-authored Cedar YAML.
2. Run `node scripts/rehearse-explorer-pilot.mjs .demo/explorer-review`. This checks 12 Cedar relationships and source anchors, then reproduces a field-use declaration change and a new library dependency. The script reports tool time for reproducibility, not annotation effort.
3. Repeat the [browser route](../../scripts/check-explorer-browser.mjs) for user tasks. No person was tested; the following are verification answers, not usability results.

| Task | Synthetic answer and evidence |
| --- | --- |
| E3-1, ownership | `component:demo/customer-service`, `group:demo/core`; [core catalog](../../examples/crm/core.yaml). |
| E3-2, client order APIs | Product Selector: `catalog-api / ListProducts`; Discount Preview: `customer-api / GetCustomer`, `pricing-api / EstimateDiscount`; Order Confirmation: `order-api / CreateOrder`; Shopping Basket reads state. [Workspace](../../examples/crm/workspace.yaml) |
| E3-3, service usage | `account-sync`, `customer-results`, `customer-search`, `customer-summary`, `discount-preview`, `loyalty-information`, `place-order`, `purchase-history` via `api:demo/customer-api`. Usage has links to the real consumers. |
| E3-4, writer | `component:demo/place-order` → `writes` → `resource:demo/order-db`; [core catalog](../../examples/crm/core.yaml). |
| E3-5, SMS | `CreateOrder` → order service → `place-order` → `order-db` and `purchase-events` → `order-notifier` → `sms-api`, only when notifications are enabled. The analytics subscriber is separate. [Journey declarations](../../examples/crm/journeys.mjs) |
| E3-6, tier | `customer-summary`, `loyalty-information`, `discount-preview` declare use. `customer-results` selects it without declaring use; operation details are absent for `purchase-history`, `place-order`, `account-sync`. [Cedar walkthrough](../../examples/crm/README.md) |
| E3-7, change | New Shopping Basket library use, removed Order Details, changed Discount Preview owner and fields, Loyalty Information source move. Read Before/After in `after.yaml` built with the demo. |