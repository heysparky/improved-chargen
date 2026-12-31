import { ID } from "./constants.js";

const CLASS = `${ID}-sheet-color`;
/** Where each user's choice is, on their own user, so that everyone's Foundry can read it. */
const FLAG = "sheetColor";
/** What the custom color is until they pick one. Not red, so that it looks different from the system's. */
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
    onChange: shareSheetColor
  });
  game.settings.register(ID, "sheetCustomColor", {
    name: "IMPROVED_CHARGEN.Setting.SheetCustomColor.Name",
    hint: "IMPROVED_CHARGEN.Setting.SheetCustomColor.Hint",
    scope: "user",
    config: true,
    type: new foundry.data.fields.ColorField({ required: true, nullable: false, initial: FIRST_CUSTOM }),
    onChange: shareSheetColor
  });
}

/**
 * Copy this user's choice to their user, where everyone can read it. The settings are
 * where they choose, and only their own Foundry can be sure to have those.
 */
export async function shareSheetColor() {
  const shared = game.user.getFlag(ID, FLAG);
  if (shared?.reset) {
    // First, because changing the settings comes back here.
    await game.user.setFlag(ID, FLAG, { choice: "system", custom: FIRST_CUSTOM, reset: false });
    await game.settings.set(ID, "sheetColor", "system");
    await game.settings.set(ID, "sheetCustomColor", FIRST_CUSTOM);
    return;
  }
  const { choice, custom } = getSheetColor();
  if (shared ? shared.choice === choice && shared.custom === custom : choice === "system") return;
  await game.user.setFlag(ID, FLAG, { choice, custom });
}

/**
 * A player's color goes with their character, so the next one starts out red. Only their own
 * Foundry can change their settings, so the flag asks it to, at once or at their next login.
 */
export async function forgetColorOf(actor) {
  if (actor.pack || actor.type !== "character") return;
  const isOther = ({ character }) => character && character.id !== actor.id;
  const players = game.users.filter((user) => !user.isGM);
  const owners = players.filter((user) => actor.testUserPermission(user, "OWNER"));
  // The server may already have taken the character off its player.
  const player = players.find((user) => user._source.character === actor.id) ?? (owners.length === 1 ? owners[0] : null);
  if (!player || isOther(player)) return;
  if ((player.getFlag(ID, FLAG)?.choice ?? "system") === "system") return;
  const { activeGM } = game.users;
  if (activeGM ? activeGM.isSelf : player.isSelf) await player.setFlag(ID, FLAG, { choice: "system", reset: true });
}

/** Is this change to a user about their color? */
export const isColorChange = (changes) => !!changes.flags?.[ID] && FLAG in changes.flags[ID];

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
  const user = chooserOf(actor);
  colorElement(element, user ? chosenColor(user.getFlag(ID, FLAG), user) : null);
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

/** This user's saved choice, and their custom color as text. */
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

/** The color that a user's choice gives, or null for the system's red. */
export function chosenColor({ choice, custom } = {}, user) {
  const { Color } = foundry.utils;
  if (choice === "player") return Color.from(user.color);
  // A user's flag can hold anything.
  const color = choice === "custom" ? Color.from(custom) : null;
  return color?.valid ? color : null;
}

/** In Configure Settings, show the box for the custom color only while that is the choice. */
export function toggleCustomSetting(app, element) {
  const choice = element.querySelector(`[name="${ID}.sheetColor"]`);
  const row = element.querySelector(`[name="${ID}.sheetCustomColor"]`)?.closest(".form-group");
  if (!choice || !row) return;
  const toggle = () => row.classList.toggle(`${ID}-unused`, choice.value !== "custom");
  choice.addEventListener("change", toggle);
  toggle();
}

/** Whose choice colors this character's sheet, for everyone: its player's, or a GM's if it belongs to no one player. */
function chooserOf(actor) {
  const players = game.users.filter((user) => !user.isGM);
  const assigned = players.find((user) => user.character?.id === actor.id);
  if (assigned) return assigned;
  const owners = players.filter((user) => actor.testUserPermission(user, "OWNER"));
  if (owners.length === 1) return owners[0];
  // With several GMs, everyone has to pick the same one.
  return game.users.filter((user) => user.isGM && (user.getFlag(ID, FLAG)?.choice ?? "system") !== "system")
    .sort((a, b) => a.id.localeCompare(b.id))[0] ?? null;
}
