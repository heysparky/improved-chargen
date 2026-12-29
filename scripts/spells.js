import { ID } from "./constants.js";
import { WizardWindow } from "./wizard-window.js";

/**
 * Choosing spells, for characters whose class casts them: the wizard's spells step,
 * and changing them later (change-spells.js). The spells come from
 * the compendiums the user can see, following the class's spell list. How many
 * they get, and up to which level, comes from the class itself.
 */

/**
 * Classes that keep a spellbook choose more spells than they can prepare. The
 * system's class data doesn't say how many, so the numbers are here.
 */
const SPELLBOOKS = { wizard: { atFirst: 6, perLevel: 2 } };

/** Classes that can also choose from other classes' lists from some level on, which their data doesn't say either. */
const EXTRA_LISTS = { bard: { rules: "2024", level: 10, classes: ["cleric", "druid", "wizard"] } };

/**
 * How many spells one of the character's classes gives, and up to which level.
 * @returns {object|null}  Null if there is nothing to choose.
 */
export function getSpellLimits(actor, cls) {
  const { type, preparation } = cls.spellcasting;
  // Some subclasses cast spells when their class doesn't, and then the numbers are the subclass's.
  const subclass = cls.subclass;
  const caster = subclass && (subclass.system.spellcasting?.progression ?? "none") !== "none" ? subclass : cls;
  const scale = actor.system.scale[caster.identifier] ?? {};
  const topLevel = getTopLevel(actor, cls);
  // Older classes that know a fixed number of spells have no formula for preparing them.
  const ready = preparation.formula ? Math.max(1, preparation.max)
    : Math.max(0, (scale["spells-known"]?.value ?? 0) - countedSpells(actor, caster));
  const book = SPELLBOOKS[cls.identifier];
  const limits = {
    cantrips: Math.max(0, (scale["cantrips-known"]?.value ?? 0) - countedCantrips(actor, caster.identifier)),
    spells: topLevel ? (book ? book.atFirst + (book.perLevel * (cls.system.levels - 1)) : ready) : 0,
    prepared: topLevel && book ? ready : null
  };
  if (!limits.cantrips && !limits.spells) return null;
  // Without a formula or a book, the class knows its spells and never prepares them.
  return { type, caster, topLevel, limits, hasBook: !!book, knows: !preparation.formula && !book };
}

/** The highest spell level a class can choose. With several classes, each counts as if it were the only one. */
function getTopLevel(actor, cls) {
  const { spellcasting } = cls;
  const model = CONFIG.DND5E.spellcasting[spellcasting.type];
  if (!model?.getAvailableLevels) return 0;
  if (Object.keys(actor.spellcastingClasses).length === 1) return Math.max(0, ...model.getAvailableLevels(actor));
  const progression = { [model.key]: 0 };
  model.computeProgression(progression, actor, cls, spellcasting, 1);
  const slots = Object.entries(model.calculateSlots(progression[model.key]));
  return Math.max(0, ...slots.filter(([, count]) => count).map(([level]) => Number(level)));
}

/**
 * What a character can choose for one of their classes.
 * @param {Actor} actor
 * @param {Item} cls
 * @param {boolean} [changing]      Is this a finished character, whose chosen spells can be taken back?
 * @returns {Promise<object|null>}  Null if there is nothing to choose.
 */
export async function getSpellChoices(actor, cls, changing = false) {
  const found = getSpellLimits(actor, cls);
  if (!found) return null;
  const { type, caster, topLevel, limits, hasBook, knows } = found;
  const spells = await findSpells(actor, cls, getLists(cls, caster), limits.cantrips ? 0 : 1, limits.spells ? topLevel : 0);
  const current = changing ? matchCurrent(actor, cls, spells, { type, hasBook, knows }) : null;
  // A compendium may have fewer spells than the class allows.
  const available = (test) => spells.filter((spell) => !spell.owned && test(spell.level)).length;
  limits.cantrips = Math.min(limits.cantrips, available((level) => level === 0));
  limits.spells = Math.min(limits.spells, available((level) => level > 0));
  if (hasBook) limits.prepared = Math.min(limits.prepared, limits.spells);
  if (!limits.cantrips && !limits.spells) {
    ui.notifications.info("IMPROVED_CHARGEN.Wizard.Spells.NotFound", { format: { class: cls.name } });
    return null;
  }
  return { className: cls.name, identifier: cls.identifier, method: type, limits, spells, current, knows };
}

