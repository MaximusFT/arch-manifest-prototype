/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "System",
 *   "metadata": {
 *     "name": "cedar-crm",
 *     "namespace": "demo",
 *     "description": "Synthetic customer and order management platform"
 *   },
 *   "spec": {
 *     "owner": "group:demo/workspace"
 *   }
 * }
 * @arch end
 */

/**
 * @arch component agent-console website -- CRM workspace for customers and purchases
 * @arch hosts component:demo/customer-desk -- Load the customer workspace in the shell
 * @arch hosts component:demo/order-desk -- Load the order workspace in the shell
 * @arch uses resource:demo/browser-diagnostics
 */

/**
 * @arch component customer-desk microfrontend -- Search for customers and open a customer profile
 * @arch owner group:demo/customers-ui
 * @arch partOf component:demo/agent-console
 * @arch sharesState resource:demo/session-store
 */

/**
 * @arch component order-desk microfrontend -- Search past purchases and place orders
 * @arch owner group:demo/orders-ui
 * @arch partOf component:demo/agent-console
 * @arch sharesState resource:demo/session-store
 */

/**
 * @arch component purchase-history module -- Display purchase history for a selected customer
 * @arch owner group:demo/orders-ui
 * @arch partOf component:demo/order-history-page
 * @arch reads resource:demo/selected-customer
 * @arch categories ["customerId"]
 * @arch calls api:demo/customer-api -- Resolve the customer for the purchase view
 * @arch calls api:demo/order-api
 * @arch operation ListPurchases
 * @arch request {"type":"PurchaseFilter","format":"JSON","selectedFields":["customerId"]}
 * @arch response {"type":"PurchaseList","format":"JSON","selectedFields":["orderId","total","status"],"usedFields":["orderId","total"]}
 */

/**
 * @arch component customer-search-page page -- Find and select a customer
 * @arch owner group:demo/customers-ui
 * @arch noSystem
 * @arch partOf component:demo/customer-desk
 */

/**
 * @arch component customer-profile-page page -- Review a selected customer and recent purchases
 * @arch owner group:demo/customers-ui
 * @arch noSystem
 * @arch partOf component:demo/customer-desk
 */

/**
 * @arch component order-history-page page -- Review purchase history and order details
 * @arch owner group:demo/orders-ui
 * @arch noSystem
 * @arch partOf component:demo/order-desk
 */

/**
 * @arch component create-order-page page -- Select products and place an order
 * @arch owner group:demo/orders-ui
 * @arch noSystem
 * @arch partOf component:demo/order-desk
 */

/**
 * @arch component navigation module -- Select available workspace destinations
 * @arch noSystem
 * @arch partOf component:demo/agent-console
 * @arch reads resource:demo/session-store
 * @arch categories ["Session status","Workspace permissions"]
 * @arch uses component:demo/design-system
 * @arch uses component:demo/feature-flags
 */

/**
 * @arch component authentication module -- Maintain the declared workspace session state
 * @arch noSystem
 * @arch partOf component:demo/agent-console
 * @arch writes resource:demo/session-store
 * @arch categories ["Session status","Workspace permissions"]
 */

/**
 * @arch component recent-purchases module -- Show a compact purchase list when opened
 * @arch owner group:demo/customers-ui
 * @arch noSystem
 * @arch partOf component:demo/customer-profile-page
 * @arch calls api:demo/order-api
 * @arch operation ListPurchases
 * @arch request {"type":"PurchaseFilter","selectedFields":["customerId"]}
 * @arch response {"type":"PurchaseList","selectedFields":["orderId","total","status"],"usedFields":["orderId","status"]}
 */

/**
 * @arch component order-details module -- Show the lines and status of one purchase
 * @arch owner group:demo/orders-ui
 * @arch noSystem
 * @arch partOf component:demo/order-history-page
 * @arch calls api:demo/order-api
 * @arch operation GetOrder
 * @arch request {"type":"OrderLookup","usedFields":["orderId"]}
 * @arch response {"type":"OrderDetails","usedFields":["items","status"]}
 */

/**
 * @arch component design-system library -- Shared presentation primitives
 * @arch noSystem
 */

/**
 * @arch component api-client library -- Common request serialization and error handling
 * @arch noSystem
 */

/**
 * @arch component feature-flags library -- Shared client feature toggle interface
 * @arch noSystem
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "Resource",
 *   "metadata": {
 *     "name": "selected-customer",
 *     "namespace": "demo",
 *     "description": "Shared selected customer identifier"
 *   },
 *   "spec": {
 *     "type": "state",
 *     "owner": "group:demo/customers-ui"
 *   }
 * }
 * @arch end
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "Resource",
 *   "metadata": {
 *     "name": "basket-store",
 *     "namespace": "demo",
 *     "description": "Client-side selection of products and quantities"
 *   },
 *   "spec": {
 *     "type": "state",
 *     "owner": "group:demo/orders-ui"
 *   }
 * }
 * @arch end
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "Resource",
 *   "metadata": {
 *     "name": "session-store",
 *     "namespace": "demo",
 *     "description": "Shared workspace session context without session values"
 *   },
 *   "spec": {
 *     "type": "state",
 *     "owner": "group:demo/workspace"
 *   }
 * }
 * @arch end
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "Resource",
 *   "metadata": {
 *     "name": "browser-diagnostics",
 *     "namespace": "demo",
 *     "description": "Fictional external diagnostics dependency of the shell"
 *   },
 *   "spec": {
 *     "type": "external-service",
 *     "owner": "group:demo/external",
 *     "architecture": {
 *       "external": true
 *     }
 *   }
 * }
 * @arch end
 */
export {};
