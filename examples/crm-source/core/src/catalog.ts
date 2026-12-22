/**
 * @arch component customer-service service -- Owns customer profiles and loyalty information
 * @arch provides api:demo/customer-api
 * @arch reads resource:demo/customer-db
 * @arch categories ["Customer profile","Loyalty tier"]
 * @arch writes resource:demo/customer-db
 * @arch categories ["Customer profile","Contact preferences"]
 */

/**
 * @arch component discount-rules module -- Evaluate eligible promotions and loyalty discounts
 * @arch partOf component:demo/place-order
 * @arch reads resource:demo/order-db
 * @arch categories ["Promotion rules"]
 */

/**
 * @arch component purchase-query module -- Read purchase history without changing order records
 * @arch partOf component:demo/order-service
 * @arch reads resource:demo/order-db
 * @arch categories ["Order identifiers","Purchase totals"]
 */

/**
 * @arch component product-catalog service -- Serves product summaries and price lists
 * @arch provides api:demo/catalog-api
 * @arch reads resource:demo/catalog-cache
 * @arch categories ["Product summary","List price"]
 * @arch writes resource:demo/catalog-cache -- Cache summary after a miss
 * @arch categories ["Product summary","List price"]
 * @arch reads resource:demo/order-db
 * @arch categories ["Product catalog","Price list"]
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "API",
 *   "metadata": {
 *     "name": "customer-api",
 *     "namespace": "demo",
 *     "description": "Synthetic customer lookup contract"
 *   },
 *   "spec": {
 *     "type": "openapi",
 *     "lifecycle": "experimental",
 *     "owner": "group:demo/core",
 *     "system": "system:demo/cedar-crm",
 *     "definition": "openapi: 3.0.3\ninfo: {title: Customer API, version: '1.0'}\npaths:\n  /customers:\n    get:\n      operationId: SearchCustomers\n      responses: {'200': {description: Matching customers}}\n  /customers/{customerId}:\n    get:\n      operationId: GetCustomer\n      parameters: [{name: customerId, in: path, required: true, schema: {type: string}}]\n      responses: {'200': {description: Customer summary}}\n"
 *   }
 * }
 * @arch end
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "API",
 *   "metadata": {
 *     "name": "order-api",
 *     "namespace": "demo",
 *     "description": "Synthetic order and purchase history contract"
 *   },
 *   "spec": {
 *     "type": "openapi",
 *     "lifecycle": "experimental",
 *     "owner": "group:demo/core",
 *     "system": "system:demo/cedar-crm",
 *     "definition": "openapi: 3.0.3\ninfo: {title: Order API, version: '1.0'}\npaths:\n  /orders:\n    get:\n      operationId: ListPurchases\n      responses: {'200': {description: Purchase list}}\n    post:\n      operationId: CreateOrder\n      responses: {'201': {description: Order created}}\n  /orders/{orderId}:\n    get:\n      operationId: GetOrder\n      responses: {'200': {description: Order details}}\n"
 *   }
 * }
 * @arch end
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "API",
 *   "metadata": {
 *     "name": "catalog-api",
 *     "namespace": "demo",
 *     "description": "Synthetic product summary contract"
 *   },
 *   "spec": {
 *     "type": "openapi",
 *     "lifecycle": "experimental",
 *     "owner": "group:demo/core",
 *     "system": "system:demo/cedar-crm",
 *     "definition": "openapi: 3.0.3\ninfo: {title: Product API, version: '1.0'}\npaths:\n  /products:\n    get:\n      operationId: ListProducts\n      responses: {'200': {description: Current product summaries}}\n"
 *   }
 * }
 * @arch end
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "API",
 *   "metadata": {
 *     "name": "purchase-events",
 *     "namespace": "demo",
 *     "description": "Synthetic purchase event contract"
 *   },
 *   "spec": {
 *     "type": "asyncapi",
 *     "lifecycle": "experimental",
 *     "owner": "group:demo/core",
 *     "system": "system:demo/cedar-crm",
 *     "definition": "asyncapi: 3.0.0\ninfo: {title: Purchase Events, version: '1.0'}\nchannels:\n  purchaseCreated:\n    address: purchases.created\n    messages:\n      event:\n        payload:\n          type: object\n          properties:\n            orderId: {type: string}\n            total: {type: number}\n"
 *   }
 * }
 * @arch end
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "Resource",
 *   "metadata": {
 *     "name": "customer-db",
 *     "namespace": "demo",
 *     "description": "Internal relational store for customer profiles"
 *   },
 *   "spec": {
 *     "type": "postgresql",
 *     "owner": "group:demo/core",
 *     "system": "system:demo/cedar-crm",
 *     "architecture": {
 *       "storagePolicy": {
 *         "access": [
 *           {
 *             "principal": "component:demo/customer-service",
 *             "action": "read",
 *             "effect": "allow"
 *           },
 *           {
 *             "principal": "component:demo/customer-service",
 *             "action": "write",
 *             "effect": "allow"
 *           },
 *           {
 *             "principal": "group:demo/temporary-agents",
 *             "action": "write",
 *             "effect": "deny",
 *             "condition": "Temporary support role"
 *           }
 *         ]
 *       }
 *     }
 *   }
 * }
 * @arch end
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "Resource",
 *   "metadata": {
 *     "name": "order-db",
 *     "namespace": "demo",
 *     "description": "Internal relational store for orders",
 *     "price lists and promotions": null
 *   },
 *   "spec": {
 *     "type": "postgresql",
 *     "owner": "group:demo/core",
 *     "system": "system:demo/cedar-crm"
 *   }
 * }
 * @arch end
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "Resource",
 *   "metadata": {
 *     "name": "catalog-cache",
 *     "namespace": "demo",
 *     "description": "Short-lived product and price summaries"
 *   },
 *   "spec": {
 *     "type": "redis",
 *     "owner": "group:demo/core",
 *     "system": "system:demo/cedar-crm",
 *     "architecture": {
 *       "storagePolicy": {
 *         "retention": {
 *           "mechanism": "TTL",
 *           "scope": "Product and list-price summaries",
 *           "durationDays": 1
 *         }
 *       }
 *     }
 *   }
 * }
 * @arch end
 */

/**
 * @arch component pricing-service service -- Estimate eligible discounts before submission
 * @arch provides api:demo/pricing-api
 * @arch nativeDependsOn component:demo/discount-rules
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "API",
 *   "metadata": {
 *     "name": "pricing-api",
 *     "namespace": "demo",
 *     "description": "Synthetic discount estimation contract"
 *   },
 *   "spec": {
 *     "type": "openapi",
 *     "lifecycle": "experimental",
 *     "owner": "group:demo/core",
 *     "system": "system:demo/cedar-crm",
 *     "definition": "openapi: 3.0.3\ninfo: {title: Pricing API, version: '1.0'}\npaths:\n  /discount-estimates:\n    post:\n      operationId: EstimateDiscount\n      responses: {'200': {description: Estimated discount}}\n"
 *   }
 * }
 * @arch end
 */
export {};