/**
 * Find the spells the character chose for this class, and note the item on each one's
 * entry. Spells that came with a feature, species or item are not theirs to change.
 * @returns {Map<string, boolean>}  The chosen spells by UUID, and whether each is prepared in a spellbook.
 */
function matchCurrent(actor, cls, spells, { type, hasBook, knows }) {
  const { always, prepared } = CONFIG.DND5E.spellPreparationStates;
  const current = new Map();
  for (const item of actor.itemTypes.spell) {
    const { level, method, sourceItem } = item.system;
    if (sourceItem ? sourceItem !== `class:${cls.identifier}` : Object.keys(actor.spellcastingClasses).length > 1) continue;
    if (item.getFlag("dnd5e", "advancementOrigin") || item.getFlag("dnd5e", "cachedFor")) continue;
    if ((method && method !== type) || (level > 0 && item.system.prepared === always.value)) continue;
    let spell = spells.find((each) => each.identifier === item.identifier && !each.item);
    // Not on the class's list, but it can still be taken off the sheet here.
    if (!spell) spells.push(spell = describeSpell(item));
    spell.item = item;
    spell.owned = false;
    // Classes without a spellbook can have spells on the sheet that they haven't prepared. Those are not chosen now.
    const isReady = item.system.prepared === prepared.value;
    if (level === 0 || hasBook || knows || isReady) current.set(spell.uuid, hasBook && level > 0 && isReady);
  }
  spells.sort((a, b) => a.name.localeCompare(b.name, game.i18n.lang));
  return current;
}

/**
 * Some features raise the number of cantrips and also let the user choose the
 * extra one in the class step. Those are already counted, so don't offer them twice.
 */
function countedCantrips(actor, identifier) {
  const key = `system.scale.${identifier}.cantrips-known`;
  return actor.itemTypes.spell.filter((spell) => {
    if (spell.system.level !== 0) return false;
    const [itemId] = (spell.getFlag("dnd5e", "advancementOrigin") ?? "").split(".");
    return actor.items.get(itemId)?.effects.some((effect) => effect.system.changes?.some((change) => change.key.startsWith(key)));
  }).length;
}

/**
 * Older classes count some spells from any list as known, and let the user
 * choose those in the class step, so they are already used up.
 */
function countedSpells(actor, caster) {
  return actor.itemTypes.spell.filter((spell) => {
    const [itemId, advancementId] = (spell.getFlag("dnd5e", "advancementOrigin") ?? "").split(".");
    return spell.system.level > 0 && itemId === caster.id
      && caster.advancement.byId[advancementId]?.configuration.restriction?.level === "available";
  }).length;
}

/** The spell lists this character chooses from. */
function getLists(cls, caster) {
  const { spellLists } = dnd5e.registry;
  // The subclasses that bring spells to another class use the wizard's list, unless a book gives them their own.
  if (caster !== cls) {
    return [spellLists.forType("subclass", caster.identifier) ?? spellLists.forType("class", "wizard")].filter(Boolean);
  }
  const extra = EXTRA_LISTS[cls.identifier];
  const hasExtra = extra && cls.system.levels >= extra.level && cls.system.source.rules === extra.rules;
  return [cls.identifier, ...(hasExtra ? extra.classes : [])]
    .map((identifier) => spellLists.forType("class", identifier))
    .filter(Boolean);
}

