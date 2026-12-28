import { ID } from "./constants.js";
import { WizardWindow } from "./wizard-window.js";

/**
 * The spells step, for characters whose class casts spells. The spells come from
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
 * What this character can choose.
 * @returns {Promise<object|null>}  Null if there is nothing to choose.
 */
export async function getSpellChoices(source) {
  const actor = new Actor.implementation(source);
  const [cls] = Object.values(actor.spellcastingClasses);
  if (!cls) return null;
  const { type, preparation } = cls.spellcasting;
  // Some subclasses cast spells when their class doesn't, and then the numbers are the subclass's.
  const subclass = cls.subclass;
  const caster = subclass && (subclass.system.spellcasting?.progression ?? "none") !== "none" ? subclass : cls;
  const scale = actor.system.scale[caster.identifier] ?? {};
  const topLevel = Math.max(0, ...(CONFIG.DND5E.spellcasting[type]?.getAvailableLevels?.(actor) ?? []));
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

  const spells = await findSpells(actor, cls, getLists(cls, caster), limits.cantrips ? 0 : 1, limits.spells ? topLevel : 0);
  // A compendium may have fewer spells than the class allows.
  const available = (test) => spells.filter((spell) => !spell.owned && test(spell.level)).length;
  limits.cantrips = Math.min(limits.cantrips, available((level) => level === 0));
  limits.spells = Math.min(limits.spells, available((level) => level > 0));
  if (book) limits.prepared = Math.min(limits.prepared, limits.spells);
  if (!limits.cantrips && !limits.spells) {
    ui.notifications.info("IMPROVED_CHARGEN.Wizard.Spells.NotFound", { format: { class: cls.name } });
    return null;
  }
  return { className: cls.name, identifier: cls.identifier, method: type, limits, spells };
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
  return [...best.values()].map(({ uuid, name, img, system }) => ({
    uuid,
    name,
    img,
    level: system.level,
    owned: owned.has(system.identifier),
    details: [
      CONFIG.DND5E.spellSchools[system.school]?.label,
      ...["ritual", "concentration"]
        .filter((key) => system.properties?.includes(key))
        .map((key) => CONFIG.DND5E.itemProperties[key].label)
    ].filter(Boolean).join(" • ")
  }));
}

/** Add the chosen spells to the character. */
export async function addSpells(source, { identifier, method, limits, spells }, chosen) {
  const { always, prepared, unprepared } = CONFIG.DND5E.spellPreparationStates;
  for (const { uuid, level } of spells) {
    if (!chosen.has(uuid)) continue;
    const item = game.items.fromCompendium(await fromUuid(uuid));
    const isReady = limits.prepared === null || chosen.get(uuid);
    item._id = foundry.utils.randomID();
    Object.assign(item.system, {
      method,
      sourceItem: `class:${identifier}`,
      prepared: (level === 0 ? always : isReady ? prepared : unprepared).value
    });
    source.items.push(item);
  }
}

/** Choose cantrips and spells, by level. */
export class SpellsWindow extends WizardWindow {
  constructor(wizard, choices, options) {
    super(options);
    this.#wizard = wizard;
    this.#choices = choices;
    // After going back, the class or what it allows may have changed, so keep only what still fits.
    const before = wizard.spells;
    this.#chosen = new Map();
    wizard.spells = { identifier: choices.identifier, chosen: this.#chosen };
    if (before.identifier === choices.identifier) {
      for (const [uuid, ready] of before.chosen) {
        this.#choose(uuid);
        if (ready) this.#prepare(uuid);
      }
    }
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
  /** The spell level the user is looking at, and where the list was after its button was clicked. */
  #level = null;
  #jumpedTo = null;

  get subtitle() {
    return game.i18n.localize("IMPROVED_CHARGEN.Wizard.Spells.Subtitle");
  }

  get chosen() {
    return this.#chosen;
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
      preview: this.#wizard.preview,
      // The name comes after this step if the player left it for later.
      nameLater: this.#wizard.nameLater,
      hint: game.i18n.format("IMPROVED_CHARGEN.Wizard.Spells.Hint", { class: className }),
      hasBook,
      counts: kinds.map((kind) => ({
        label: labels[kind],
        text: game.i18n.format("IMPROVED_CHARGEN.Wizard.Spells.Count", { count: count[kind], limit: limits[kind] }),
        done: count[kind] >= limits[kind]
      })),
      unfinished: kinds.some((kind) => count[kind] < limits[kind]),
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
