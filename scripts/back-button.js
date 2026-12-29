/** What a step returns when the user goes back to the one before. */
export const BACK = Symbol("back");

/**
 * Put a Back button in a window's row of buttons, unless it is there already.
 * The system's own windows get one too, so every step has it in the same place.
 * @param {HTMLElement} row
 * @param {HTMLElement} next     The button it goes in front of.
 * @param {Function} onClick
 */
export function addBackButton(row, next, onClick) {
  if (!row || row.querySelector('[name="back"]')) return;
  const button = document.createElement("button");
  button.type = "button";
  button.name = "back";
  const icon = document.createElement("i");
  icon.className = "fas fa-angle-double-left";
  icon.inert = true;
  button.append(icon, ` ${game.i18n.localize("IMPROVED_CHARGEN.Wizard.Back")}`);
  button.addEventListener("click", onClick);
  row.insertBefore(button, next);
}
