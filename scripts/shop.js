import { ID, SHOP_KINDS } from "./constants.js";
import { WizardWindow } from "./wizard-window.js";
import { addItems } from "./equipment.js";
import { countCoins, describeMoney, pay, toSmallest } from "./money.js";

/**
 * Buying equipment with the character's starting gold. The GM's options say which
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
 * What this character can buy. Null if the GM turned this off, or there is no money or nothing on offer.
 * @param {object} options  The GM's options for the shop.
 * @param {Actor} actor
 * @returns {Promise<object[]|null>}
 */
export async function getOffers({ enabled, kinds, magic, maxPrice, pack }, actor) {
  if (!enabled || countCoins(actor.system.currency) < 1) return null;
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
    // The older rules' data has the price of each piece, the newer rules' that of the whole bundle.
    const pieces = quantity || 1;
    const cost = toSmallest(price.value * (source?.rules === "2014" ? pieces : 1), price.denomination);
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

/** What the chosen items cost together. Coins can't be split, so part of the smallest one counts as a whole. */
function countCost(offers, purchases) {
  const cost = offers.reduce((total, { uuid, cost: each }) => total + (each * (purchases.get(uuid)?.count ?? 0)), 0);
  return Math.ceil(cost - 1e-6);
}

/** Add what the player bought to the character, and take the money for it. */
export async function addPurchases({ purchases }, source, actor, offers) {
  const bought = offers.filter(({ uuid }) => purchases.has(uuid));
  await addItems(source, actor, await Promise.all(bought.map(async ({ uuid, pieces }) => ({
    item: await fromUuid(uuid), count: purchases.get(uuid).count * pieces
  }))));
  pay(source.system.currency, countCost(offers, purchases));
}

/** Browse the goods by kind or name, and choose how many of each to buy. */
export class ShopWindow extends WizardWindow {
  /**
   * @param {object} wizard      The wizard in progress.
   * @param {object[]} offers    From getOffers.
   * @param {object} currency    The character's coins.
   */
  constructor(wizard, offers, currency, options) {
    super(options);
    this.#wizard = wizard;
    this.#offers = offers;
    this.#money = countCoins(currency);
    for (const [uuid, { name }] of wizard.purchases) {
      if (offers.some((offer) => offer.uuid === uuid)) continue;
      this.#lost.push(name);
      wizard.purchases.delete(uuid);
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
  #money;
  /** The names of things bought before that are no longer on offer. */
  #lost = [];
  /** What the list shows: one kind, what the player is buying ("bought"), or everything. */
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

  /** What is no longer on offer, in words. Empty if that is nothing. */
  get lost() {
    return this.#lost.length ? game.i18n.format("IMPROVED_CHARGEN.Wizard.Lost.Purchases", {
      names: game.i18n.getListFormatter().format(this.#lost)
    }) : "";
  }

  get #left() {
    return this.#money - countCost(this.#offers, this.#wizard.purchases);
  }

  /** The most of an item the player can have with the money that is left. */
  #most({ uuid, cost }) {
    const { purchases } = this.#wizard;
    const others = new Map(purchases);
    others.delete(uuid);
    return Math.max(0, Math.floor(((this.#money - countCost(this.#offers, others)) / cost) + 1e-6));
  }

  #setCount(uuid, count) {
    const offer = this.#offers.find((each) => each.uuid === uuid);
    const allowed = Math.clamp(Math.floor(count) || 0, 0, this.#most(offer));
    if (allowed) this.#wizard.purchases.set(uuid, { count: allowed, name: offer.name });
    else this.#wizard.purchases.delete(uuid);
    this.render();
  }

  async _prepareContext() {
    const { preview, purchases } = this.#wizard;
    const left = this.#left;
    const kinds = Object.keys(SHOP_KINDS).filter((kind) => this.#offers.some((offer) => offer.kind === kind));
    const total = [...purchases.values()].reduce((sum, { count }) => sum + count, 0);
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
        items: this.#offers.filter((offer) => offer.kind === kind).map((offer) => {
          const count = purchases.get(offer.uuid)?.count ?? 0;
          return {
            ...offer,
            count,
            name: offer.pieces > 1 ? `${offer.name} (${offer.pieces})` : offer.name,
            price: offer.cost < 1 ? game.i18n.localize("IMPROVED_CHARGEN.Wizard.Shop.UnderOne") : describeMoney(offer.cost),
            tooltip: dnd5e.utils.loadingTooltip({ uuid: offer.uuid }),
            isFull: count >= this.#most(offer)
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
      const isShown = words || ["all", "bought", section.dataset.kindSection].includes(this.#shown);
      const rows = [...section.querySelectorAll("[data-uuid]")];
      for (const row of rows) {
        const { uuid, name } = row.dataset;
        row.hidden = words ? !name.toLocaleLowerCase(game.i18n.lang).includes(words)
          : !isShown || (this.#shown === "bought" && !this.#wizard.purchases.has(uuid));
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
    this.#setCount(uuid, (this.#wizard.purchases.get(uuid)?.count ?? 0) + Number(button.dataset.by));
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
