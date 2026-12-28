import { ID } from "./constants.js";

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

  #finished = false;

  /** The line under the title. */
  get subtitle() {
    return "";
  }

  /** Show the window. Resolves to true when the user finishes it, or false if they close it. */
  prompt() {
    return new Promise((resolve, reject) => {
      this.addEventListener("close", () => resolve(this.#finished), { once: true });
      this.render({ force: true }).catch(reject);
    });
  }

  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    const subtitle = document.createElement("h2");
    subtitle.className = "window-subtitle";
    subtitle.textContent = this.subtitle;
    frame.querySelector(".window-title").after(subtitle);
    return frame;
  }

  /** Close the window and go on to the next step. */
  async finish() {
    this.#finished = true;
    await this.close();
  }

  static async #onSubmit() {
    await this.finish();
  }
}
