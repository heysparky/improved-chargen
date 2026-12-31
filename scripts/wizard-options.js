import { ID, DICE, MAX_LEVEL, METHODS, SHOP_KINDS } from "./constants.js";
import { REROLL_LIMITS, chancePoor } from "./rerolls.js";
import { startWizard } from "./wizard.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** What the GM allows in the character creation wizard, saved as one world setting. */
export class WizardOptions extends foundry.abstract.DataModel {
  static defineSchema() {
    const f = foundry.data.fields;
    const forEach = (keys, field) => new f.SchemaField(Object.fromEntries(keys.map((key) => [key, field()])));
    const level = () => new f.NumberField({ required: true, nullable: false, integer: true, min: 1, max: MAX_LEVEL, initial: 1 });
    return {
      levels: forEach(["min", "max"], level),
      multiclass: new f.BooleanField({ initial: true }),
      // Typed scores can be anything, so the GM has to allow them first.
      methods: new f.SchemaField(Object.fromEntries(Object.keys(METHODS).map((method) => [
        method, new f.BooleanField({ initial: method !== "typed" })
      ]))),
      downTheLine: new f.BooleanField({ initial: true }),
      // When a set is poor enough to roll again. Null turns a limit off.
      rerolls: new f.SchemaField(Object.fromEntries(Object.entries(REROLL_LIMITS).map(([method, { modifiers, qualifying }]) => [
        method,
        new f.SchemaField({
          modifiers: new f.NumberField({ required: true, integer: true, min: -24, max: 24, initial: modifiers }),
          qualifying: new f.NumberField({ required: true, integer: true, min: 3, max: 18, initial: qualifying })
        })
      ]))),
      customize: new f.BooleanField(),
      shop: new f.SchemaField({
        enabled: new f.BooleanField({ initial: true }),
        kinds: new f.SchemaField(Object.fromEntries(Object.entries(SHOP_KINDS).map(([kind, { initial }]) => [
          kind, new f.BooleanField({ initial })
        ]))),
        magic: new f.BooleanField(),
        // In gold. Null is no limit.
        maxPrice: new f.NumberField({ required: true, nullable: true, min: 0, initial: null }),
        // One compendium's id. Blank is all of the Compendium Browser's sources.
        pack: new f.StringField({ required: true, blank: true, initial: "" })
      })
    };
  }

  /** The limit used to be the highest best score that was poor, which is one below the qualifying score. */
  static migrateData(source, ...rest) {
    for (const limits of Object.values(source.rerolls ?? {})) {
      if (limits?.best === undefined) continue;
      if (limits.qualifying === undefined) limits.qualifying = limits.best === null ? null : Math.min(limits.best + 1, 18);
      delete limits.best;
    }
    return super.migrateData(source, ...rest);
  }
}

/** The GM's window for those options. */
export class WizardOptionsWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: `${ID}-wizard-options`,
    classes: ["dnd5e2", "advancement", "manager", `${ID}-wizard`, `${ID}-wizard-options`],
    tag: "form",
    position: { width: 620 },
    window: { title: "IMPROVED_CHARGEN.WizardOptions.Title", icon: "fa-solid fa-user-gear" },
    form: { handler: WizardOptionsWindow.#onSave },
    actions: { preview: WizardOptionsWindow.#onPreview }
  };

  static PARTS = { manager: { template: `modules/${ID}/templates/wizard-options.hbs` } };

  async _prepareContext() {
    const saved = game.settings.get(ID, "wizard");
    const levelList = (chosen) => Array.fromRange(MAX_LEVEL, 1).map((value) => ({ value, selected: value === chosen }));
    return {
      levels: { min: levelList(saved.levels.min), max: levelList(saved.levels.max) },
      methods: Object.entries(METHODS).map(([key, label]) => ({
        name: `methods.${key}`, label, hint: METHOD_HINTS[key], checked: saved.methods[key],
        hasDownTheLine: key === "order3",
        reroll: saved.rerolls[key] && { method: key, ...saved.rerolls[key], chance: chanceText(key, saved.rerolls[key]) }
      })),
      multiclass: saved.multiclass,
      downTheLine: saved.downTheLine,
      customize: saved.customize,
      shop: {
        ...saved.shop,
        kinds: Object.entries(SHOP_KINDS).map(([kind, { label }]) => ({ name: `shop.kinds.${kind}`, label, checked: saved.shop.kinds[kind] })),
        packs: game.packs.filter(({ documentName }) => documentName === "Item").map(({ collection, title, metadata }) => ({
          id: collection,
          title: `${title} (${metadata.packageName})`,
          selected: collection === saved.shop.pack
        })).sort((a, b) => a.title.localeCompare(b.title, game.i18n.lang))
      }
    };
  }

  /** Show the new chance while the GM changes a limit. */
  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);
    const row = event.target.closest("[data-reroll]");
    if (!row) return;
    const { reroll: method } = row.dataset;
    const limit = (name) => {
      const { value } = row.querySelector(`[name="rerolls.${method}.${name}"]`);
      return value === "" ? null : Number(value);
    };
    row.querySelector("output").textContent = chanceText(method, { modifiers: limit("modifiers"), qualifying: limit("qualifying") });
  }

  /** The options as they are in the window now, or null after telling the GM what is missing. */
  #read() {
    if (!this.element.reportValidity()) return null;
    const { object } = new foundry.applications.ux.FormDataExtended(this.element);
    const options = foundry.utils.expandObject(object);
    // Either way round means the same range.
    const [min, max] = [options.levels.min, options.levels.max].map(Number).sort((a, b) => a - b);
    options.levels = { min, max };
    if (Object.values(options.methods).some(Boolean)) return options;
    ui.notifications.warn("IMPROVED_CHARGEN.WizardOptions.NoMethod", { localize: true });
    return null;
  }

  static async #onSave() {
    const options = this.#read();
    if (!options) return;
    await game.settings.set(ID, "wizard", options);
    await this.close();
  }

  static #onPreview() {
    const options = this.#read();
    if (options) startWizard({ preview: true, options: new WizardOptions(options) });
  }
}

const METHOD_HINTS = {
  best3: "IMPROVED_CHARGEN.WizardOptions.Best3Hint",
  typed: "IMPROVED_CHARGEN.WizardOptions.TypedHint"
};

/** What a method's limits mean for players, in words. */
function chanceText(method, limits) {
  if (limits.modifiers === null && limits.qualifying === null) return game.i18n.localize("IMPROVED_CHARGEN.WizardOptions.Reroll.Never");
  const percent = new Intl.NumberFormat(game.i18n.lang, { style: "percent", maximumSignificantDigits: 2 });
  return game.i18n.format("IMPROVED_CHARGEN.WizardOptions.Reroll.Chance", { chance: percent.format(chancePoor(DICE[method], limits)) });
}
