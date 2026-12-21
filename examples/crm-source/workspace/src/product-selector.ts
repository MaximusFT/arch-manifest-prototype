/**
 * @arch component product-selector module -- List products and add a selection to the basket
 * @arch owner group:demo/orders-ui
 * @arch noSystem
 * @arch partOf component:demo/create-order-page
 * @arch uses component:demo/design-system
 * @arch writes resource:demo/basket-store
 * @arch categories ["Product identifiers","Quantities"]
 * @arch calls api:demo/catalog-api
 * @arch operation ListProducts
 * @arch response {"type":"ProductList","usedFields":["productId","name","price"]}
 */
import { basket, catalog } from './clients.ts';

export async function selectProduct(quantity: number) {
	const [product] = await catalog.list();
	if (!product) return undefined;
	basket.write([{ productId: product.productId, quantity }]);
	return { name: product.name, price: product.price };
}
