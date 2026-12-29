import { ID, ABILITIES } from "./constants.js";
import { pageKey } from "./kept-choices.js";
import { WizardWindow } from "./wizard-window.js";

/**
 * The last look: the whole character on one page before it is created. The numbers
 * are the system's own, worked out as they will be on the sheet. Anything the player
 * could still choose is listed, because the system's windows let them go on without it.
 */

const text = (key, data) => game.i18n.format(`IMPROVED_CHARGEN.Wizard.Review.${key}`, data);
const marked = (name, mark) => (mark ? text("Marked", { name, mark }) : name);

/** The level that counts for an item's choices: that of its class, or the character's. */
function levelOf(item, actor) {
  if (item.type === "class") return item.system.levels;
  if (item.type === "subclass") return item.class?.system.levels ?? 0;
  return actor.system.details.level;
}

/** Could the player still choose something here, at this level? */
async function isOpen(advancement, level) {
  const { configuration, item, value } = advancement;
  switch (advancement.constructor.typeName) {
    case "Trait": {
      // Only what the character doesn't have yet from anywhere else can still be chosen.
      const { available } = await advancement.unfulfilledChoices();
      return available.some(({ choices }) => choices.asSet().size);
    }
    case "ItemChoice":
      return Object.keys(value.added?.[level] ?? {}).length < (configuration.choices[level]?.count ?? 0);
    case "AbilityScoreImprovement":
      return foundry.utils.isEmpty(value.feat ?? {}) && advancement.points.assigned < advancement.points.total;
    case "Subclass":
      return !item.subclass;
    case "Size":
      return configuration.sizes.size > 1 && !value.size;
    default:
      return false;
  }
}

/**
 * The choices in the system's windows that the player left open.
 * @returns {Promise<object[]>}  Each one in words, and which page it is on.
 */
export async function findOpenChoices(actor) {
  if (game.settings.get("dnd5e", "disableAdvancements")) return [];
  const open = [];
  for (const item of actor.items) {
    const top = levelOf(item, actor);
    for (const advancement of Object.values(item.advancement?.byId ?? {})) {
      if (!advancement.appliesToClass) continue;
      for (const level of advancement.levels.map(Number)) {
        if (level > top || !await isOpen(advancement, level)) continue;
        // A class has some of the same choices at several levels.
        open.push({
          text: text(level > 1 ? "OpenLevel" : "OpenChoice", { item: item.name, choice: advancement.name, level }),
          page: pageKey({ item, advancement, level })
        });
      }
    }
  }
  return open;
}

/** The names of the skills or tools the character is proficient with. */
function listProficiencies(entries, getLabel) {
  return Object.entries(entries)
    .filter(([, { value }]) => value >= 1)
    .map(([key, { value }]) => marked(getLabel(key), value > 1 && CONFIG.DND5E.proficiencyLevels[value]))
    .sort((a, b) => a.localeCompare(b, game.i18n.lang));
}

function describeSpeed({ speeds, units }) {
  // The fastest way to move, as on the sheet.
  const best = Math.max(...Object.entries(CONFIG.DND5E.movementTypes).filter(([, { hidden }]) => !hidden).map(([key]) => speeds[key] ?? 0));
  return dnd5e.utils.formatLength(best, units ?? dnd5e.utils.defaultUnits("length"));
}

/** The character's spells, by level. */
function listSpells(actor) {
  const levels = Map.groupBy(actor.itemTypes.spell, (spell) => spell.system.level);
  return [...levels].sort(([a], [b]) => a - b).map(([level, spells]) => ({
    label: CONFIG.DND5E.spellLevels[level],
    names: spells.map(({ name }) => name).sort((a, b) => a.localeCompare(b, game.i18n.lang))
  }));
}

/** What the character carries. What is inside a pack stays with the pack. */
function listGear(actor) {
  return actor.items
    .filter(({ system }) => "quantity" in system && !system.container)
    .map(({ name, system }) => marked(
      system.quantity > 1 ? `${system.quantity} × ${name}` : name,
      system.equipped && system.isArmor && text("Worn")
    ));
}

