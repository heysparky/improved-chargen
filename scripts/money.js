/**
 * Sums of money, counted in the smallest coin so that they add up exactly. Prices
 * and coins can be in any currency the system has.
 */

const currencies = () => Object.entries(CONFIG.DND5E.currencies);
const smallest = () => Math.max(...currencies().map(([, { conversion }]) => conversion));
const valueOf = (key) => smallest() / CONFIG.DND5E.currencies[key].conversion;

/** An amount of one currency, in the smallest coin. Null if the system doesn't have that currency. */
export function toSmallest(amount, key) {
  return key in CONFIG.DND5E.currencies ? amount * valueOf(key) : null;
}

/** All the coins a character has, in the smallest one. */
export function countCoins(currency) {
  return currencies().reduce((total, [key]) => total + ((currency[key] ?? 0) * valueOf(key)), 0);
}

/** Split a sum into gold and the smaller coins. Electrum is rare, so nobody gets it as change. */
function split(sum) {
  const coins = {};
  const { defaultCurrency } = CONFIG.DND5E;
  const keys = currencies().map(([key]) => key)
    .filter((key) => key !== "ep" && valueOf(key) <= valueOf(defaultCurrency))
    .sort((a, b) => valueOf(b) - valueOf(a));
  for (const key of keys) {
    coins[key] = Math.floor((sum / valueOf(key)) + 1e-6);
    sum -= coins[key] * valueOf(key);
  }
  return coins;
}

/** A sum in words, such as "12 gp 5 sp". */
export function describeMoney(sum) {
  const coins = Object.entries(split(Math.abs(sum))).filter(([, amount]) => amount);
  const text = coins.map(([key, amount]) => `${amount} ${CONFIG.DND5E.currencies[key].abbreviation}`).join(" ");
  return `${sum < 0 ? "-" : ""}${text || `0 ${CONFIG.DND5E.currencies[CONFIG.DND5E.defaultCurrency].abbreviation}`}`;
}

/** Take a sum out of a character's coins, which then become gold and smaller change. */
export function pay(currency, sum) {
  if (!sum) return;
  const left = split(countCoins(currency) - sum);
  for (const [key] of currencies()) currency[key] = left[key] ?? 0;
}
