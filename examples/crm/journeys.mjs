const step = (title, caller, type, target, operation, condition) => ({ title, edge: { source: `component:demo/${caller}`, type, target },
  ...(operation ? { operation } : {}), ...(condition ? { condition } : {}) });
const call = (title, caller, api, operation, condition) => step(title, caller, 'calls', `api:demo/${api}`, operation, condition);
const state = (title, caller, type, resource) => step(title, caller, type, `resource:demo/${resource}`);
const provide = (title, service, api) => step(title, service, 'provides', `api:demo/${api}`);

export const scenarios = [
  { id: 'customer-profile', title: 'Open customer profile', scope: 'component:demo/customer-profile-page', steps: [
    call('Search for matches', 'customer-search', 'customer-api', 'SearchCustomers'),
    step('Select a customer from the results', 'customer-results', 'depends-on', 'component:demo/customer-search'),
    state('Retain the selected customer identifier', 'customer-results', 'writes', 'selected-customer'),
    state('Open the selected customer context', 'customer-summary', 'reads', 'selected-customer'),
    call('Get the selected customer summary', 'customer-summary', 'customer-api', 'GetCustomer'),
    provide('Customer Service provides the contract', 'customer-service', 'customer-api'),
    state('Read customer information', 'customer-service', 'reads', 'customer-db'),
    call('List recent purchases', 'recent-purchases', 'order-api', 'ListPurchases', 'When the recent purchases block is opened'),
  ] },
  { id: 'create-order', title: 'Create order', scope: 'component:demo/create-order-page', steps: [
    call('List available products', 'product-selector', 'catalog-api', 'ListProducts'),
    state('Record selected products', 'product-selector', 'writes', 'basket-store'),
    state('Review the basket', 'shopping-basket', 'reads', 'basket-store'),
    state('Read the customer selected in the customer desk', 'discount-preview', 'reads', 'selected-customer'),
    call('Read loyalty tier', 'discount-preview', 'customer-api', 'GetCustomer'),
    call('Estimate the discount', 'discount-preview', 'pricing-api', 'EstimateDiscount'),
    state('Read the order items', 'order-confirmation', 'reads', 'basket-store'),
    call('Submit the order', 'order-confirmation', 'order-api', 'CreateOrder'),
    provide('Order Service provides the order contract', 'order-service', 'order-api'),
    step('Order Service uses its order handler', 'order-service', 'depends-on', 'component:demo/place-order'),
    call('Validate customer eligibility', 'place-order', 'customer-api'),
    call('Validate product pricing', 'place-order', 'catalog-api'),
    state('Save the order', 'place-order', 'writes', 'order-db'),
    step('Publish the purchase event', 'place-order', 'publishes', 'api:demo/purchase-events'),
    step('Analytics is a separate subscriber', 'purchase-analytics', 'subscribes', 'api:demo/purchase-events'),
    step('Notifier subscribes to the same contract', 'order-notifier', 'subscribes', 'api:demo/purchase-events'),
    call('Request SMS delivery', 'order-notifier', 'sms-api', undefined, 'Only when notifications are enabled'),
  ] },
  { id: 'external-account', title: 'Sync external account', scope: 'component:demo/account-sync', steps: [
    call('Retrieve a customer summary for export', 'account-sync', 'customer-api'),
    call('Send selected fields across the external boundary', 'account-sync', 'external-crm-api', 'UpsertAccount'),
    provide('External CRM provides the account contract', 'external-crm', 'external-crm-api'),
    step('Store the account outside Cedar', 'external-crm', 'writes', 'resource:demo/external-account-store', undefined, 'External access and retention are not supplied'),
  ] },
];