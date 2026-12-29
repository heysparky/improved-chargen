import { ID } from "./constants.js";
import { WizardWindow } from "./wizard-window.js";

/**
 * The name step. It comes first, and a player who isn't ready can come back to
 * it at the end. There it can stay empty, so nobody is stuck without a name.
 */
export class NameWindow extends WizardWindow {
  constructor(wizard, { last, ...options }) {
    super(options);
    this.#wizard = wizard;
    this.#last = last;
  }

  static DEFAULT_OPTIONS = {
    id: `${ID}-name`,
    actions: { later: NameWindow.#onLater }
  };

  static PARTS = {
    manager: { template: `modules/${ID}/templates/name.hbs` }
  };

  /** Did the player choose to come back to this? */
  later = false;

  #wizard;
  /** Is this the second time, at the end? */
  #last;

  /** The second time, it is an extra and has no number. */
  get step() {
    return this.#last ? null : "name";
  }

  get subtitle() {
    return game.i18n.localize("IMPROVED_CHARGEN.Wizard.Name.Subtitle");
  }

  /** The first time, there is nothing before it. */
  get canGoBack() {
    return this.#last;
  }

  async _prepareContext() {
    const { name, defaultName, preview } = this.#wizard;
    return { name, defaultName, preview, last: this.#last, canFinish: this.#last || !!name };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    // On every key, so Next is ready as soon as there is a name.
    this.element.querySelector('[name="name"]').addEventListener("input", (event) => {
      this.#wizard.name = event.target.value.trim();
      this.element.querySelector('[type="submit"]').disabled = !this.#last && !this.#wizard.name;
    });
  }

  static async #onLater() {
    this.later = true;
    await this.finish();
  }
}