/** The spells on these lists between two levels, each once, sorted by name. */
async function findSpells(actor, cls, lists, min, max) {
  const identifiers = new Set(lists.flatMap((list) => [...list.identifiers]));
  if (!identifiers.size) return [];
  const found = await dnd5e.applications.CompendiumBrowser.fetch(Item.implementation, {
    types: new Set(["spell"]),
    filters: [
      { k: "system.identifier", o: "in", v: identifiers },
      { k: "system.level", o: "gte", v: min },
      { k: "system.level", o: "lte", v: max }
    ],
    indexFields: new Set(["system.school", "system.properties", "system.source"])
  });

  // The same spell can be in several books. Prefer the class's own rules, then its own book, then the list's copy.
  const packageOf = (uuid) => foundry.utils.parseUuid(uuid)?.collection?.metadata?.packageName;
  const classPackage = packageOf(cls._stats.compendiumSource);
  const score = ({ uuid, system }) => (
    (system.source?.rules === cls.system.source.rules ? 4 : 0)
    + (packageOf(uuid) === classPackage ? 2 : 0)
    + (lists.some((list) => list.uuids.has(uuid)) ? 1 : 0)
  );
  const best = new Map();
  for (const spell of found) {
    const other = best.get(spell.system.identifier);
    if (!other || score(spell) > score(other)) best.set(spell.system.identifier, spell);
  }

  const owned = new Set(actor.itemTypes.spell.map((spell) => spell.identifier));
  return [...best.values()].map((spell) => ({ ...describeSpell(spell), owned: owned.has(spell.system.identifier) }));
}

/** What the window shows of a spell, from a compendium's index or an item. */
function describeSpell({ uuid, name, img, identifier, system }) {
  const properties = new Set(system.properties);
  return {
    uuid,
    name,
    img,
    identifier: identifier ?? system.identifier,
    level: system.level,
    details: [
      CONFIG.DND5E.spellSchools[system.school]?.label,
      ...["ritual", "concentration"].filter((key) => properties.has(key)).map((key) => CONFIG.DND5E.itemProperties[key].label)
    ].filter(Boolean).join(" • ")
  };
}

/** The system's number for whether a chosen spell is prepared. */
export function getPrepared({ limits }, { uuid, level }, chosen) {
  const { always, prepared, unprepared } = CONFIG.DND5E.spellPreparationStates;
  const isReady = limits.prepared === null || chosen.get(uuid);
  return (level === 0 ? always : isReady ? prepared : unprepared).value;
}

/** A chosen spell as data for a new item on the character. */
export async function createSpellData(choices, spell, chosen) {
  const item = game.items.fromCompendium(await fromUuid(spell.uuid));
  item._id = foundry.utils.randomID();
  Object.assign(item.system, {
    method: choices.method,
    sourceItem: `class:${choices.identifier}`,
    prepared: getPrepared(choices, spell, chosen)
  });
  return item;
}

/** Add the chosen spells to the character. */
export async function addSpells(source, choices, chosen) {
  for (const spell of choices.spells) {
    if (chosen.has(spell.uuid)) source.items.push(await createSpellData(choices, spell, chosen));
  }
}

