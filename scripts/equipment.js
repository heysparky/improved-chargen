import { ID } from "./constants.js";
import { WizardWindow } from "./wizard-window.js";
import { rememberOtherRolls } from "./rerolls.js";

/**
 * Starting equipment: the gear of the character's starting class and background, or
 * gold instead. What they offer comes from the items themselves, as nested entries
 * in the system's own format. Later classes give no equipment, as in the rules.
 */

/** The id of the option to take gold instead of gear, and of gear that comes as one list. */
const GOLD = "gold";
const GEAR = "gear";

/** Where the system lists the basic items of each kind that an entry can leave open. */
const BASE_ITEMS = {
  armor: () => ({ ...CONFIG.DND5E.armorIds, ...CONFIG.DND5E.shieldIds }),
  tool: () => Object.fromEntries(Object.entries(CONFIG.DND5E.tools).map(([key, { id }]) => [key, id])),
  weapon: () => CONFIG.DND5E.weaponIds
};

const listNames = (names, type = "conjunction") => game.i18n.getListFormatter({ type }).format(names);
const withCount = (name, count) => (count > 1 ? `${count} × ${name}` : name);
const coinText = (amount, key) => `${amount} ${CONFIG.DND5E.currencies[key].abbreviation}`;

/**
 * What the character can choose. Null if they have neither a class nor a background.
 * @param {Actor} actor
 * @returns {Promise<object[]|null>}  A section each for the class and the background.
 */
export async function getEquipmentChoices(actor) {
  const { background, originalClass } = actor.system.details;
  const idOf = (value) => value?.id ?? value;
  const sections = [];
  for (const [type, value] of [["class", originalClass], ["background", background]]) {
    const item = actor.items.get(idOf(value));
    const section = item && await readSection(actor, item, type);
    if (section) sections.push(section);
  }
  return sections.length ? sections : null;
}

async function readSection(actor, item, type) {
  const { startingEquipment, wealth, source } = item.system;
  const section = {
    type,
    key: item._stats.compendiumSource ?? item.identifier,
    item,
    name: item.name,
    img: item.img,
    options: [],
    // Could something not be found in the compendiums?
    missing: false,
    // In the older rules, the class's gold also replaces what the background gives.
    goldReplacesAll: type === "class" && source.rules === "2014",
    hasGold: !!wealth
  };
  const top = startingEquipment.filter((entry) => !entry.group).sort((a, b) => a.sort - b.sort);
  // One list to choose from is the 2024 rules' "Choose A, B, or C". Several are all given.
  const lists = top.length === 1 && top[0].type === "OR" ? top[0].children : [top];
  for (const list of lists) {
    const entries = Array.isArray(list) ? list : [list];
    const nodes = (await Promise.all(entries.map((entry) => readEntry(actor, entry, section)))).filter(Boolean);
    if (nodes.length) section.options.push({ id: Array.isArray(list) ? GEAR : list._id, node: { kind: "all", nodes } });
  }
  if (wealth) {
    const roll = new Roll(String(wealth), actor.getRollData());
    section.options.push({ id: GOLD, formula: roll.formula, amount: roll.isDeterministic ? roll.evaluateSync().total : null });
  }
  // Never leave one out in silence: the window says that this one doesn't list its equipment.
  section.unlisted = !section.options.length && !section.missing;
  return section;
}

/** One entry with everything in it. Null if the character can't have it. */
async function readEntry(actor, entry, section) {
  const { _id: id, type, key, requiresProficiency } = entry;
  const count = entry.count || 1;
  switch (type) {
    case "AND":
    case "OR": {
      const nodes = (await Promise.all(entry.children.map((child) => readEntry(actor, child, section)))).filter(Boolean);
      if (nodes.length < 2) return nodes[0] ?? null;
      return { id, kind: type === "OR" ? "one" : "all", nodes };
    }
    case "currency":
      return entry.count && key in CONFIG.DND5E.currencies ? { id, kind: "coins", key, count } : null;
    case "linked": {
      const item = await fromUuid(key);
      if (!item) section.missing = true;
      if (!item || (requiresProficiency && !isProficient(actor, item))) return null;
      // Without a number, it is however many the item itself comes with, such as 20 arrows.
      return { id, kind: "item", item, count: entry.count || item.system.quantity || 1 };
    }
    default: {
      const choices = await findBaseItems(actor, type, key, requiresProficiency);
      if (!choices.length) section.missing = true;
      return choices.length ? { id, kind: "any", label: entry.categoryLabel, count, choices } : null;
    }
  }
}

