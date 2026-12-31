import { ID, SHOP_KINDS } from "./constants.js";
import { WizardWindow } from "./wizard-window.js";
import { addItems } from "./equipment.js";
import { countCoins, describeMoney, pay, toSmallest } from "./money.js";

/**
 * Buying equipment with the character's starting gold, and giving starting equipment back for its full price. The GM's options say which
 * kinds of items are offered and from where. Items and prices are the compendiums'.
 */

const ARMOR = ["light", "medium", "heavy", "shield"];
/** Things that are part of a creature or a place, not for sale. */
const NOT_SOLD = { weapon: ["natural", "improv", "siege"] };
/** Loot that is ordinary gear. The rest is treasure and trade goods. */
const GEAR_LOOT = ["", "gear"];

/** Which kind of goods an item is, or null if it is none of them. */
function getKind({ type, system }) {
  const subtype = system.type?.value ?? "";
  if (NOT_SOLD[type]?.includes(subtype)) return null;
  switch (type) {
    case "weapon": return "weapons";
    case "tool": return "tools";
    case "container": return "containers";
    case "equipment": return ARMOR.includes(subtype) ? "armor" : "gear";
    case "loot": return GEAR_LOOT.includes(subtype) ? "gear" : null;
    case "consumable": return { ammo: "weapons", poison: "poisons" }[subtype] ?? "gear";
    default: return null;
  }
}

const isMagic = ({ system }) => !!system.rarity || new Set(system.properties).has("mgc");

const FIELDS = ["system.container", "system.identifier", "system.price", "system.properties", "system.quantity", "system.rarity", "system.source", "system.type"];

/** What a whole bundle costs, in the smallest coin. The older rules' data has the price of each piece, the newer rules' that of the bundle. */
function getCost({ price, source, quantity }) {
  if (!(price?.value > 0)) return null;
  return toSmallest(price.value * (source?.rules === "2014" ? quantity || 1 : 1), price.denomination);
}

/** Every item in the compendium the GM chose, or in all of the Compendium Browser's sources. */
async function findItems(packId) {
  if (!packId) {
    const types = new Set(["weapon", "tool", "container", "equipment", "loot", "consumable"]);
    return dnd5e.applications.CompendiumBrowser.fetch(Item.implementation, { types, indexFields: new Set(FIELDS) });
  }
  const pack = game.packs.get(packId);
  if (!pack?.visible) return [];
  // What is inside a container comes with it.
  return [...await pack.getIndex({ fields: FIELDS })].filter(({ system }) => !system?.container);
}

/**
 * What this character can buy. Null if the GM turned this off, or there is nothing to pay with or nothing on offer.
 * @param {object} options     The GM's options for the shop.
 * @param {Actor} actor
 * @param {object[]} sellable  From getSellable.
 * @returns {Promise<object[]|null>}
 */
export async function getOffers({ enabled, kinds, magic, maxPrice, pack }, actor, sellable) {
  if (!enabled || (countCoins(actor.system.currency) < 1 && !sellable.some(({ cost }) => cost))) return null;
  const cls = actor.items.get(actor.system.details.originalClass);
  const rules = cls?.system.source.rules;
  const packageOf = (uuid) => uuid && foundry.utils.parseUuid(uuid)?.collection?.metadata?.packageName;
  const classPackage = packageOf(cls?._stats.compendiumSource);
  const limit = maxPrice === null ? Infinity : toSmallest(maxPrice, CONFIG.DND5E.defaultCurrency);

  const best = new Map();
  for (const item of await findItems(pack)) {
    const { price, source, quantity, identifier } = item.system ?? {};
    const kind = item.system && getKind(item);
    if (!kind || !kinds[kind] || !(price?.value > 0) || (!magic && isMagic(item))) continue;
    // The older and newer rules have their own version of most items. In a compendium the GM picked, everything counts.
    if (!pack && rules && source?.rules && source.rules !== rules) continue;
    const pieces = quantity || 1;
    const cost = getCost(item.system);
    if (!cost || cost > limit) continue;
    const { uuid, name, img, type } = item;
    const isClassPackage = packageOf(uuid) === classPackage;
    // The same item can be in several books.
    const key = `${type}.${identifier || name}`;
    if (best.has(key) && (best.get(key).isClassPackage || !isClassPackage)) continue;
    best.set(key, { uuid, name, img, kind, cost, pieces, isClassPackage });
  }
  if (!best.size) {
    ui.notifications.info("IMPROVED_CHARGEN.Wizard.Shop.NotFound", { localize: true });
    return null;
  }
  return [...best.values()].sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
}

