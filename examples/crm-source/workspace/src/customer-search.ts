/**
 * @arch component customer-search module -- Search for matching customer identifiers
 * @arch owner group:demo/customers-ui
 * @arch noSystem
 * @arch partOf component:demo/customer-search-page
 * @arch uses component:demo/api-client
 * @arch calls api:demo/customer-api
 * @arch operation SearchCustomers
 * @arch request {"type":"CustomerSearch","selectedFields":["query"]}
 * @arch response {"type":"CustomerMatches","selectedFields":["customerId","displayName"],"usedFields":["customerId","displayName"]}
 */
import { customers } from './clients.ts';

export async function searchCustomers(query: string) {
	return (await customers.search(query)).map(({ customerId, displayName }) => ({ customerId, displayName }));
}
