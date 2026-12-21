/**
 * @arch component shopping-basket module -- Summarize selected products and quantities
 * @arch owner group:demo/orders-ui
 * @arch noSystem
 * @arch partOf component:demo/create-order-page
 * @arch reads resource:demo/basket-store
 * @arch categories ["Product identifiers","Quantities"]
 */
import { basket } from './clients.ts';

export function shoppingBasket() {
	return basket.read().map(({ productId, quantity }) => ({ productId, quantity }));
}
