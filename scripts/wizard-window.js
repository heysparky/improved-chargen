import { ID, placeOf } from "./constants.js";
import { BACK, addBackButton } from "./back-button.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/**
 * A character creation window that looks like the D&D system's own advancement
 * window. It borrows the system's classes, so it follows each player's theme.
 */
export class WizardWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["dnd5e2", "advancement", "manager", `${ID}-wizard`],
    tag: "form",
    position: { width: 460 },
    window: { title: "IMPROVED_CHARGEN.Wizard.Title", icon: "fa-solid fa-forward" },
    form: { handler: WizardWindow.#onSubmit }
  };

  #result = null;

  /** Which of the wizard's steps this is, or null outside the wizard. */
  get step() {
    return null;
  }

  /** What this window is about. */
  get subtitle() {
    return "";
  }

  /** Is there a step to go back to from here? */
  get canGoBack() {
    return true;
  }

  /** Show the window. Resolves to true when the user finishes it, BACK if they go back, or null if they close it. */
  prompt() {
    return new Promise((resolve, reject) => {
      this.addEventListener("close", () => resolve(this.#result), { once: true });
      this.render({ force: true }).catch(reject);
    });
  }

  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    const subtitle = document.createElement("h2");
    subtitle.className = "window-subtitle";
    subtitle.textContent = this.step
      ? game.i18n.format("IMPROVED_CHARGEN.Wizard.Subtitle", { subtitle: this.subtitle, ...placeOf(this.step) })
      : this.subtitle;
    frame.querySelector(".window-title").after(subtitle);
    return frame;
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    const nav = this.element.querySelector("nav");
    if (this.canGoBack) addBackButton(nav, nav.firstElementChild, () => this.#goBack());
  }

  async #goBack() {
    this.#result = BACK;
    await this.close();
  }

  /** Close the window and go on to the next step. */
  async finish() {
    this.#result = true;
    await this.close();
  }

  static async #onSubmit() {
    await this.finish();
  }
}
