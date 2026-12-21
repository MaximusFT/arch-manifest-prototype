/**
 * @arch component customer-results module -- Display search results and retain the selected customer
 * @arch owner group:demo/customers-ui
 * @arch noSystem
 * @arch partOf component:demo/customer-search-page
 * @arch nativeDependsOn component:demo/customer-search
 * @arch writes resource:demo/selected-customer
 * @arch categories ["customerId"]
 * @arch calls api:demo/customer-api
 * @arch operation GetCustomer
 * @arch response {"type":"CustomerSummary","selectedFields":["displayName","tier"],"usedFields":["displayName"]}
 */
import { customers, selection } from './clients.ts';
import { searchCustomers } from './customer-search.ts';

export async function selectFirstCustomer(query: string) {
	const [first] = await searchCustomers(query);
	if (!first) return undefined;
	selection.write(first.customerId);
	const customer = await customers.get(first.customerId, ['displayName', 'tier']);
	return customer.displayName;
}