/**
 * The starting equipment the player can sell, from the equipment step. What is inside a pack goes with the pack.
 * @param {object} source        The character's data.
 * @param {Actor|null} existing  The character being filled in, if there is one. What it already had is not for sale.
 * @returns {Promise<object[]>}  Each kind of item, with how many bundles there are and what one costs.
 */
export async function getSellable(source, existing) {
  const found = new Map();
  for (const { _id, name, img, type, system, _stats } of source.items) {
    const uuid = _stats?.compendiumSource;
    if (!uuid || !("quantity" in system) || system.container || existing?.items.has(_id)) continue;
    const entry = found.get(uuid) ?? { uuid, name, img, kind: getKind({ type, system }) ?? "gear", quantity: 0 };
    entry.quantity += system.quantity;
    found.set(uuid, entry);
  }
  const all = await Promise.all([...found.values()].map(async (entry) => {
    const { system } = await fromUuid(entry.uuid);
    const pieces = system.quantity || 1;
    return { ...entry, pieces, count: Math.floor(entry.quantity / pieces), cost: getCost(system) ?? 0 };
  }));
  return all.filter(({ count }) => count).sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
}

/** What the bought items cost together, less what the sold ones give back. Coins can't be split, so part of the smallest one counts as a whole. */
function countCost(offers, sellable, purchases, sales) {
  const sum = (items, chosen) => items.reduce((total, { uuid, cost }) => total + (cost * (chosen.get(uuid)?.count ?? 0)), 0);
  return Math.ceil(sum(offers, purchases) - sum(sellable, sales) - 1e-6);
}

/** Take these pieces of an item off the character. A pack goes with everything in it. */
function removeItems(source, uuid, pieces) {
  for (const item of source.items.filter((data) => data._stats?.compendiumSource === uuid && !data.system.container)) {
    const taken = Math.min(pieces, item.system.quantity);
    item.system.quantity -= taken;
    pieces -= taken;
    if (item.system.quantity) continue;
    const gone = new Set([item._id]);
    // Whatever is in a container comes after it in the list.
    for (const { _id, system } of source.items) if (gone.has(system.container)) gone.add(_id);
    source.items = source.items.filter(({ _id }) => !gone.has(_id));
  }
}

/** Take away what the player sold, add what they bought, and settle the money. */
export async function addPurchases({ purchases, sales }, source, actor, offers, sellable) {
  for (const { uuid, pieces } of sellable) {
    if (sales.has(uuid)) removeItems(source, uuid, sales.get(uuid).count * pieces);
  }
  const bought = offers.filter(({ uuid }) => purchases.has(uuid));
  await addItems(source, actor, await Promise.all(bought.map(async ({ uuid, pieces }) => ({
    item: await fromUuid(uuid), count: purchases.get(uuid).count * pieces
  }))));
  pay(source.system.currency, countCost(offers, sellable, purchases, sales));
}

