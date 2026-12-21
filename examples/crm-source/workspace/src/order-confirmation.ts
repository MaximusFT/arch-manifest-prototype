/**
 * @arch component order-confirmation module -- Submit the order and display its identifier and status
 * @arch owner group:demo/orders-ui
 * @arch noSystem
 * @arch partOf component:demo/create-order-page
 * @arch reads resource:demo/selected-customer
 * @arch categories ["customerId"]
 * @arch reads resource:demo/basket-store
 * @arch categories ["Product identifiers","Quantities"]
 * @arch uses component:demo/api-client
 * @arch calls api:demo/order-api
 * @arch operation CreateOrder
 * @arch request {"type":"OrderDraft","format":"JSON","selectedFields":["customerId","items"]}
 * @arch response {"type":"OrderReceipt","format":"JSON","usedFields":["orderId","status"]}
 */
import { basket, orders, selection } from './clients.ts';

export async function orderConfirmation() {
	const { orderId, status } = await orders.create({ customerId: selection.read(), items: basket.read() });
	return { orderId, status };
}
