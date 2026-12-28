import { ID } from "./constants.js";
import { WizardWindow } from "./wizard-window.js";
import { IMAGE_TYPES, ImageProblem, MAX_SIZE, copyImage, toText } from "./image-files.js";

/**
 * The image step. The player can skip it. The image stays in memory, like the
 * rest of the character, and is saved on the server only with the character.
 */
export class ImageWindow extends WizardWindow {
  constructor(wizard, options) {
    super(options);
    this.#wizard = wizard;
  }

  static DEFAULT_OPTIONS = {
    id: `${ID}-image`,
    actions: {
      choose: ImageWindow.#onChoose,
      remove: ImageWindow.#onRemove,
      skip: ImageWindow.#onSkip
    }
  };

  static PARTS = {
    manager: { template: `modules/${ID}/templates/character-image.hbs` }
  };

  #wizard;
  /** Why the last file couldn't be used. */
  #problem = "";

  get subtitle() {
    return game.i18n.localize("IMPROVED_CHARGEN.Wizard.Image.Subtitle");
  }

  async _prepareContext() {
    const { image, nameLater, preview } = this.#wizard;
    return {
      image, nameLater, preview,
      problem: this.#problem,
      types: IMAGE_TYPES.join(","),
      sizeRule: game.i18n.format("IMPROVED_CHARGEN.Wizard.Image.SizeRule", { max: MAX_SIZE })
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const input = this.element.querySelector('input[type="file"]');
    input.addEventListener("change", (event) => {
      // The wizard's form has nothing to do with the file.
      event.stopPropagation();
      this.#use(input.files[0]);
    });
    const zone = this.element.querySelector(`.${ID}-image-zone`);
    zone.addEventListener("dragover", (event) => {
      event.preventDefault();
      zone.classList.add("dragover");
    });
    zone.addEventListener("dragleave", () => zone.classList.remove("dragover"));
    zone.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      zone.classList.remove("dragover");
      // Dragging a picture out of a web page can bring a link instead of a file.
      const [file] = event.dataTransfer.files;
      if (file) this.#use(file);
      else this.#showProblem(new ImageProblem("NoFile"));
    });
  }

  /** Take this file, or say why not and keep the image from before. */
  async #use(file) {
    if (!file) return;
    try {
      this.#wizard.image = await toText(await copyImage(file));
      this.#problem = "";
    } catch (error) {
      if (!(error instanceof ImageProblem)) throw error;
      return this.#showProblem(error);
    }
    await this.render();
  }

  async #showProblem(problem) {
    this.#problem = problem.message;
    await this.render();
  }

  static #onChoose() {
    this.element.querySelector('input[type="file"]').click();
  }

  static async #onRemove() {
    this.#wizard.image = null;
    this.#problem = "";
    await this.render();
  }

  static async #onSkip() {
    await this.finish();
  }
}
