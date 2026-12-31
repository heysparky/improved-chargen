import { ID, TEMPLATES } from "./scripts/constants.js";
import { onAbilityScoreFlow, onCompendiumBrowser, onHitPointFlow, onHitPointRoll, onHitPointsRolled, refreshWizard, startWizard } from "./scripts/wizard.js";
import { addActorsTabButton, addSheetButton, addSpellsButton } from "./scripts/wizard-buttons.js";
import { WizardOptions, WizardOptionsWindow } from "./scripts/wizard-options.js";
import { createWaiting, isWaiting } from "./scripts/new-character.js";
import { saveWaitingImage } from "./scripts/image-files.js";
import { isRollChange } from "./scripts/rerolls.js";
import { colorSheet, forgetColorOf, isColorChange, recolorSheets, registerSheetColor, shareSheetColor, toggleCustomSetting } from "./scripts/sheet-color.js";

Hooks.once("init", () => {
  // Now, not when first used: after an update, an open page must not mix old scripts with new templates.
  foundry.applications.handlebars.loadTemplates(TEMPLATES);

  game.settings.registerMenu(ID, "wizardOptions", {
    name: "IMPROVED_CHARGEN.Setting.Name",
    label: "IMPROVED_CHARGEN.Setting.Label",
    hint: "IMPROVED_CHARGEN.Setting.Hint",
    icon: "fa-solid fa-user-gear",
    type: WizardOptionsWindow,
    restricted: true
  });
  game.settings.register(ID, "wizard", {
    scope: "world",
    config: false,
    type: WizardOptions,
    onChange: () => refreshWizard()
  });
  registerSheetColor();

  // For other modules, such as Session Bookends, whose menu can open the wizard.
  game.modules.get(ID).api = {
    /** Open the wizard for this user, or show the one in progress. */
    startWizard: () => startWizard(),
    /** Is this user's finished character still waiting for a GM? */
    isWaiting: () => isWaiting()
  };
});

/** On the active GM's client, do what this user's wizard is waiting for. */
function finishWaiting(user) {
  createWaiting(user);
  saveWaitingImage(user);
}

// Players may have finished characters while no GM was here.
Hooks.once("ready", () => game.users.forEach(finishWaiting));
// Whoever chose a color before everyone could see it.
Hooks.once("ready", shareSheetColor);

Hooks.on("updateUser", (user, changes) => {
  if ("color" in changes || "character" in changes || isColorChange(changes)) recolorSheets();
  if (user.isSelf && isColorChange(changes)) shareSheetColor();
  const wizardChanged = !!changes.flags?.[ID] && !isRollChange(changes.flags[ID]);
  if (wizardChanged) finishWaiting(user);
  if (!user.isSelf || !("character" in changes || "role" in changes || wizardChanged)) return;
  ui.actors.render();
  // The GM's client has just created the character this player was waiting for.
  if (changes.character && isWaiting()) user.character?.sheet.render({ force: true });
});

Hooks.on("deleteActor", forgetColorOf);

// The wizard's buttons, and its changes to the system's background, hit point and spell choices.
Hooks.on("renderActorDirectory", (directory, element) => addActorsTabButton(element));
Hooks.on("renderCharacterActorSheet", addSheetButton);
Hooks.on("renderCharacterActorSheet", addSpellsButton);
Hooks.on("renderCharacterActorSheet", colorSheet);
Hooks.on("renderSettingsConfig", toggleCustomSetting);
Hooks.on("renderAbilityScoreImprovementFlow", onAbilityScoreFlow);
Hooks.on("renderCompendiumBrowser", onCompendiumBrowser);
Hooks.on("renderHitPointsFlow", onHitPointFlow);
Hooks.on("dnd5e.preRollClassHitPoints", onHitPointRoll);
Hooks.on("dnd5e.rollClassHitPoints", onHitPointsRolled);
