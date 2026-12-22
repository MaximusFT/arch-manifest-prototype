/**
 * @arch component integration-worker service -- Synchronizes CRM data and handles purchase events
 */

/**
 * @arch component external-crm external-service -- Fictional Salesforce-style external account system
 * @arch owner group:demo/external
 * @arch external true
 * @arch provides api:demo/external-crm-api
 * @arch writes resource:demo/external-account-store
 * @arch categories ["Account identifier","Loyalty tier"]
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "API",
 *   "metadata": {
 *     "name": "external-crm-api",
 *     "namespace": "demo",
 *     "description": "Synthetic external account sync contract"
 *   },
 *   "spec": {
 *     "type": "openapi",
 *     "lifecycle": "experimental",
 *     "owner": "group:demo/external",
 *     "system": "system:demo/cedar-crm",
 *     "definition": "openapi: 3.0.3\ninfo: {title: External Accounts, version: '1.0'}\npaths:\n  /accounts:\n    put:\n      operationId: UpsertAccount\n      responses: {'200': {description: Account accepted}}\n",
 *     "architecture": {
 *       "external": true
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
 *     "name": "external-account-store",
 *     "namespace": "demo",
 *     "description": "External account storage; retention and access not supplied"
 *   },
 *   "spec": {
 *     "type": "external-store",
 *     "owner": "group:demo/external",
 *     "system": "system:demo/cedar-crm",
 *     "architecture": {
 *       "external": true
 *     }
 *   }
 * }
 * @arch end
 */

/**
 * @arch component sms-relay external-service -- Fictional external SMS delivery service
 * @arch owner group:demo/external
 * @arch external true
 * @arch provides api:demo/sms-api
 */

/**
 * @arch entity {
 *   "apiVersion": "backstage.io/v1alpha1",
 *   "kind": "API",
 *   "metadata": {
 *     "name": "sms-api",
 *     "namespace": "demo",
 *     "description": "Synthetic SMS delivery contract"
 *   },
 *   "spec": {
 *     "type": "openapi",
 *     "lifecycle": "experimental",
 *     "owner": "group:demo/external",
 *     "system": "system:demo/cedar-crm",
 *     "definition": "openapi: 3.0.3\ninfo: {title: Text Relay, version: '1.0'}\npaths:\n  /messages:\n    post:\n      responses: {'202': {description: Accepted for delivery}}\n",
 *     "architecture": {
 *       "external": true
 *     }
 *   }
 * }
 * @arch end
 */
export {};
