import { ID } from "./constants.js";

/**
 * Checking a character's image and saving it on the server. Players usually may
 * not upload files, so their image waits in a flag on their own user, by itself
 * or inside their finished character, until the active GM's client saves it.
 * Nothing here changes anyone's permissions.
 */

const FLAG = "newImage";

/** The longest an image's width or height can be, in pixels. */
export const MAX_SIZE = 1024;

/** The longest width or height the editor accepts. Browsers struggle with more. */
export const MAX_SOURCE_SIZE = 16384;

/** The kinds of image a player can choose. */
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

/** Far more text than an image of the largest size needs. */
const MAX_LENGTH = 8_000_000;

/** An image that can't be used, with a message for the user that says why. */
export class ImageProblem extends Error {
  constructor(key, data = {}) {
    super(game.i18n.format(`IMPROVED_CHARGEN.Wizard.Image.${key}`, data));
  }
}

/** Read an image file. */
export async function loadImage(blob) {
  if (!IMAGE_TYPES.includes(blob.type)) throw new ImageProblem("WrongType");
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new ImageProblem("Unreadable"));
      image.src = url;
    });
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Can this image be used as it is? */
export function isAllowed({ naturalWidth: width, naturalHeight: height }) {
  return width <= height && height <= MAX_SIZE;
}

/**
 * Draw a fresh copy of an image, or of a part of it. The copy is only a picture:
 * a photo's location and anything else inside the original file stay behind.
 * @param {HTMLImageElement} image
 * @param {object} [part]  Which part to copy, in the image's pixels. All of it by default.
 * @param {object} [size]  The width and height of the copy. The same as the part by default.
 * @returns {Promise<Blob>}  WebP, or PNG from browsers that can't make WebP.
 */
export async function copyImage(image, part, size) {
  part ??= { x: 0, y: 0, width: image.naturalWidth, height: image.naturalHeight };
  const { width, height } = size ?? part;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, part.x, part.y, part.width, part.height, 0, 0, width, height);
  const copy = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.9));
  if (!copy) throw new ImageProblem("Unreadable");
  return copy;
}

/** The image as text, which can wait in a flag. */
export function toText(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function fromText(text) {
  const [, type, data] = (typeof text === "string" && text.length <= MAX_LENGTH
    && text.match(/^data:(image\/(?:webp|png));base64,(.+)$/)) || [];
  if (!data) throw new ImageProblem("Unreadable");
  return new Blob([Uint8Array.from(atob(data), (character) => character.charCodeAt(0))], { type });
}

/**
 * Save the image on the server and give it to the character. The text can come
 * from a player's client, so everything about it is checked and drawn again
 * here. Each character has one file, so nobody can fill the server with images.
 */
export async function saveImage(actor, text) {
  const image = await loadImage(fromText(text));
  // Before drawing, because drawing a huge image could freeze the browser.
  if (!isAllowed(image)) throw new Error(`An image of ${image.naturalWidth} × ${image.naturalHeight} is not allowed`);
  const copy = await copyImage(image);
  const { FilePicker } = foundry.applications.apps;
  const folder = await makeFolder(FilePicker.implementation);
  const file = new File([copy], `${actor.id}.${copy.type.split("/")[1]}`, { type: copy.type });
  const { path } = await FilePicker.implementation.upload("data", folder, file, {}, { notify: false }) || {};
  if (!path) throw new Error(`The server did not save ${file.name}`);
  // Only the portrait. The token picture stays as it was, also if Foundry copies a new portrait to it.
  const { src } = actor.toObject().prototypeToken.texture;
  const token = { "prototypeToken.texture.src": src };
  await actor.update({ img: path, ...token });
  if (actor.toObject().prototypeToken.texture.src !== src) await actor.update(token);
}

/** The world's own folder for these images, made when it is first needed. */
async function makeFolder(picker) {
  let folder = `worlds/${game.world.id}`;
  for (const name of ["assets", ID]) {
    folder += `/${name}`;
    try {
      await picker.browse("data", folder);
    } catch {
      // Someone who can upload but not browse gets here too. For them the folder may exist, which is fine.
      await picker.createDirectory("data", folder).catch(() => {});
    }
  }
  return folder;
}

/** Tell this user that the character has no image, and what to do about it. */
export function warnNotSaved(actor, error) {
  console.error(`${ID} |`, error);
  ui.notifications.error("IMPROVED_CHARGEN.Wizard.Image.NotSaved", { format: { name: actor.name }, permanent: true });
}

/** Give the image to a character this user owns, through the GM if they can't upload files. */
export async function deliverImage(actor, text) {
  try {
    if (game.user.hasPermission("FILES_UPLOAD")) return await saveImage(actor, text);
    await game.user.setFlag(ID, FLAG, JSON.stringify({ actorId: actor.id, image: text }));
    if (!game.users.activeGM) ui.notifications.info("IMPROVED_CHARGEN.Wizard.Image.Waiting", { localize: true, permanent: true });
  } catch (error) {
    // The character itself is already saved.
    warnNotSaved(actor, error);
  }
}

const saving = new Set();

/** On the active GM's client, save the image this user is waiting for. */
export async function saveWaitingImage(user) {
  const waiting = user.getFlag(ID, FLAG);
  if (!game.users.activeGM?.isSelf || !waiting || saving.has(user.id)) return;
  saving.add(user.id);
  let actor;
  try {
    const { actorId, image } = JSON.parse(waiting);
    actor = game.actors.get(actorId);
    // Only for their own character.
    if (actor?.type === "character" && actor.testUserPermission(user, "OWNER")) await saveImage(actor, image);
  } catch (error) {
    warnNotSaved(actor ?? user, error);
  } finally {
    // Also after a failure, because the same image would only fail again.
    await user.unsetFlag(ID, FLAG);
    saving.delete(user.id);
  }
}
