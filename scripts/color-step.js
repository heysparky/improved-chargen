import { ID } from "./constants.js";
import { WizardWindow } from "./wizard-window.js";
import { getPortrait } from "./character-image.js";
import { COLOR_CHOICES, chosenColor, colorElement } from "./sheet-color.js";

/**
 * The color step: the color of the character sheet's art and headings. Each
 * choice is shown on its own corner of the sheet, side by side. It is this user's own setting,
 * saved with the finished character, so stopping changes nothing.
 */
export class ColorWindow extends WizardWindow {
  constructor(wizard, source, options) {
    super(options);
    this.#wizard = wizard;
    this.#source = source;
  }

  static DEFAULT_OPTIONS = { id: `${ID}-color`, position: { width: 700 } };

  /** What each choice means, under its picture. */
  static HINTS = {
    system: "IMPROVED_CHARGEN.Wizard.Color.SystemHint",
    player: "IMPROVED_CHARGEN.Wizard.Color.PlayerHint",
    custom: "IMPROVED_CHARGEN.Wizard.Color.CustomHint"
  };

  static PARTS = {
    manager: { template: `modules/${ID}/templates/sheet-color.hbs` }
  };

  #wizard;
  /** The finished character, as plain data. */
  #source;

  get step() {
    return "color";
  }

  get subtitle() {
    return game.i18n.localize("IMPROVED_CHARGEN.Wizard.Color.Subtitle");
  }

  async _prepareContext() {
    const { color, preview } = this.#wizard;
    const { name, items } = this.#source;
    return {
      name, preview,
      custom: color.custom,
      choices: Object.entries(COLOR_CHOICES).map(([value, label]) => ({
        value, label, hint: ColorWindow.HINTS[value], selected: value === color.choice
      })),
      classes: items.filter(({ type }) => type === "class").map((cls) => `${cls.name} ${cls.system.levels}`).join(" / "),
      portrait: getPortrait(this.#wizard)
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const { color } = this.#wizard;
    for (const radio of this.element.querySelectorAll('[name="choice"]')) {
      radio.addEventListener("change", () => {
        color.choice = radio.value;
        this.#showColors();
      });
    }
    const picker = this.element.querySelector("color-picker");
    // Both, to follow a color while it is dragged and one that is typed.
    for (const type of ["input", "change"]) {
      picker.addEventListener(type, () => {
        // Something half typed is no color, so the last good one stays.
        const custom = foundry.utils.Color.from(picker.value);
        if (!custom.valid) return;
        color.custom = custom.css;
        this.#showColors();
      });
    }
    this.#showColors();
  }

  /** Show each choice on its own corner of the sheet, and the color picker only when it is used. */
  #showColors() {
    const { choice, custom } = this.#wizard.color;
    this.element.querySelector(`.${ID}-color-custom`).classList.toggle(`${ID}-unused`, choice !== "custom");
    for (const card of this.element.querySelectorAll(`.${ID}-color-choice`)) {
      colorElement(card.querySelector(".sheet"), chosenColor({ choice: card.dataset.choice, custom }, game.user));
    }
  }
}
