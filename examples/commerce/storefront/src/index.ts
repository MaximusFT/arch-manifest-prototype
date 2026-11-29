/**
 * @arch component app-shell website -- Commerce application shell
 * @arch owner group:default/platform-team
 * @arch hosts checkout-mfe
 */
export const appShell = {};

/**
 * @arch component checkout-mfe microfrontend -- Checkout microfrontend
 * @arch partOf app-shell
 * @arch dependsOn checkout-page
 */
export const checkoutMfe = {};

/**
 * @arch component checkout-page page -- Checkout business page
 * @arch partOf checkout-mfe
 * @arch dependsOn basket-domain
 */
export const checkoutPage = {};

/**
 * @arch component basket-domain module -- Persistent basket business domain
 * @arch partOf checkout-page
 * @arch calls api:cart/cart-api -- Save and restore the basket
 * @arch sharesState product-store -- Shared basket product snapshot
 */
export const basketDomain = {};

/**
 * @arch component comparison-page page -- Product comparison business page
 * @arch partOf app-shell
 * @arch calls api:pricing/pricing-api -- Compare current product prices
 */
export const comparisonPage = {};