export class ReviewWindow extends WizardWindow {
  /**
   * @param {object} wizard  The wizard in progress.
   * @param {object} source  The finished character, as plain data.
   */
  constructor(wizard, source, options) {
    super(options);
    this.#wizard = wizard;
    this.#source = source;
  }

  static DEFAULT_OPTIONS = {
    id: `${ID}-review`,
    position: { width: 600 },
    actions: { choose: ReviewWindow.#onChoose }
  };

  static PARTS = {
    manager: { template: `modules/${ID}/templates/review.hbs`, scrollable: [`.${ID}-review`] }
  };

  #wizard;
  #source;
  /** The open choices, in words, with where to make each. */
  #open = [];

  /** What the player jumped to, or null. */
  jump = null;

  get step() {
    return "review";
  }

  get subtitle() {
    return text("Subtitle");
  }

  async _prepareContext() {
    const { actor: before, image, preview, lost } = this.#wizard;
    const actor = new Actor.implementation(this.#source);
    const { abilities, attributes, currency, details, skills, tools, traits } = actor.system;
    const signed = new Intl.NumberFormat(game.i18n.lang, { signDisplay: "always" });
    const list = game.i18n.getListFormatter({ type: "unit" });
    const { Trait } = dnd5e.documents;
    const find = (type) => actor.itemTypes[type][0]?.name;
    const coins = Object.entries(CONFIG.DND5E.currencies)
      .filter(([key]) => currency[key])
      .map(([key, { abbreviation }]) => `${currency[key]} ${abbreviation}`);

    const rows = [
      { label: "DND5E.Skills", names: listProficiencies(skills, (key) => CONFIG.DND5E.skills[key].label) },
      { label: "TYPES.Item.toolPl", names: listProficiencies(tools, (key) => Trait.keyLabel(key, { trait: "tool" })) },
      { label: "DND5E.Languages", names: traits.languages.labels.languages },
      { label: "DND5E.Features", names: actor.itemTypes.feat.map(({ name }) => name) },
      ...listSpells(actor),
      { label: "TYPES.Item.equipmentPl", names: listGear(actor), always: true },
      { label: "IMPROVED_CHARGEN.Wizard.Review.Money", names: coins, always: true }
    ];
    this.#open = await this.#findOpen(actor);
    return {
      preview,
      lost,
      name: actor.name,
      portrait: image ?? before?.img ?? Actor.implementation.DEFAULT_ICON,
      origin: [text("Level", { level: details.level }), find("race"), find("background")].filter(Boolean).join(" • "),
      classes: actor.itemTypes.class.map((cls) => marked(`${cls.name} ${cls.system.levels}`, cls.subclass?.name)).join(" / "),
      numbers: [
        { label: "DND5E.HitPoints", value: attributes.hp.max },
        { label: "DND5E.ArmorClass", value: attributes.ac.value },
        { label: "DND5E.Speed", value: describeSpeed(attributes.movement) },
        { label: "DND5E.Proficiency", value: signed.format(attributes.prof) }
      ],
      abilities: ABILITIES.map((key) => {
        const { label } = CONFIG.DND5E.abilities[key];
        const { value, mod, proficient } = abilities[key];
        return { label, value, modifier: signed.format(mod), save: proficient ? text("Save", { ability: label }) : null };
      }),
      rows: rows.filter(({ names, always }) => names.length || always).map(({ label, names }) => ({
        label, text: names.length ? list.format(names) : text("None")
      })),
      open: this.#open
    };
  }

  /** Everything still open. The player can jump to each one whose page they came past. */
  async #findOpen(actor) {
    const { chosen, classes, kept, spellsLeft } = this.#wizard;
    const origins = [chosen.race, chosen.background, ...classes.map(({ cls }) => cls.uuid)];
    const choices = (await findOpenChoices(actor)).map(({ text: label, page }) => {
      const origin = origins.find((uuid) => kept.get(uuid)?.some(({ key }) => key === page));
      return { text: label, jump: origin ? { origin, page } : null };
    });
    const spells = [...spellsLeft].map(([identifier, { name, left }]) => ({
      text: text("OpenSpells", { class: name, choices: left }), jump: { spells: identifier }
    }));
    return [...choices, ...spells];
  }

  static async #onChoose(event, button) {
    this.jump = this.#open[button.dataset.index].jump;
    await this.close();
  }
}
