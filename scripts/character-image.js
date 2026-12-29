import { ID } from "./constants.js";
import { WizardWindow } from "./wizard-window.js";
import { ImageEditor } from "./image-editor.js";
import {
  IMAGE_TYPES, ImageProblem, MAX_SIZE, MAX_SOURCE_SIZE, copyImage, isAllowed, loadImage, toText
} from "./image-files.js";

/** The picture the finished character will have on the sheet, which is the system's own until the player adds one. */
export const getPortrait = ({ image, actor }) => (
  image ?? actor?.img ?? Actor.implementation.getDefaultArtwork({ type: "character" }).img
);

/**
 * The image step. The player can skip it. A landscape or large image opens in an
 * editor, to choose which part to keep. The image stays in memory, like the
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
      adjust: ImageWindow.#onAdjust,
      cancel: ImageWindow.#onCancel,
      remove: ImageWindow.#onRemove,
      skip: ImageWindow.#onSkip
    }
  };

  static PARTS = {
    manager: { template: `modules/${ID}/templates/character-image.hbs` }
  };

  #wizard;
  /** The editor, while the player is choosing which part of an image to keep. */
  #editor = null;
  /** Why the last file couldn't be used. */
  #problem = "";

  get step() {
    return "image";
  }

  get subtitle() {
    return game.i18n.localize("IMPROVED_CHARGEN.Wizard.Image.Subtitle");
  }

  /** The editor has its own way out. */
  get canGoBack() {
    return !this.#editor;
  }

  async _prepareContext() {
    const { image, crop, preview } = this.#wizard;
    return {
      image, preview,
      editing: !!this.#editor,
      canAdjust: !!crop,
      maxZoom: this.#editor?.maxZoom,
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
    if (this.#editor) this.#showEditor();
    const zone = this.element.querySelector(`.${ID}-image-zone, .${ID}-image-stage`);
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

  #showEditor() {
    const find = (selector) => this.element.querySelector(selector);
    const slider = find(`.${ID}-image-zoom input`);
    const result = find(`.${ID}-image-result`);
    const editor = this.#editor;
    editor.attach(find(`.${ID}-image-stage`), find(`.${ID}-image-frame`), () => {
      slider.value = editor.view.zoom;
      result.textContent = game.i18n.format("IMPROVED_CHARGEN.Wizard.Image.Result", editor.size);
    });
    slider.addEventListener("input", () => editor.zoomTo(Number(slider.value)));
  }

  /** While editing, the window's main button keeps the chosen part instead of leaving the step. */
  async finish() {
    if (!this.#editor) return super.finish();
    const { image, part, size, view } = this.#editor;
    this.#wizard.image = await toText(await copyImage(image, part, size));
    this.#wizard.crop = { image, view };
    this.#editor = null;
    this.#problem = "";
    await this.render();
  }

  /** Take this file, or say why not and keep the image from before. */
  async #use(file) {
    if (!file) return;
    try {
      const image = await loadImage(file);
      const { naturalWidth: width, naturalHeight: height } = image;
      if (Math.max(width, height) > MAX_SOURCE_SIZE) {
        throw new ImageProblem("TooLarge", { width, height, max: MAX_SOURCE_SIZE });
      }
      if (isAllowed(image)) {
        this.#wizard.image = await toText(await copyImage(image));
        this.#wizard.crop = this.#editor = null;
      } else this.#editor = new ImageEditor(image);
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

  static async #onAdjust() {
    const { image, view } = this.#wizard.crop;
    this.#editor = new ImageEditor(image, view);
    this.#problem = "";
    await this.render();
  }

  /** Leave the editor, back to the image from before, if there was one. */
  static async #onCancel() {
    this.#editor = null;
    this.#problem = "";
    await this.render();
  }

  static async #onRemove() {
    this.#wizard.image = this.#wizard.crop = null;
    this.#problem = "";
    await this.render();
  }

  static async #onSkip() {
    await this.finish();
  }
}
