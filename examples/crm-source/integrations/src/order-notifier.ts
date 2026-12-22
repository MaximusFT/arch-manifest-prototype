/**
 * @arch component order-notifier module -- Send order confirmations after a purchase event
 * @arch partOf component:demo/integration-worker
 * @arch subscribes api:demo/purchase-events
 * @arch calls api:demo/sms-api -- Send an order confirmation when notifications are enabled
 */
export async function notifyOrder(orderId: string, notificationsEnabled: boolean, sms: { send(message: string): Promise<void> }) {
	if (notificationsEnabled) await sms.send(`Order ${orderId} confirmed`);
}
