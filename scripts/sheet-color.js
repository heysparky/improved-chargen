import { ID } from "./constants.js";

const CLASS = `${ID}-sheet-color`;
/** What a user's own color is until they pick one. Not red, so that it looks different from the system's. */
const FIRST_CUSTOM = "#8a4fd0";

/** What a user can choose, in the order they see it. */
export const COLOR_CHOICES = {
  system: "IMPROVED_CHARGEN.Setting.SheetColor.System",
  player: "IMPROVED_CHARGEN.Setting.SheetColor.Player",
  custom: "IMPROVED_CHARGEN.Setting.SheetColor.Custom"
};

export function registerSheetColor() {
  game.settings.register(ID, "sheetColor", {
    name: "IMPROVED_CHARGEN.Setting.SheetColor.Name",
    hint: "IMPROVED_CHARGEN.Setting.SheetColor.Hint",
    scope: "user",
    config: true,
    type: new foundry.data.fields.StringField({
      required: true,
      blank: false,
      initial: "system",
      choices: COLOR_CHOICES
    }),
    onChange: recolorSheets
  });
  game.settings.register(ID, "sheetCustomColor", {
    name: "IMPROVED_CHARGEN.Setting.SheetCustomColor.Name",
    hint: "IMPROVED_CHARGEN.Setting.SheetCustomColor.Hint",
    scope: "user",
    config: true,
    type: new foundry.data.fields.ColorField({ required: true, nullable: false, initial: FIRST_CUSTOM }),
    onChange: recolorSheets
  });
}

/** Color the art and headings on every open character sheet again, after a choice has changed. */
export function recolorSheets() {
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof foundry.applications.sheets.ActorSheetV2) colorSheet(app);
  }
}

/** Color the art and headings of one character sheet, or give it its red back. The rest is in styles/main.css. */
export function colorSheet(sheet) {
  const { element, document: actor } = sheet;
  if (actor.type !== "character" || !element) return;
  colorElement(element, chosenColor(getSheetColor(), playerOf(actor)));
}

/** Put a color on a sheet's outer element, or take it off. */
export function colorElement(element, color) {
  element.classList.toggle(CLASS, !!color);
  if (!color) return;
  const [r, g, b] = color.rgb;
  element.style.setProperty(`--${CLASS}`, color.css);
  // How light the color is, by the same measure as the luminosity blend in the styles.
  element.style.setProperty(`--${CLASS}-light`, (0.3 * r + 0.59 * g + 0.11 * b).toFixed(3));
}

/** This user's saved choice, and their own color as text. */
export function getSheetColor() {
  const { Color } = foundry.utils;
  return {
    choice: game.settings.get(ID, "sheetColor"),
    custom: Color.from(game.settings.get(ID, "sheetCustomColor")).css
  };
}

export async function saveSheetColor({ choice, custom }) {
  await game.settings.set(ID, "sheetCustomColor", custom);
  await game.settings.set(ID, "sheetColor", choice);
}

/** The color that a choice gives a player's sheet, or null for the system's red. */
export function chosenColor({ choice, custom }, player) {
  const { Color } = foundry.utils;
  if (choice === "player") return Color.from(player.color);
  if (choice === "custom") return Color.from(custom);
  return null;
}

/** In Configure Settings, show the box for the user's own color only while that is the choice. */
export function toggleCustomSetting(app, element) {
  const choice = element.querySelector(`[name="${ID}.sheetColor"]`);
  const row = element.querySelector(`[name="${ID}.sheetCustomColor"]`)?.closest(".form-group");
  if (!choice || !row) return;
  const toggle = () => row.classList.toggle(`${ID}-unused`, choice.value !== "custom");
  choice.addEventListener("change", toggle);
  toggle();
}

/** Whose character this is, or the user looking at it if it is nobody's in particular. */
function playerOf(actor) {
  const players = game.users.filter((user) => !user.isGM);
  const assigned = players.find((user) => user.character?.id === actor.id);
  if (assigned) return assigned;
  const owners = players.filter((user) => actor.testUserPermission(user, "OWNER"));
  return owners.length === 1 ? owners[0] : game.user;
}
