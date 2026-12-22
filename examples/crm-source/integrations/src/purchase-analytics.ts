/**
 * @arch component purchase-analytics module -- Send purchase counts and totals to an external reporting service
 * @arch partOf component:demo/integration-worker
 * @arch subscribes api:demo/purchase-events
 * @arch calls api:demo/reporting-api -- Send aggregates; reporting provider is intentionally outside this catalog
 */
export function recordPurchase(event: { orderId: string; total: number }, report: (total: number) => void) {
	report(event.total);
}