/** Choose cantrips and spells, by level. */
export class SpellsWindow extends WizardWindow {
  /**
   * @param {object|null} wizard  The wizard in progress. Without it, the window changes a finished character's spells.
   * @param {object} choices      From getSpellChoices.
   * @param {object} [options]
   */
  constructor(wizard, choices, options) {
    super(options);
    this.#wizard = wizard;
    this.#choices = choices;
    if (!wizard) {
      // All of them, even past the limit. A wizard may have copied more into the book.
      this.#chosen = new Map(choices.current);
      return;
    }
    // After going back, the class or what it allows may have changed, so keep only what still fits.
    const before = wizard.spells.get(choices.identifier) ?? new Map();
    this.#chosen = new Map();
    wizard.spells.set(choices.identifier, this.#chosen);
    for (const [uuid, ready] of before) {
      this.#choose(uuid);
      if (ready) this.#prepare(uuid);
    }
    this.#lost = [...before.keys()].filter((uuid) => !this.#chosen.has(uuid)).map((uuid) => fromUuidSync(uuid)?.name).filter(Boolean);
  }

  static DEFAULT_OPTIONS = {
    id: `${ID}-spells`,
    position: { width: 520 },
    actions: { viewSpell: SpellsWindow.#onViewSpell, prepare: SpellsWindow.#onPrepare, goTo: SpellsWindow.#onGoTo }
  };

  static PARTS = {
    manager: { template: `modules/${ID}/templates/spells.hbs`, scrollable: [`.${ID}-spells`] }
  };

  #wizard;
  #choices;
  /** The chosen spells by UUID, and whether each is marked as prepared in a spellbook. */
  #chosen;
  /** The names of spells chosen before that the character can't have any more. */
  #lost = [];
  /** The spell level the user is looking at, and where the list was after its button was clicked. */
  #level = null;
  #jumpedTo = null;

  get step() {
    return this.#wizard ? "class" : null;
  }

  get subtitle() {
    return game.i18n.format("IMPROVED_CHARGEN.Wizard.Spells.Subtitle", { class: this.#choices.className });
  }

  /** Only the wizard has a step before this. */
  get canGoBack() {
    return !!this.#wizard;
  }

  get chosen() {
    return this.#chosen;
  }

  /** What the character can't have any more, in words. Empty if that is nothing. */
  get lost() {
    return this.#lost.length ? game.i18n.format("IMPROVED_CHARGEN.Wizard.Lost.Spells", {
      names: game.i18n.getListFormatter().format(this.#lost)
    }) : "";
  }

  #find(uuid) {
    return this.#choices.spells.find((spell) => spell.uuid === uuid && !spell.owned);
  }

  #count() {
    const levels = [...this.#chosen.keys()].map((uuid) => this.#find(uuid).level);
    const cantrips = levels.filter((level) => level === 0).length;
    return {
      cantrips,
      spells: levels.length - cantrips,
      prepared: [...this.#chosen.values()].filter(Boolean).length
    };
  }

  /** What the player could still choose, in words, such as "2 cantrips and 1 spell". Empty if that is nothing. */
  get left() {
    const { limits } = this.#choices;
    const count = this.#count();
    const plurals = new Intl.PluralRules(game.i18n.lang);
    const parts = Object.keys(limits).filter((kind) => limits[kind] > count[kind]).map((kind) => {
      const left = limits[kind] - count[kind];
      const key = `IMPROVED_CHARGEN.Wizard.Spells.Left.${kind}`;
      const form = game.i18n.has(`${key}.${plurals.select(left)}`) ? plurals.select(left) : "other";
      return game.i18n.format(`${key}.${form}`, { count: left });
    });
    return game.i18n.getListFormatter().format(parts);
  }

  #isFull(kind) {
    return this.#count()[kind] >= this.#choices.limits[kind];
  }

  #choose(uuid) {
    const spell = this.#find(uuid);
    if (spell && !this.#isFull(spell.level === 0 ? "cantrips" : "spells")) this.#chosen.set(uuid, false);
  }

  #prepare(uuid) {
    if (this.#chosen.has(uuid) && !this.#isFull("prepared")) this.#chosen.set(uuid, true);
  }

  async _prepareContext() {
    const { className, limits, spells } = this.#choices;
    const count = this.#count();
    const hasBook = limits.prepared !== null;
    const kinds = Object.keys(limits).filter((kind) => limits[kind]);
    const labels = {
      cantrips: "IMPROVED_CHARGEN.Wizard.Spells.Cantrips",
      spells: hasBook ? "IMPROVED_CHARGEN.Wizard.Spells.Spellbook" : "IMPROVED_CHARGEN.Wizard.Spells.Spells",
      prepared: "IMPROVED_CHARGEN.Wizard.Spells.Prepared"
    };
    const levels = [...new Set(spells.map((spell) => spell.level))].sort((a, b) => a - b);
    return {
      preview: this.#wizard?.preview,
      changing: !this.#wizard,
      lost: this.lost,
      hint: game.i18n.format("IMPROVED_CHARGEN.Wizard.Spells.Hint", { class: className }),
      hasBook,
      left: this.left && game.i18n.format("IMPROVED_CHARGEN.Wizard.StillOpen", { choices: this.left }),
      counts: kinds.map((kind) => ({
        label: labels[kind],
        text: game.i18n.format("IMPROVED_CHARGEN.Wizard.Spells.Count", { count: count[kind], limit: limits[kind] }),
        done: count[kind] >= limits[kind]
      })),
      // Two lists are easy to scroll through. More need a way to jump.
      jumps: levels.length > 2 && levels.map((level) => ({
        level,
        text: level || game.i18n.localize("IMPROVED_CHARGEN.Wizard.Spells.Cantrips"),
        label: game.i18n.format("IMPROVED_CHARGEN.Wizard.Spells.GoTo", {
          level: level ? CONFIG.DND5E.spellLevels[level] : game.i18n.localize("IMPROVED_CHARGEN.Wizard.Spells.Cantrips")
        })
      })),
      sections: levels.map((level) => ({
        level,
        label: level === 0 ? game.i18n.localize("IMPROVED_CHARGEN.Wizard.Spells.Cantrips") : CONFIG.DND5E.spellLevels[level],
        spells: spells.filter((spell) => spell.level === level).map((spell) => {
          const chosen = this.#chosen.has(spell.uuid);
          const prepared = !!this.#chosen.get(spell.uuid);
          return {
            ...spell,
            tooltip: dnd5e.utils.loadingTooltip({ uuid: spell.uuid }),
            checked: chosen || spell.owned,
            disabled: spell.owned || (!chosen && this.#isFull(level === 0 ? "cantrips" : "spells")),
            canPrepare: hasBook && level > 0 && chosen,
            prepared,
            prepareDisabled: !prepared && this.#isFull("prepared")
          };
        })
      }))
    };
  }

  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);
    const { uuid } = event.target.closest("[data-uuid]")?.dataset ?? {};
    if (!uuid) return;
    if (event.target.checked) this.#choose(uuid);
    else this.#chosen.delete(uuid);
    this.render();
  }

  static #onPrepare(event, button) {
    const { uuid } = button.closest("[data-uuid]").dataset;
    if (this.#chosen.get(uuid)) this.#chosen.set(uuid, false);
    else this.#prepare(uuid);
    this.render();
  }

  static #onGoTo(event, button) {
    const list = this.element.querySelector(`.${ID}-spells`);
    const section = list.querySelector(`[data-level="${button.dataset.level}"]`);
    list.scrollTop += section.getBoundingClientRect().top - list.getBoundingClientRect().top;
    this.#level = button.dataset.level;
    this.#jumpedTo = list.scrollTop;
    this.#markLevel();
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    // Every change redraws the list, so follow the new one.
    const list = this.element.querySelector(`.${ID}-spells`);
    list.addEventListener("scroll", () => this.#followScroll(list), { passive: true });
    this.#followScroll(list);
  }

  /** Work out which level the user is looking at. */
  #followScroll(list) {
    // The last levels may be too short to reach the top, so trust the button until the user scrolls on.
    if (this.#jumpedTo === null || Math.abs(list.scrollTop - this.#jumpedTo) > 1) {
      this.#jumpedTo = null;
      const sections = [...list.querySelectorAll("[data-level]")];
      const top = list.getBoundingClientRect().top + 1;
      const atEnd = list.scrollTop > 0 && list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
      const section = atEnd ? sections.at(-1) : sections.findLast((each) => each.getBoundingClientRect().top <= top);
      this.#level = (section ?? sections[0])?.dataset.level ?? null;
    }
    this.#markLevel();
  }

  #markLevel() {
    for (const button of this.element.querySelectorAll(`.${ID}-spell-jumps button`)) {
      button.setAttribute("aria-current", button.dataset.level === this.#level);
    }
  }

  static async #onViewSpell(event, target) {
    const spell = await fromUuid(target.closest("[data-uuid]").dataset.uuid);
    await spell?.sheet.render({ force: true });
  }
}
