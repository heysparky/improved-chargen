import { ID } from "./constants.js";

const CLASS = `${ID}-sheet-color`;
/** The red of the system's art, which a player's own color starts from. */
const RED = "#c8202a";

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
      choices: {
        system: "IMPROVED_CHARGEN.Setting.SheetColor.System",
        player: "IMPROVED_CHARGEN.Setting.SheetColor.Player",
        custom: "IMPROVED_CHARGEN.Setting.SheetColor.Custom"
      }
    }),
    onChange: recolorSheets
  });
  game.settings.register(ID, "sheetCustomColor", {
    name: "IMPROVED_CHARGEN.Setting.SheetCustomColor.Name",
    hint: "IMPROVED_CHARGEN.Setting.SheetCustomColor.Hint",
    scope: "user",
    config: true,
    type: new foundry.data.fields.ColorField({ required: true, nullable: false, initial: RED }),
    onChange: recolorSheets
  });
}

/** Color the art on every open character sheet again, after a choice has changed. */
export function recolorSheets() {
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof foundry.applications.sheets.ActorSheetV2) colorSheet(app);
  }
}

/** Color the art at the top of one character sheet, or give it its red back. The rest is in styles/main.css. */
export function colorSheet(sheet) {
  const { element, document: actor } = sheet;
  if (actor.type !== "character" || !element) return;
  const color = chosenColor(actor);
  element.classList.toggle(CLASS, !!color);
  if (!color) return;
  const [r, g, b] = color.rgb;
  element.style.setProperty(`--${CLASS}`, color.css);
  // How light the color is, by the same measure as the luminosity blend in the styles.
  element.style.setProperty(`--${CLASS}-light`, (0.3 * r + 0.59 * g + 0.11 * b).toFixed(3));
}

/** The color this user wants on a character's sheet, or null for the system's red. */
function chosenColor(actor) {
  const { Color } = foundry.utils;
  const choice = game.settings.get(ID, "sheetColor");
  if (choice === "player") return Color.from(playerOf(actor).color);
  if (choice === "custom") return Color.from(game.settings.get(ID, "sheetCustomColor"));
  return null;
}

/** Whose character this is, or the user looking at it if it is nobody's in particular. */
function playerOf(actor) {
  const players = game.users.filter((user) => !user.isGM);
  const assigned = players.find((user) => user.character?.id === actor.id);
  if (assigned) return assigned;
  const owners = players.filter((user) => actor.testUserPermission(user, "OWNER"));
  return owners.length === 1 ? owners[0] : game.user;
}
