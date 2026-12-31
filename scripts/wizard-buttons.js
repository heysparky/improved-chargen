import { ID } from "./constants.js";
import { startWizard } from "./wizard.js";
import { changeSpells } from "./change-spells.js";
import { getSpellLimits } from "./spells.js";
import { isWaiting } from "./new-character.js";

/** The Create Character buttons in Foundry's Actors tab and on a blank character sheet, and the button to change spells on a finished one. */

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

/** Under the favorites, which every tab shows, for whoever may edit a character that has no species, background or class yet. */
export function addSheetButton(sheet, element) {
  element.querySelector(`.${ID}-create`)?.remove();
  const { actor } = sheet;
  if (!sheet.isEditable || actor.pack || actor.isToken) return;
  if (actor.items.some((item) => ["race", "background", "class"].includes(item.type))) return;
  element.querySelector(".sheet-body .sidebar .favorites")?.after(createButton(() => startWizard({ actor })));
}

/** On the Spells tab, for whoever may edit a character whose class chooses spells. Each class's button is beside its card. */
export function addSpellsButton(sheet, element) {
  for (const old of element.querySelectorAll(`.${ID}-change-spells`)) old.replaceWith(...old.querySelectorAll(".card"));
  const { actor } = sheet;
  if (!sheet.isEditable || actor.pack || actor.isToken) return;
  const cards = element.querySelectorAll('.tab[data-tab="spells"] > .top > .spellcasting.card');
  // The sheet draws one card for each of these classes, in this order.
  const classes = Object.values(actor.spellcastingClasses).sort((a, b) => b.system.levels - a.system.levels);
  classes.forEach((cls, index) => {
    const card = cards[index];
    if (!card || !getSpellLimits(actor, cls)) return;
    const text = game.i18n.localize("IMPROVED_CHARGEN.ChangeSpells.Button");
    const button = makeButton("fa-wand-magic-sparkles", text, () => changeSpells(actor, cls));
    button.ariaLabel = game.i18n.format("IMPROVED_CHARGEN.ChangeSpells.ButtonFor", { class: cls.name });
    // Together in one box, so a narrow sheet never puts the button on a line of its own.
    const pair = document.createElement("div");
    pair.className = `${ID}-change-spells`;
    card.replaceWith(pair);
    pair.append(card, button);
  });
}
