/**
 * @arch component account-sync module -- Copies selected customer summaries to an external CRM
 * @arch partOf component:demo/integration-worker
 * @arch calls api:demo/customer-api -- Retrieve a customer summary for export
 * @arch calls api:demo/external-crm-api
 * @arch operation UpsertAccount
 * @arch request {"type":"AccountSummary","format":"JSON","selectedFields":["customerId","tier"]}
 * @arch response {"type":"AccountSyncResult","format":"JSON","usedFields":["externalAccountId"]}
 */
export async function syncAccount(customerId: string, ports: {
	customers: { lookup(id: string): Promise<{ customerId: string; tier: string }> };
	external: { upsert(input: { customerId: string; tier: string }): Promise<{ externalAccountId: string }> };
}) {
	const { customerId: id, tier } = await ports.customers.lookup(customerId);
	const result = await ports.external.upsert({ customerId: id, tier });
	return result.externalAccountId;
}