/** Browse the goods by kind or name, and choose how many of each to have. Starting equipment counts as already bought. */
export class ShopWindow extends WizardWindow {
  /**
   * @param {object} wizard      The wizard in progress.
   * @param {object[]} offers    From getOffers.
   * @param {object[]} sellable  From getSellable.
   * @param {object} currency    The character's coins.
   */
  constructor(wizard, offers, sellable, currency, options) {
    super(options);
    this.#wizard = wizard;
    this.#offers = offers;
    this.#sellable = sellable;
    // Something the character already has can also be on offer, and is one row then.
    for (const item of [...offers, ...sellable]) this.#goods.set(item.uuid, { owned: 0, ...this.#goods.get(item.uuid), ...item });
    for (const { uuid, count } of sellable) this.#goods.get(uuid).owned = count;
    for (const { uuid } of offers) this.#goods.get(uuid).isOffered = true;
    this.#money = countCoins(currency);
    for (const [uuid, { name }] of wizard.purchases) {
      if (offers.some((offer) => offer.uuid === uuid)) continue;
      this.#lost.push(name);
      wizard.purchases.delete(uuid);
    }
    for (const [uuid, { name, count }] of wizard.sales) {
      const owned = sellable.find((item) => item.uuid === uuid)?.count ?? 0;
      if (count <= owned) continue;
      this.#gone.push(name);
      if (owned) wizard.sales.set(uuid, { name, count: owned });
      else wizard.sales.delete(uuid);
    }
  }

