// In-game store catalog. Prices and rewards live only on the server: the
// client sends a product id, never an amount, and items are granted only
// after Stripe reports the Checkout Session as paid.
const MAX_CURRENCY = 100_000_000;
const MAX_POWERUPS = 100_000;

export const STORE_PRODUCTS = [
  { id: "asteroid-pouch", name: "Asteroid Pouch", description: "100 asteroids", priceCents: 99, reward: { claims: 100 } },
  { id: "asteroid-crate", name: "Asteroid Crate", description: "350 asteroids (best for regular pilots)", priceCents: 299, reward: { claims: 350 } },
  { id: "asteroid-vault", name: "Asteroid Vault", description: "1,000 asteroids (biggest value)", priceCents: 699, reward: { claims: 1000 } },
  { id: "special-bundle", name: "Special Asteroid Bundle", description: "10 special asteroids for the roll wheel", priceCents: 199, reward: { specialClaims: 10 } },
  {
    id: "supporter-pack",
    name: "Supporter Pack",
    description: "500 asteroids, 15 special asteroids, 5 of each power-up, and a Supporter badge. Once per account.",
    priceCents: 499,
    oncePerAccount: true,
    reward: { claims: 500, specialClaims: 15, powerups: { shield: 5, boost: 5, rapid: 5, cannon: 5 }, supporter: true },
  },
];

export const STORE_CURRENCY = "usd";

export function getStoreProduct(id) {
  return typeof id === "string" ? STORE_PRODUCTS.find((product) => product.id === id) ?? null : null;
}

export function publicStoreProducts(progress = {}) {
  return STORE_PRODUCTS.map(({ id, name, description, priceCents, oncePerAccount }) => ({
    id, name, description, priceCents, currency: STORE_CURRENCY,
    ...(oncePerAccount ? { oncePerAccount: true, owned: id === "supporter-pack" && progress["orbit-supporter"] === "1" } : {}),
  }));
}

const readAmount = (value) => typeof value === "string" && /^\d{1,10}$/.test(value) ? Math.min(Number(value), MAX_CURRENCY) : 0;

/** Returns the progress with the product's reward added. Pure, so it is easy to test. */
export function applyStoreReward(progress, product) {
  const next = { ...progress };
  const { reward } = product;
  if (reward.claims) next["orbit-claims"] = String(Math.min(MAX_CURRENCY, readAmount(progress["orbit-claims"]) + reward.claims));
  if (reward.specialClaims) next["orbit-special-claims"] = String(Math.min(MAX_CURRENCY, readAmount(progress["orbit-special-claims"]) + reward.specialClaims));
  if (reward.powerups) {
    let inventory = {};
    try { inventory = JSON.parse(progress["orbit-powerups"] ?? "{}"); } catch { inventory = {}; }
    if (!inventory || typeof inventory !== "object" || Array.isArray(inventory)) inventory = {};
    for (const [kind, amount] of Object.entries(reward.powerups)) {
      const current = Number.isSafeInteger(inventory[kind]) ? inventory[kind] : 0;
      inventory[kind] = Math.min(MAX_POWERUPS, current + amount);
    }
    next["orbit-powerups"] = JSON.stringify(inventory);
  }
  if (reward.supporter) next["orbit-supporter"] = "1";
  return next;
}
