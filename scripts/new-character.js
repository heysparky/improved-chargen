import { ID } from "./constants.js";
import { deliverImage, saveImage, warnNotSaved } from "./image-files.js";

/**
 * Turning a finished character into a real one. Players usually may not create
 * actors, so their finished character waits in a flag on their own user until
 * the active GM's client creates it, at once or when a GM next logs in.
 */

const FLAG = "newCharacter";

/** Is this user's finished character still waiting for a GM? */
export const isWaiting = (user = game.user) => !!user.getFlag(ID, FLAG);

/** Give the user the character they made in the wizard, with its image if they added one. */
export async function deliverCharacter({ name, system, items }, image) {
  const data = { name, system, items, image };
  if (Actor.implementation.canUserCreate(game.user)) {
    await createFor(game.user, data, deliverImage);
    return game.user.character?.sheet.render({ force: true });
  }
  // As text, so that Foundry keeps the character exactly as it is.
  await game.user.setFlag(ID, FLAG, JSON.stringify(data));
  if (!game.users.activeGM) ui.notifications.info("IMPROVED_CHARGEN.Wizard.Waiting", { localize: true, permanent: true });
}

/** Create the character. The user owns it, and what kind of actor it is is not theirs to choose. */
async function createFor(user, { name, system, items, image }, addImage) {
  const actor = await Actor.implementation.create({
    name,
    system,
    items,
    type: "character",
    ownership: { [user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER }
  });
  if (!actor) return null;
  // A problem with the image must not cost the player their character.
  if (image) await addImage(actor, image).catch((error) => warnNotSaved(actor, error));
  await user.update({ character: actor.id });
  return actor;
}

const creating = new Set();

/** On the active GM's client, create the character this user is waiting for. */
export async function createWaiting(user) {
  if (!game.users.activeGM?.isSelf || !isWaiting(user) || creating.has(user.id)) return;
  creating.add(user.id);
  try {
    // The GM may have given them a character in the meantime.
    if (user.character || await createFor(user, JSON.parse(user.getFlag(ID, FLAG)), saveImage)) await user.unsetFlag(ID, FLAG);
  } catch (error) {
    // The character stays saved, and is tried again at the GM's next login.
    console.error(`${ID} |`, error);
    ui.notifications.error("IMPROVED_CHARGEN.Wizard.CreateFailed", { format: { player: user.name }, permanent: true });
  } finally {
    creating.delete(user.id);
  }
}
