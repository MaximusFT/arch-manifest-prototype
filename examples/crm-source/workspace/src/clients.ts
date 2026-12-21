export type CustomerSummary = { customerId: string; displayName: string; tier: string; currency: string; status: string };
export type Item = { productId: string; quantity: number };

export const customers = {
  async search(query: string) { return [{ customerId: 'seed-customer', displayName: query }]; },
  async get(customerId: string, _select: readonly (keyof CustomerSummary)[]): Promise<CustomerSummary> {
    return { customerId, displayName: 'Sample customer', tier: 'silver', currency: 'USD', status: 'active' };
  },
};

export const catalog = { async list() { return [{ productId: 'sample-product', name: 'Sample product', price: 50 }]; } };
export const pricing = { async estimate(tier: string, items: readonly Item[]) { return { discountAmount: tier === 'silver' ? items.length : 0 }; } };
export const orders = { async create(_input: { customerId: string; items: readonly Item[] }) { return { orderId: 'sample-order', status: 'created' }; } };

let customerId = 'seed-customer';
let items: Item[] = [];
export const selection = { read: () => customerId, write: (value: string) => { customerId = value; } };
export const basket = { read: (): readonly Item[] => items, write: (value: Item[]) => { items = value; } };