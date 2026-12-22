/**
 * @arch component customer-summary module -- Show the selected customer name and tier
 * @arch owner group:demo/customers-ui
 * @arch noSystem
 * @arch partOf component:demo/customer-profile-page
 * @arch reads resource:demo/selected-customer
 * @arch categories ["customerId"]
 * @arch calls api:demo/customer-api
 * @arch operation GetCustomer
 * @arch request {"type":"CustomerLookup","format":"JSON","selectedFields":["customerId"]}
 * @arch response {"type":"CustomerSummary","format":"JSON","schemaFields":["customerId","displayName","tier","currency","status"],"selectedFields":["customerId","displayName","tier"],"usedFields":["displayName","tier"]}
 */
import { customers, selection } from './clients.ts';

export async function customerSummary() {
	const { displayName, tier } = await customers.get(selection.read(), ['customerId', 'displayName', 'tier']);
	return { displayName, tier };
}
