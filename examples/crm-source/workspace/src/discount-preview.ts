/**
 * @arch component discount-preview module -- Estimate the discount for the selected customer and basket
 * @arch owner group:demo/orders-ui
 * @arch noSystem
 * @arch partOf component:demo/create-order-page
 * @arch reads resource:demo/selected-customer
 * @arch categories ["customerId"]
 * @arch reads resource:demo/basket-store
 * @arch categories ["Product identifiers","Quantities"]
 * @arch uses component:demo/feature-flags
 * @arch calls api:demo/customer-api
 * @arch operation GetCustomer
 * @arch request {"type":"CustomerLookup","selectedFields":["customerId"]}
 * @arch response {"type":"CustomerSummary","selectedFields":["tier"],"usedFields":["tier"]}
 * @arch calls api:demo/pricing-api
 * @arch operation EstimateDiscount
 * @arch request {"type":"DiscountDraft","selectedFields":["tier","items"]}
 * @arch response {"type":"DiscountEstimate","usedFields":["discountAmount"]}
 */
import { basket, customers, pricing, selection } from './clients.ts';

export async function discountPreview() {
	const { tier } = await customers.get(selection.read(), ['tier']);
	const estimate = await pricing.estimate(tier, basket.read());
	return estimate.discountAmount;
}
