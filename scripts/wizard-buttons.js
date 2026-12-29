import { ID } from "./constants.js";
import { startWizard } from "./wizard.js";
import { changeSpells } from "./change-spells.js";
import { getSpellLimits } from "./spells.js";
import { isWaiting } from "./new-character.js";

/** The Create Character buttons in Foundry's Actors tab and on a blank character sheet, and Change Spells on a finished one. */

function makeButton(iconClass, text, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  const icon = document.createElement("i");
  icon.className = `fa-solid ${iconClass}`;
  icon.inert = true;
  button.append(icon, ` ${text}`);
  button.addEventListener("click", onClick);
  return button;
}

function createButton(onClick) {
  const button = makeButton("fa-user-plus", game.i18n.localize("IMPROVED_CHARGEN.Wizard.Title"), onClick);
  button.className = `${ID}-create`;
  return button;
}

/** For a player with no character, or a line of text while their new one waits for a GM. */
export function addActorsTabButton(element) {
  element.querySelector(`.${ID}-create`)?.remove();
  if (game.user.isGM || game.user.character) return;
  const header = element.querySelector(".directory-header");
  if (!header) return;
  let entry;
  if (isWaiting()) {
    entry = document.createElement("p");
    entry.className = `${ID}-create`;
    entry.textContent = game.i18n.localize("IMPROVED_CHARGEN.Wizard.WaitingForGM");
  } else entry = createButton(() => startWizard());
  const actions = header.querySelector(".header-actions");
  if (actions) actions.after(entry);
  else header.prepend(entry);
}

/** For whoever may edit a character that has no species, background or class yet. */
export function addSheetButton(sheet, element) {
  element.querySelector(`.${ID}-create`)?.remove();
  const { actor } = sheet;
  if (!sheet.isEditable || actor.pack || actor.isToken) return;
  if (actor.items.some((item) => ["race", "background", "class"].includes(item.type))) return;
  element.querySelector('[data-tab="details"] .pills-lg')?.before(createButton(() => startWizard({ actor })));
}

/** On the Spells tab, for whoever may edit a character whose class chooses spells. One button for each such class. */
export function addSpellsButton(sheet, element) {
  element.querySelector(`.${ID}-change-spells`)?.remove();
  const { actor } = sheet;
  if (!sheet.isEditable || actor.pack || actor.isToken) return;
  const classes = Object.values(actor.spellcastingClasses).filter((cls) => getSpellLimits(actor, cls));
  if (!classes.length) return;
  const row = document.createElement("div");
  row.className = `${ID}-change-spells`;
  row.append(...classes.map((cls) => makeButton(
    "fa-wand-magic-sparkles",
    classes.length > 1
      ? game.i18n.format("IMPROVED_CHARGEN.ChangeSpells.ButtonFor", { class: cls.name })
      : game.i18n.localize("IMPROVED_CHARGEN.ChangeSpells.Button"),
    () => changeSpells(actor, cls)
  )));
  element.querySelector('.tab[data-tab="spells"] > .top')?.after(row);
}
