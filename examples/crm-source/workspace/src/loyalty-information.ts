/**
 * @arch component loyalty-information module -- Explain the customer's loyalty tier
 * @arch owner group:demo/customers-ui
 * @arch noSystem
 * @arch partOf component:demo/customer-profile-page
 * @arch uses component:demo/design-system
 * @arch calls api:demo/customer-api
 * @arch operation GetCustomer
 * @arch response {"type":"CustomerSummary","selectedFields":["tier"],"usedFields":["tier"]}
 */
import { customers } from './clients.ts';

export async function loyaltyInformation(customerId: string) {
	return (await customers.get(customerId, ['tier'])).tier;
}
