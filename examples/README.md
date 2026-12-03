# Architecture annotation examples

Each snippet shows the declarations you would place at the entry points of the named modules. The [commerce demo](#run-the-commerce-demo) is a complete example you can run.

## Page, module, and local state in one repository

A checkout page contains a basket module. The page imports the module, and the module reads and writes a local state store. The repository uses the `storefront` namespace and declares `resource:storefront/basket-store` in its `arch.config.yaml`.

```ts
// src/checkout/index.ts
// @arch component checkout-page page -- Checkout page
// @arch dependsOn basket-domain
```

```ts
// src/basket/index.ts
// @arch component basket-domain module -- Basket business rules
// @arch partOf checkout-page
// @arch reads basket-store
// @arch writes basket-store
```

`partOf` gives the module a place in the logical hierarchy. `dependsOn` records the import relationship. The state access belongs to the module that performs it.

## A callback passed through props

A form invokes the handler supplied by its parent. The live checkout screen passes `submitOrderOverGraphQL`. A preview screen passes a local handler with the same signature.

```ts
type CheckoutFormProps = {
  onSubmit: (draft: OrderDraft) => Promise<OrderId>;
};

// Live:    <CheckoutForm onSubmit={submitOrderOverGraphQL} />
// Preview: <CheckoutForm onSubmit={submitOrderLocally} />
```

The prop type describes the input and result. The screen's wiring selects the implementation. Put the API relation on the module that sends the request.

```ts
// src/orders/submit-over-graphql.ts
// @arch component orders-client api-client -- Submits orders over GraphQL
// @arch calls api:orders/orders-api
```

Here the orders backend declares `orders-api` with `spec.type: graphql`. If it persists orders, put `@arch writes resource:orders/orders-db` on the backend module that performs the write. The form has only the callback contract in either screen.

## An API and shared database across repositories

In the bundled commerce example, `storefront` calls Cart's REST API. The `cart` repository declares the API contract and the shared database as catalog entities. Cart writes to the database, and a third repository, `pricing`, reads from it.

| Repository | Module | Declaration |
| --- | --- | --- |
| Storefront | `basket-domain` | `@arch calls api:cart/cart-api` |
| Cart | `cart-service` | `@arch provides api:cart/cart-api` and `@arch writes resource:commerce/commerce-db` |
| Pricing | `pricing-service` | `@arch reads resource:commerce/commerce-db` |

Merge uses the full refs to join each declaration to its API or resource. If the Cart catalog is missing, `api:cart/cart-api` stays unresolved. [Storefront annotations](./commerce/storefront/src/index.ts) · [Cart annotations](./commerce/cart/src/index.ts) · [Cart config](./commerce/cart/arch.config.yaml) · [Pricing annotations](./commerce/pricing/src/index.ts)

If Cart changes the response of `GET /cart`, run `arch diff before.yaml after.yaml` on the merged catalogs. The API definition change appears under `entities.changed`. In the merged catalog, `basket-domain` declares a `calls` edge to that API. Its `spec.owner` identifies the Checkout team for review.

## An event across repositories

The orders service publishes an order-created event. A fulfillment worker subscribes to it. The orders repository defines `api:orders/order-created` once as an API entity with `spec.type: asyncapi` and its AsyncAPI definition.

```ts
// Orders repository
// @arch component orders-service service -- Creates orders
// @arch publishes api:orders/order-created
```

```ts
// Fulfillment repository
// @arch component fulfillment-worker service -- Starts order fulfillment
// @arch subscribes api:orders/order-created
```

Both components reference the same event contract. The subscriber can live in another repository and have its own owner.

## Run the commerce demo

From the toolkit root after `npm ci`, run `npm run demo`. Open `combined.yaml` and `arch.drift.json` in the printed directory. The bundled evidence shows three outcomes:

| Observation | Result |
| --- | --- |
| Basket calls the declared Cart API | `confirmed` |
| The comparison page calls Cart without a corresponding declaration | `undeclared` |
| The comparison page makes a call whose target is unknown | `unresolved` |