  static DEFAULT_OPTIONS = {
    id: `${ID}-shop`,
    position: { width: 560 },
    actions: { viewItem: ShopWindow.#onViewItem, adjust: ShopWindow.#onAdjust, showKind: ShopWindow.#onShowKind }
  };

  static PARTS = {
    manager: { template: `modules/${ID}/templates/shop.hbs`, scrollable: [`.${ID}-goods`] }
  };

  #wizard;
  #offers;
  #sellable;
  /** Every row by UUID: what is on offer, and the starting equipment. */
  #goods = new Map();
  #money;
  /** The names of things bought before that are no longer on offer. */
  #lost = [];
  /** The names of things sold before that the character doesn't have any more, or not as many. */
  #gone = [];
  /** What the list shows: one kind, what the player has and is buying ("bought"), or everything. */
  #shown = "all";
  #search = "";

  get step() {
    return "equipment";
  }

  get subtitle() {
    return game.i18n.localize("IMPROVED_CHARGEN.Wizard.Shop.Subtitle");
  }

  /** Can the character pay for everything? */
  get isDone() {
    return this.#left >= 0;
  }

  /** What is no longer on offer or no longer theirs to sell, in words. Empty if that is nothing. */
  get lost() {
    const describe = (key, names) => names.length && game.i18n.format(`IMPROVED_CHARGEN.Wizard.Lost.${key}`, {
      names: game.i18n.getListFormatter().format(names)
    });
    return [describe("Purchases", this.#lost), describe("Sales", this.#gone)].filter(Boolean).join(" ");
  }

  get #left() {
    const { purchases, sales } = this.#wizard;
    return this.#money - countCost(this.#offers, this.#sellable, purchases, sales);
  }

  /** How many of an item the character will have: what they start with, less what they sell, and what they buy. */
  #count(uuid) {
    const { purchases, sales } = this.#wizard;
    return this.#goods.get(uuid).owned - (sales.get(uuid)?.count ?? 0) + (purchases.get(uuid)?.count ?? 0);
  }

  /** The most of an item the player can have with the money that is left. */
  #most({ uuid, cost, owned, isOffered }) {
    const count = this.#count(uuid);
    if (!cost) return count;
    const most = count + Math.max(0, Math.floor((this.#left / cost) + 1e-6));
    return isOffered ? most : Math.min(most, owned);
  }

  #setCount(uuid, count) {
    const { purchases, sales } = this.#wizard;
    const item = this.#goods.get(uuid);
    const { name, owned } = item;
    const allowed = Math.clamp(Math.floor(count) || 0, 0, this.#most(item));
    if (allowed > owned) purchases.set(uuid, { name, count: allowed - owned });
    else purchases.delete(uuid);
    if (allowed < owned) sales.set(uuid, { name, count: owned - allowed });
    else sales.delete(uuid);
    this.render();
  }

  /** An item's name, with how many are in a bundle. */
  #label({ name, pieces }) {
    return pieces > 1 ? `${name} (${pieces})` : name;
  }

  #describePrice(sum) {
    return sum < 1 ? game.i18n.localize("IMPROVED_CHARGEN.Wizard.Shop.UnderOne") : describeMoney(sum);
  }

  async _prepareContext() {
    const { preview } = this.#wizard;
    const left = this.#left;
    const goods = [...this.#goods.values()].sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
    const kinds = Object.keys(SHOP_KINDS).filter((kind) => goods.some((item) => item.kind === kind));
    const total = goods.reduce((sum, { uuid }) => sum + this.#count(uuid), 0);
    return {
      preview,
      lost: this.lost,
      isOver: left < 0,
      left: describeMoney(left),
      search: this.#search,
      filters: [
        { id: "all", label: game.i18n.localize("IMPROVED_CHARGEN.Wizard.Shop.All") },
        ...kinds.map((kind) => ({ id: kind, label: game.i18n.localize(SHOP_KINDS[kind].label) })),
        { id: "bought", label: game.i18n.format("IMPROVED_CHARGEN.Wizard.Shop.Bought", { count: total }) }
      ],
      sections: kinds.map((kind) => ({
        kind,
        label: SHOP_KINDS[kind].label,
        items: goods.filter((item) => item.kind === kind).map((item) => {
          const count = this.#count(item.uuid);
          return {
            ...item,
            count,
            name: this.#label(item),
            price: item.cost && this.#describePrice(item.cost),
            tooltip: dnd5e.utils.loadingTooltip({ uuid: item.uuid }),
            isFull: count >= this.#most(item)
          };
        })
      }))
    };
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const search = this.element.querySelector('[name="search"]');
    search.addEventListener("input", () => {
      this.#search = search.value;
      this.#filter();
    });
    // Enter in a box means "done typing", not "go to the next step".
    for (const input of this.element.querySelectorAll("input")) {
      input.addEventListener("keydown", (event) => {
        if (event.key !== "Enter") return;
        event.preventDefault();
        input.blur();
      });
    }
    this.#filter();
  }

  /** Show only what matches the search and the chosen kind. A search looks through every kind. */
  #filter() {
    const words = this.#search.trim().toLocaleLowerCase(game.i18n.lang);
    let isEmpty = true;
    for (const section of this.element.querySelectorAll("[data-kind-section]")) {
      const { kindSection } = section.dataset;
      const isShown = words || kindSection === this.#shown || ["all", "bought"].includes(this.#shown);
      const rows = [...section.querySelectorAll("[data-uuid]")];
      for (const row of rows) {
        const { uuid, name } = row.dataset;
        row.hidden = words ? !name.toLocaleLowerCase(game.i18n.lang).includes(words)
          : !isShown || (this.#shown === "bought" && !this.#count(uuid));
      }
      section.hidden = rows.every((row) => row.hidden);
      isEmpty &&= section.hidden;
    }
    this.element.querySelector(`.${ID}-no-goods`).hidden = !isEmpty;
    for (const button of this.element.querySelectorAll('[data-action="showKind"]')) {
      button.setAttribute("aria-current", !words && button.dataset.kind === this.#shown);
    }
  }

  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);
    const { uuid } = event.target.closest("[data-uuid]")?.dataset ?? {};
    if (uuid) this.#setCount(uuid, Number(event.target.value));
  }

  static #onAdjust(event, button) {
    const { uuid } = button.closest("[data-uuid]").dataset;
    this.#setCount(uuid, this.#count(uuid) + Number(button.dataset.by));
  }

  static #onShowKind(event, button) {
    this.#shown = button.dataset.kind;
    this.#search = this.element.querySelector('[name="search"]').value = "";
    this.element.querySelector(`.${ID}-goods`).scrollTop = 0;
    this.#filter();
  }

  static async #onViewItem(event, target) {
    const item = await fromUuid(target.closest("[data-uuid]").dataset.uuid);
    await item?.sheet.render({ force: true });
  }
}
