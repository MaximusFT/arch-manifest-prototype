/**
 * @arch component order-service service -- Owns orders and records purchases
 * @arch provides api:demo/order-api
 * @arch nativeDependsOn component:demo/place-order
 */
import { placeOrder, type OrderDraft, type Purchase } from './place-order.ts';

const records: Purchase[] = [];
const events: Purchase[] = [];

export function createOrder(draft: OrderDraft) {
	return placeOrder(draft, { customer: { validate: async id => Boolean(id) }, catalog: { price: async items => items.length * 50 },
		discount: { apply: total => total }, store: { write: order => { records.push(order); } }, events: { publish: event => { events.push(event); } } });
}
