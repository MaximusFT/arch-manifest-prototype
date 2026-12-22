/**
 * @arch component place-order module -- Validate an order and publish its purchase event
 * @arch partOf component:demo/order-service
 * @arch nativeDependsOn component:demo/discount-rules
 * @arch calls api:demo/customer-api -- Validate eligibility before placing the order
 * @arch calls api:demo/catalog-api -- Price the selected products
 * @arch writes resource:demo/order-db
 * @arch categories ["Order identifiers","Purchase totals","Line items"]
 * @arch publishes api:demo/purchase-events -- Publish after the order is saved
 */
export type OrderDraft = { customerId: string; items: readonly string[] };
export type Purchase = OrderDraft & { orderId: string; total: number };

type Ports = {
	customer: { validate(customerId: string): Promise<boolean> };
	catalog: { price(items: readonly string[]): Promise<number> };
	discount: { apply(total: number): number };
	store: { write(purchase: Purchase): void };
	events: { publish(purchase: Purchase): void };
};

export async function placeOrder(draft: OrderDraft, ports: Ports) {
	if (!await ports.customer.validate(draft.customerId)) return { orderId: null, status: 'rejected' };
	const purchase = { ...draft, orderId: 'sample-order', total: ports.discount.apply(await ports.catalog.price(draft.items)) };
	ports.store.write(purchase);
	ports.events.publish(purchase);
	return { orderId: purchase.orderId, status: 'created' };
}