/** The basic items of a kind, such as every musical instrument, by name. */
async function findBaseItems(actor, type, key, onlyProficient) {
  const isFocus = type === "focus";
  const ids = Object.entries(isFocus ? CONFIG.DND5E.focusTypes[key]?.itemIds ?? {} : BASE_ITEMS[type]?.() ?? {});
  const found = await Promise.all(ids.map(([, id]) => dnd5e.documents.Trait.getBaseItem(id)));
  const isKind = ({ system }) => {
    const value = system?.type?.value;
    return isFocus || !key || value === key || (type === "weapon" && CONFIG.DND5E.weaponProficienciesMap[value] === key);
  };
  return found
    .map((item, index) => {
      if (!item || !isKind(item)) return null;
      const [baseItem, id] = ids[index];
      return {
        uuid: item.uuid ?? dnd5e.documents.Trait.getBaseItemUUID(id),
        name: item.name,
        proficient: !isFocus && isProficient(actor, { ...item, system: { type: { value: item.system.type.value, baseItem } } })
      };
    })
    .filter(Boolean)
    .filter(({ proficient }) => isFocus || !onlyProficient || proficient)
    .sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
}

/** Would the character be proficient with this item, from a document or a compendium's index? */
function isProficient(actor, { name, type, system }) {
  const { value, baseItem } = system.type ?? {};
  const item = new Item.implementation({ name, type, system: { type: { value, baseItem } } }, { parent: actor });
  // Kinds that have no proficiency are fine for anyone.
  return (item.system.proficiencyMultiplier ?? 1) > 0;
}

/** What an entry gives, in words. */
function describe(node) {
  switch (node.kind) {
    case "all": {
      const names = node.nodes.map(describe);
      // Commas alone would run together with the lists inside.
      return node.nodes.some(({ kind }) => kind === "one" || kind === "all") ? names.join("; ") : listNames(names);
    }
    case "one": return listNames(node.nodes.map(describe), "disjunction");
    case "coins": return coinText(node.count, node.key);
    case "item": return withCount(node.item.name, node.count);
    default: return withCount(game.i18n.format("IMPROVED_CHARGEN.Wizard.Equipment.Any", { type: node.label }), node.count);
  }
}

/** Every choice in an entry that is open now. A choice between lists opens those in the chosen one. */
function openChoices(node, picks) {
  if (node.kind === "all") return node.nodes.flatMap((each) => openChoices(each, picks));
  if (node.kind === "any") {
    // Two weapons can be two different ones.
    return Array.from({ length: node.count }, (_, index) => ({
      key: `${node.id}.${index}`,
      label: node.label,
      options: node.choices.map(({ uuid, name, proficient }) => ({ value: uuid, text: name, proficient }))
    }));
  }
  if (node.kind !== "one") return [];
  const chosen = node.nodes.find(({ id }) => id === picks.get(node.id)?.value);
  return [
    { key: node.id, label: describe(node), options: node.nodes.map((each) => ({ value: each.id, text: describe(each) })) },
    ...(chosen ? openChoices(chosen, picks) : [])
  ];
}

/** What the player gets from an entry: items by UUID with their number, and coins. */
function collect(node, picks) {
  switch (node.kind) {
    case "all": return node.nodes.flatMap((each) => collect(each, picks));
    case "one": return collect(node.nodes.find(({ id }) => id === picks.get(node.id).value), picks);
    case "coins": return [{ coin: node.key, count: node.count }];
    case "item": return [{ uuid: node.item.uuid, count: node.count }];
    default: return openChoices(node, picks).map(({ key }) => ({ uuid: picks.get(key).value, count: null }));
  }
}

/** Is this section left out, because the class's gold replaces it? */
function isReplaced(section, sections, chosen) {
  return section.type === "background" && !section.hasGold
    && sections.some((other) => other.goldReplacesAll && chosen.get(other.key).option === GOLD);
}

/**
 * Add the chosen equipment to the character.
 * @param {object} wizard      The wizard in progress.
 * @param {object} source      The character's data. This changes it.
 * @param {Actor} actor        The character before this step.
 * @param {object[]} sections  From getEquipmentChoices.
 */
