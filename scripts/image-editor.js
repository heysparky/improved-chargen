import { MAX_SIZE } from "./image-files.js";

/**
 * Choosing which part of an image to keep. The frame is square for a landscape
 * image. For a square or portrait one it has the image's own shape, so that all
 * of it fits. The image can't be moved or shrunk to leave part of the frame empty.
 */

/** How far one press of an arrow key moves the image, as a part of the frame. */
const KEY_STEP = 0.05;
const KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

export class ImageEditor {
  /**
   * @param {HTMLImageElement} image
   * @param {object} [view]  Where the user left off, from an earlier editor's view.
   */
  constructor(image, view) {
    this.image = image;
    const { naturalWidth: width, naturalHeight: height } = image;
    /** The part of the image in the frame when zoomed all the way out, in the image's pixels. */
    this.#base = { width: Math.min(width, height), height };
    // Close enough for a face in a big picture, without ending in a few blurry pixels.
    this.maxZoom = clamp(this.#base.width / 256, 2, 10);
    /** The zoom, and the point of the image in the middle of the frame. */
    this.view = view ? { ...view } : { zoom: 1, x: width / 2, y: height / 2 };
  }

  #base;
  #stage;
  #frame;
  #onChange;
  /** The fingers or mouse button now holding the image, and where they are. */
  #pointers = new Map();

  /** The width and height of the result, never more than the largest size and never enlarged. */
  get size() {
    const { width, height } = this.#part;
    const scale = Math.min(1, MAX_SIZE / height);
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  }

  /** The part of the image in the frame. */
  get part() {
    const { width, height } = this.#part;
    return { x: this.view.x - (width / 2), y: this.view.y - (height / 2), width, height };
  }

  get #part() {
    return { width: this.#base.width / this.view.zoom, height: this.#base.height / this.view.zoom };
  }

  /** How many pixels on screen one pixel of the image takes. */
  get #scale() {
    return this.#frame.offsetHeight / this.#part.height;
  }

  /** Show the image in this element, which has the frame inside it, and let the user move it. */
  attach(stage, frame, onChange) {
    this.#stage = stage;
    this.#frame = frame;
    this.#onChange = onChange;
    this.#pointers.clear();
    this.image.alt = "";
    this.image.draggable = false;
    frame.style.aspectRatio = `${this.#base.width} / ${this.#base.height}`;
    stage.prepend(this.image);
    stage.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      stage.setPointerCapture(event.pointerId);
      this.#pointers.set(event.pointerId, this.#locate(event));
    });
    stage.addEventListener("pointermove", (event) => this.#onMove(event));
    for (const type of ["pointerup", "pointercancel"]) {
      stage.addEventListener(type, (event) => this.#pointers.delete(event.pointerId));
    }
    stage.addEventListener("wheel", (event) => {
      event.preventDefault();
      event.stopPropagation();
      // Some mice count in lines instead of pixels.
      const distance = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 30 : 1);
      this.zoomTo(this.view.zoom * Math.exp(-distance / 500), this.#locate(event));
    }, { passive: false });
    stage.addEventListener("keydown", (event) => {
      const direction = KEYS[event.key];
      if (!direction) return;
      event.preventDefault();
      // Foundry would move the scene behind the window.
      event.stopPropagation();
      const step = this.#frame.offsetHeight * KEY_STEP;
      this.#moveBy(-direction[0] * step, -direction[1] * step);
    });
    this.#draw();
  }

  /** Zoom while keeping this point of the screen, counted from the middle of the frame, where it is. */
  zoomTo(zoom, { x, y } = { x: 0, y: 0 }) {
    const before = this.#scale;
    this.view.zoom = clamp(zoom, 1, this.maxZoom);
    const after = this.#scale;
    this.view.x += (x / before) - (x / after);
    this.view.y += (y / before) - (y / after);
    this.#draw();
  }

  #moveBy(x, y) {
    this.view.x -= x / this.#scale;
    this.view.y -= y / this.#scale;
    this.#draw();
  }

  /** One finger or the mouse moves the image. Two also zoom it. */
  #onMove(event) {
    if (!this.#pointers.has(event.pointerId)) return;
    const measure = () => {
      const [a, b = a] = [...this.#pointers.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    const before = measure();
    this.#pointers.set(event.pointerId, this.#locate(event));
    const after = measure();
    this.#moveBy(after.x - before.x, after.y - before.y);
    if (before.spread && after.spread) this.zoomTo(this.view.zoom * after.spread / before.spread, after);
  }

  /** Where this happened, counted from the middle of the frame. */
  #locate({ clientX, clientY }) {
    const box = this.#frame.getBoundingClientRect();
    // Foundry can show its windows scaled.
    const ratio = this.#frame.offsetHeight / box.height;
    return {
      x: (clientX - box.x - (box.width / 2)) * ratio,
      y: (clientY - box.y - (box.height / 2)) * ratio
    };
  }

  #draw() {
    const { naturalWidth, naturalHeight, style } = this.image;
    const { width, height } = this.#part;
    // The frame always stays full.
    this.view.x = clamp(this.view.x, width / 2, naturalWidth - (width / 2));
    this.view.y = clamp(this.view.y, height / 2, naturalHeight - (height / 2));
    const scale = this.#scale;
    style.width = `${naturalWidth * scale}px`;
    style.height = `${naturalHeight * scale}px`;
    style.left = `${(this.#stage.clientWidth / 2) - (this.view.x * scale)}px`;
    style.top = `${(this.#stage.clientHeight / 2) - (this.view.y * scale)}px`;
    this.#onChange();
  }
}
