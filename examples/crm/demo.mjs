export const demo = {
  name: 'Cedar CRM', repository: 'https://github.com/MaximusFT/arch-manifest-prototype',
  description: 'Trace an order from screen to service across three repositories. See who uses a field before changing it, then check the code annotations behind the map.',
  map: [
    ['api-client', 'design-system', 'feature-flags'],
    ['agent-console', 'order-service', 'integration-worker'],
    ['pricing-service', 'product-catalog', 'customer-service', 'external-crm', 'sms-relay'],
  ].map(column => column.map(name => 'component:demo/' + name)),
  tierStory: { title: 'What happens if we remove Customer.tier?', text: 'CustomerSummary.tier is selected by some callers and read by others. These are review candidates, not a prediction of a production failure.', route: { impact: 'api:demo/customer-api', operation: 'GetCustomer', response: 'tier' } },
  sourceStories: [
    { id: 'discount-preview', title: 'Discount Preview', file: 'src/discount-preview.ts', symbol: 'discountPreview', ref: 'component:demo/discount-preview', target: 'api:demo/customer-api', operation: 'GetCustomer', direction: 'response', field: 'tier', used: ['tier'], proof: 'pricing.estimate(tier, basket.read())', note: 'The function passes the returned tier to EstimateDiscount. This is source evidence, not an edge between API contracts.' },
    { id: 'customer-results', title: 'Customer Results', file: 'src/customer-results.ts', symbol: 'selectFirstCustomer', ref: 'component:demo/customer-results', target: 'api:demo/customer-api', operation: 'GetCustomer', direction: 'response', field: 'tier', used: ['displayName'], proof: 'return customer.displayName;', note: 'The query selects tier, but the declared read is displayName. Selection alone does not establish use.' },
  ],
  questions: [
    { title: 'How does order creation work?', answer: 'Follow the basket from product selection to storage, then trace the order and its event subscribers.', route: { journey: 'create-order', step: 0 } },
    { title: 'Who uses the customer\'s loyalty tier?', answer: 'Separate selected fields from declared reads before reviewing a contract change.', route: { impact: 'api:demo/customer-api', operation: 'GetCustomer', response: 'tier' } },
    { title: 'What depends on the Order Service?', answer: 'Look upstream through Order API and distinguish direct from indirect dependencies.', route: { impact: 'component:demo/order-service', levels: 2 } },
    { title: 'Where does customer data leave the system?', answer: 'Account sync sends selected customer fields to the external CRM; storage policy is not established here.', route: { journey: 'external-account', step: 1 } },
  ],
  presentation: { journey: 'create-order', groups: [
    { title: 'Select products', text: 'Product Selector writes to Basket Store. Shopping Basket reads the same resource, not the selector.', steps: [1, 2, 3] },
    { title: 'Calculate discount', text: 'Discount Preview reads Selected Customer, calls GetCustomer and asks Pricing API for a discount estimate.', steps: [4, 5, 6] },
    { title: 'Submit order', text: 'Order Confirmation sends the basket through Order API to the order handler.', steps: [7, 8, 9, 10] },
    { title: 'Process purchase', text: 'Place Order checks the customer and catalog, saves the order and publishes a purchase event.', steps: [11, 12, 13, 14] },
    { title: 'Notify and analyze', text: 'Analytics and notifications subscribe independently. SMS is conditional.', steps: [15, 16, 17] },
  ] },
  previews: [
    { page: 'component:demo/create-order-page', root: 'component:demo/order-desk', title: 'Create order', record: 'Alex Rowan · C-1042 · Draft order', blocks: [
      { ref: 'component:demo/product-selector', title: 'Product selection', search: 'Search products…', rows: [['Desk lamp', '$48.00'], ['Notebook', '$12.00']] },
      { ref: 'component:demo/shopping-basket', title: 'Shopping basket', rows: [['1 × Desk lamp', '$48.00'], ['1 × Notebook', '$12.00'], ['Subtotal', '$60.00']] },
      { ref: 'component:demo/discount-preview', title: 'Discount preview', rows: [['Gold loyalty · 10%', '−$6.00']] },
      { ref: 'component:demo/order-confirmation', title: 'Order confirmation', action: 'Place order', rows: [['Order total', '$54.00']] },
    ] },
    { page: 'component:demo/customer-profile-page', root: 'component:demo/customer-desk', title: 'Customer profile', record: 'Customer · C-1042', blocks: [
      { ref: 'component:demo/customer-summary', title: 'Customer summary', rows: [['Name', 'Alex Rowan']] },
      { ref: 'component:demo/loyalty-information', title: 'Loyalty information', rows: [['Tier', 'Gold']] },
      { ref: 'component:demo/recent-purchases', title: 'Recent purchases', rows: [['Desk lamp', '$48.00']] },
    ] },
  ],
};