export async function addEquipment(wizard, source, actor, sections) {
  const { currency } = source.system;
  const addCoins = (key, count) => { currency[key] = (currency[key] ?? 0) + count; };
  const items = new Map();
  for (const section of sections) {
    if (isReplaced(section, sections, wizard.equipment)) continue;
    const { option: id, picks } = wizard.equipment.get(section.key);
    const option = section.options.find((each) => each.id === id);
    if (!option) continue;
    if (id === GOLD) {
      addCoins(CONFIG.DND5E.defaultCurrency, option.amount ?? await rollGold(wizard, section, option));
      continue;
    }
    for (const { uuid, coin, count } of collect(option.node, picks)) {
      if (coin) addCoins(coin, count);
      else {
        const item = await fromUuid(uuid);
        items.set(uuid, { item, count: (items.get(uuid)?.count ?? 0) + (count ?? item.system.quantity ?? 1) });
      }
    }
  }

  await addItems(source, actor, [...items.values()]);
}

/**
 * Add compendium items to the character, with what is inside them.
 * @param {object} source   The character's data. This changes it.
 * @param {Actor} actor     The character, to know what they are proficient with.
 * @param {object[]} items  Each item and how many of it.
 */
export async function addItems(source, actor, items) {
  const worn = new Set(source.items.filter((data) => data.system.equipped).map(getPlace));
  for (const { item, count } of items) {
    const stack = item.type !== "container" && source.items.find((data) => (
      data._stats?.compendiumSource === item.uuid && !data.system.container
    ));
    if (stack) {
      stack.system.quantity += count;
      continue;
    }
    // A pack has its own contents, so two packs can't be one item with a quantity of 2.
    const contents = await item.system.contents;
    const copies = contents?.size ? count : 1;
    for (let copy = 0; copy < copies; copy++) {
      const [data, ...inside] = await Item.implementation.createWithContents([item]);
      data.system.quantity = contents?.size ? 1 : count;
      if (shouldWear(actor, item, worn)) data.system.equipped = true;
      source.items.push(data, ...inside);
    }
  }
}

/** Is this item worn as armor or as a shield, or neither? */
function getPlace({ type, system }) {
  const kind = system.type?.value;
  if (type !== "equipment") return null;
  if (kind === "shield") return "shield";
  return ["light", "medium", "heavy"].includes(kind) ? "armor" : null;
}

/** Put on the first suit of armor and the first shield that the character can use. */
function shouldWear(actor, item, worn) {
  const place = getPlace(item);
  if (!place || worn.has(place) || !isProficient(actor, item)) return false;
  worn.add(place);
  return true;
}

/** The older rules roll for gold. The roll is kept, so neither going back nor starting over gives another. */
async function rollGold(wizard, { key, name: className }, { formula }) {
  const { gold, preview, name, defaultName } = wizard;
  if (!gold.has(key)) {
    const roll = await new Roll(formula).evaluate();
    gold.set(key, roll.total);
    await rememberOtherRolls(wizard);
    if (!preview) {
      await roll.toMessage({
        speaker: { alias: name || defaultName },
        flavor: game.i18n.format("IMPROVED_CHARGEN.Wizard.Equipment.ChatFlavor", { class: className })
      });
    }
  }
  return gold.get(key);
}

/** Choose the class's and the background's gear, or gold. */
export class EquipmentWindow extends WizardWindow {
  /**
   * @param {object} wizard      The wizard in progress.
   * @param {object[]} sections  From getEquipmentChoices.
   */
  constructor(wizard, sections, options) {
    super(options);
    this.#wizard = wizard;
    this.#sections = sections;
    for (const section of sections) this.#restore(section);
  }

  static DEFAULT_OPTIONS = {
    id: `${ID}-equipment`,
    position: { width: 560 },
    actions: { viewOrigin: EquipmentWindow.#onViewOrigin }
  };

  static PARTS = {
    manager: { template: `modules/${ID}/templates/equipment.hbs`, scrollable: [`.${ID}-equipment`] }
  };

  #wizard;
  #sections;
  /** The names of things chosen before that the character can't have any more. */
  #lost = [];

  get step() {
    return "equipment";
  }

  get subtitle() {
    return game.i18n.localize("IMPROVED_CHARGEN.Wizard.Equipment.Subtitle");
  }

  /** What was chosen for this class or background before, without anything an earlier step has ruled out. */
  #restore({ key, options }) {
    const { equipment } = this.#wizard;
    if (!equipment.has(key)) equipment.set(key, { option: null, picks: new Map() });
    const chosen = equipment.get(key);
    if (!options.some(({ id }) => id === chosen.option)) chosen.option = null;
    // With nothing to decide, there is no button for it.
    if (options.length === 1) chosen.option = options[0].id;
    for (const { node } of options) {
      if (!node) continue;
      // Taking off one choice closes those inside it.
      const impossible = () => openChoices(node, chosen.picks).find((choice) => (
        chosen.picks.has(choice.key) && !choice.options.some(({ value }) => value === chosen.picks.get(choice.key).value)
      ));
      for (let choice = impossible(); choice; choice = impossible()) {
        this.#lost.push(chosen.picks.get(choice.key).text);
        chosen.picks.delete(choice.key);
      }
    }
  }

  /** Is everything chosen? */
  get isDone() {
    return this.#sections.every((section) => this.#isDone(section));
  }

  /** What the character can't have any more, in words. Empty if that is nothing. */
  get lost() {
    return this.#lost.length ? game.i18n.format("IMPROVED_CHARGEN.Wizard.Lost.Equipment", { names: listNames(this.#lost) }) : "";
  }

  #isReplaced(section) {
    return isReplaced(section, this.#sections, this.#wizard.equipment);
  }

  #isDone(section) {
    const { option: id, picks } = this.#wizard.equipment.get(section.key);
    if (this.#isReplaced(section) || !section.options.length) return true;
    const option = section.options.find((each) => each.id === id);
    if (!option) return false;
    return !option.node || openChoices(option.node, picks).every(({ key }) => picks.has(key));
  }

  async _prepareContext() {
    const { preview } = this.#wizard;
    return {
      preview,
      lost: this.lost,
      canFinish: this.isDone,
      sections: this.#sections.map((section, index) => ({
        index,
        name: section.name,
        img: section.img,
        missing: section.missing,
        unlisted: section.unlisted,
        replaced: this.#isReplaced(section),
        options: this.#prepareOptions(section)
      }))
    };
  }

  #prepareOptions(section) {
    const { option: chosen, picks } = this.#wizard.equipment.get(section.key);
    const letters = game.i18n.localize("DND5E.StartingEquipment.Prefixes").toUpperCase();
    return section.options.map((option, index) => {
      const checked = option.id === chosen;
      return {
        id: option.id,
        letter: section.options.length > 1 && letters[index],
        checked,
        text: option.node ? describe(option.node) : this.#describeGold(section, option),
        isGold: !option.node,
        rows: checked && option.node && this.#prepareRows(option.node, picks)
      };
    });
  }

  #describeGold({ key }, { amount, formula }) {
    const total = amount ?? this.#wizard.gold.get(key);
    const coins = coinText(total ?? formula, CONFIG.DND5E.defaultCurrency);
    return total === undefined ? game.i18n.format("IMPROVED_CHARGEN.Wizard.Equipment.Rolled", { coins }) : coins;
  }

  /** The chosen gear, one row for each item, sum of coins or choice. */
  #prepareRows(node, picks) {
    if (node.kind === "all") return node.nodes.flatMap((each) => this.#prepareRows(each, picks));
    if (node.kind === "item") {
      const { uuid, img } = node.item;
      return [{ img, text: describe(node), tooltip: dnd5e.utils.loadingTooltip({ uuid }) }];
    }
    if (node.kind === "coins") return [{ img: CONFIG.DND5E.currencies[node.key].icon, text: describe(node) }];
    return openChoices(node, picks).map(({ key, label, options }) => {
      const value = picks.get(key)?.value;
      const list = options.map((option) => ({ ...option, selected: option.value === value }));
      // Point out the ones the character can use well, if that isn't all or none of them.
      const [others, proficient] = list.partition((option) => option.proficient);
      const isMixed = others.length && proficient.length;
      return { key, label, open: !value, choices: isMixed ? null : list, proficient: isMixed && proficient, others: isMixed && others };
    });
  }

  /** Read the class or background itself, which may describe its equipment in words. */
  static async #onViewOrigin(event, button) {
    const section = this.#sections[button.closest("[data-section]").dataset.section];
    const item = await fromUuid(section.key) ?? section.item;
    await item.sheet.render({ force: true });
  }

  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);
    const { target } = event;
    const section = this.#sections[target.closest("[data-section]")?.dataset.section];
    if (!section) return;
    const chosen = this.#wizard.equipment.get(section.key);
    if (target.type === "radio") chosen.option = target.value;
    else if (target.value) chosen.picks.set(target.dataset.key, { value: target.value, text: target.selectedOptions[0].text });
    else chosen.picks.delete(target.dataset.key);
    this.render();
  }
}
