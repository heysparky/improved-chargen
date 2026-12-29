import { ID, MAX_LEVEL } from "./constants.js";
import { NameWindow } from "./name.js";
import { AbilityScoresWindow, newScoreState } from "./ability-scores.js";
import { chooseOrigin, addOrigin, changeBackgroundScores } from "./origin-steps.js";
import { ClassesWindow, describeNeeds, findUnmet, getScores } from "./classes.js";
import { SpellsWindow, addSpells, getSpellChoices } from "./spells.js";
import { ImageWindow } from "./character-image.js";
import { deliverCharacter } from "./new-character.js";
import { deliverImage } from "./image-files.js";
import { forgetRolls, restoreRolls } from "./rerolls.js";

/**
 * The character creation wizard: name, ability scores, species, background,
 * classes, spells and an image, then the name again if the player left it for
 * later. The character is plain data in memory until the last step, so stopping
 * leaves nothing behind but the ability score rolls.
 */

/** The wizard in progress, if any. Only one runs at a time. */
let current = null;

/** Redraw the scores window, after the GM changes the options. */
export function refreshWizard() {
  if (current?.app instanceof AbilityScoresWindow && current.app.rendered) current.app.render();
}

/** Called when the system draws an ability score step in its advancement window. */
export function onAbilityScoreFlow(flow, element) {
  if (current && flow.manager === current.app) changeBackgroundScores(flow, element, current.options);
}

/** Called before hit points are rolled for a level. Rolls in a preview stay out of chat. */
export function onHitPointRoll(actor, item, config) {
  if (current?.preview && actor === current.app?.clone) config.chatMessage = false;
}

/**
 * Start the wizard.
 * @param {object} [options]
 * @param {Actor} [options.actor]            A blank character to fill in. Without it, a new one is made.
 * @param {boolean} [options.preview]        Try it without rolling in chat or saving anything.
 * @param {WizardOptions} [options.options]  Options to preview before they are saved.
 */
export async function startWizard({ actor = null, preview = false, options = null } = {}) {
  if (current) return showCurrent();
  const defaultName = actor?.name ?? game.i18n.format("IMPROVED_CHARGEN.Wizard.NewName", { player: game.user.name });
  const wizard = current = {
    actor,
    preview,
    defaultName,
    // A character that already exists has a name, to keep or change.
    name: actor?.name ?? "",
    // Did the player choose to come back to the name at the end?
    nameLater: false,
    // Kept within the GM's range by the scores window.
    level: 1,
    scores: newScoreState(),
    // The chosen spells of each class, by its identifier.
    spells: new Map(),
    // The character's image as text, if the player adds one.
    image: null,
    // The original and the chosen part, if that image came from the editor.
    crop: null,
    app: null,
    get options() {
      return options ?? game.settings.get(ID, "wizard");
    }
  };
  try {
    restoreRolls(wizard);
    const source = await runSteps(wizard, startingData(wizard));
    if (source) {
      await save(wizard, source);
      // The next character gets rolls of its own.
      if (!preview) await forgetRolls();
    }
  } catch (error) {
    console.error(`${ID} |`, error);
    ui.notifications.error("IMPROVED_CHARGEN.Wizard.Failed", { localize: true });
  } finally {
    current = null;
  }
}

/** Someone started a second wizard, so show them the one in progress. */
async function showCurrent() {
  const { app } = current;
  if (!app?.rendered) return ui.notifications.info("IMPROVED_CHARGEN.Wizard.StillOpening", { localize: true });
  if (app.minimized) await app.maximize();
  app.bringToFront();
}

/** The character before the first step, as plain data. */
function startingData({ actor, defaultName }) {
  return (actor ?? new Actor.implementation({
    _id: foundry.utils.randomID(),
    name: defaultName,
    type: "character",
    ownership: { [game.user.id]: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER }
  })).toObject();
}

/** What a step returns when this character has nothing to choose in it. */
const SKIPPED = Symbol("skipped");

// Each step returns the character's new data, SKIPPED, or null if the user closed its window.
const STEPS = [
  nameStep,
  scoresStep,
  (wizard, source) => originStep(wizard, source, "race", "IMPROVED_CHARGEN.Wizard.Choose.Species"),
  (wizard, source) => originStep(wizard, source, "background", "IMPROVED_CHARGEN.Wizard.Choose.Background"),
  classStep,
  // One for each class that casts spells. A character has at most as many classes as levels.
  ...Array.from({ length: MAX_LEVEL }, (_, index) => (wizard, source) => spellsStep(wizard, source, index)),
  imageStep,
  (wizard, source) => (wizard.nameLater ? nameStep(wizard, source, true) : SKIPPED)
];

/** Go through the steps. Resolves to the finished character, or null if the user stopped. */
async function runSteps(wizard, start) {
  // What the character was before each step, so that a step can be done again.
  const before = [start];
  const skipped = new Set();
  for (let step = 0; step < STEPS.length;) {
    let result;
    try {
      result = await STEPS[step](wizard, foundry.utils.deepClone(before[step]));
    } catch (error) {
      // Without scores there is nothing to keep. After that, keep what is done and finish on the sheet.
      if (step <= STEPS.indexOf(scoresStep)) throw error;
      console.error(`${ID} |`, error);
      ui.notifications.warn("IMPROVED_CHARGEN.Wizard.FinishOnSheet", { localize: true, permanent: true });
      return before[step];
    }
    if (result === SKIPPED) {
      skipped.add(step);
      before[step + 1] = before[step];
      step++;
    } else if (result) {
      skipped.delete(step);
      before[++step] = result;
    } else {
      const answer = await askToStop(wizard, step);
      if (answer === "stop") return null;
      // A skipped step would only send the user forward again.
      if (answer === "back") do step--; while (skipped.has(step));
    }
  }
  return before[STEPS.length];
}

async function askToStop(wizard, step) {
  const buttons = [
    { action: "continue", label: "IMPROVED_CHARGEN.Wizard.Stop.Continue", icon: "fa-solid fa-chevron-right", default: true },
    { action: "stop", label: "IMPROVED_CHARGEN.Wizard.Stop.Stop", icon: "fa-solid fa-xmark" }
  ];
  if (step > 0) buttons.splice(1, 0, { action: "back", label: "IMPROVED_CHARGEN.Wizard.Stop.Back", icon: "fa-solid fa-chevron-left" });
  // Foundry accepts only a div here.
  const content = document.createElement("div");
  content.textContent = game.i18n.localize("IMPROVED_CHARGEN.Wizard.Stop.Question");
  return foundry.applications.api.DialogV2.wait({
    window: { title: "IMPROVED_CHARGEN.Wizard.Title" },
    content,
    buttons,
    rejectClose: false,
    render: (event, dialog) => { wizard.app = dialog; }
  });
}

async function nameStep(wizard, source, last = false) {
  const app = wizard.app = new NameWindow(wizard, { last });
  if (!await app.prompt()) return null;
  if (!last) wizard.nameLater = app.later;
  source.name = wizard.name || wizard.defaultName;
  return source;
}

async function scoresStep(wizard, source) {
  const app = wizard.app = new AbilityScoresWindow(wizard);
  if (!await app.prompt()) return null;
  for (const [key, score] of Object.entries(app.scores)) source.system.abilities[key].value = score;
  return source;
}

async function originStep(wizard, source, type, hint) {
  const onOpen = (app) => { wizard.app = app; };
  // Closing the advancement window goes back to the list, to choose something else.
  for (;;) {
    const uuid = await chooseOrigin(type, game.i18n.localize(hint), onOpen);
    if (!uuid) return null;
    const result = await addOrigin(source, uuid, onOpen);
    if (result) return result;
  }
}

/** Choose a class and, if the GM allows it, more classes to share the character's levels. */
async function classStep(wizard, source) {
  const onOpen = (app) => { wizard.app = app; };
  const choose = async (hint, others = []) => {
    const uuid = await chooseOrigin("class", game.i18n.localize(hint), onOpen, others.map(({ cls }) => cls.identifier));
    return uuid && fromUuid(uuid);
  };
  const canSplit = wizard.level > 1 && wizard.options.multiclass;
  // Closing a window goes back to the one before it.
  for (;;) {
    const cls = await choose("IMPROVED_CHARGEN.Wizard.Choose.Class");
    if (!cls) return null;
    const classes = [{ cls, levels: wizard.level }];
    do {
      if (canSplit && !await splitLevels(wizard, source, classes, choose)) break;
      const result = await addClasses(wizard, source, classes, onOpen);
      if (result) return result;
    } while (canSplit);
  }
}

/** Let the player divide the levels between classes. Resolves to false if they close the window. */
async function splitLevels(wizard, source, classes, choose) {
  const scores = getScores(source);
  for (;;) {
    const app = wizard.app = new ClassesWindow(wizard, classes, scores);
    if (!await app.prompt()) return false;
    const index = app.choosing;
    if (index === null) return true;
    const cls = await choose("IMPROVED_CHARGEN.Wizard.Choose.AnotherClass", classes.filter((entry, i) => i !== index));
    if (!cls) continue;
    if (classes[index]) classes[index].cls = cls;
    else {
      classes[0].levels--;
      classes.push({ cls, levels: 1 });
    }
  }
}

/** Add the classes in order, each with all of its levels. Null if the player stopped, or can't have one of them after all. */
async function addClasses(wizard, source, classes, onOpen) {
  let result = source;
  for (const [index, { cls, levels }] of classes.entries()) {
    // The window lets a class through if an increase from an earlier one could be enough, so look at what was chosen.
    const unmet = index > 0 && findUnmet(classes.slice(0, index + 1), getScores(result));
    if (unmet) {
      ui.notifications.warn("IMPROVED_CHARGEN.Wizard.Classes.NotMet", {
        format: { class: unmet.name, needs: describeNeeds(unmet) }
      });
      return null;
    }
    // Above level 1, all the steps would be dozens of pages.
    result = await addOrigin(result, cls.uuid, onOpen, { levels, onlyChoices: wizard.level > 1 });
    if (!result) return null;
  }
  return result;
}

async function spellsStep(wizard, source, index) {
  // Most of these steps are for classes the character doesn't have.
  if (source.items.filter((item) => item.type === "class").length <= index) return SKIPPED;
  const actor = new Actor.implementation(source);
  const cls = Object.values(actor.spellcastingClasses)[index];
  const choices = cls && await getSpellChoices(actor, cls);
  if (!choices) return SKIPPED;
  const app = wizard.app = new SpellsWindow(wizard, choices);
  if (!await app.prompt()) return null;
  await addSpells(source, choices, app.chosen);
  return source;
}

async function imageStep(wizard, source) {
  const app = wizard.app = new ImageWindow(wizard);
  return await app.prompt() ? source : null;
}

async function save({ actor, preview, image }, source) {
  if (preview) return ui.notifications.info("IMPROVED_CHARGEN.Wizard.PreviewDone", { localize: true });
  if (!actor) return deliverCharacter(source, image);
  // The same way the system's advancement window saves.
  const { name, system, items } = source;
  await actor.performBulkUpdate(
    { actor: { name, system }, create: items.filter((item) => !actor.items.has(item._id)) },
    { isAdvancement: true, updateOptions: { diff: false, recursive: false } }
  );
  if (image) await deliverImage(actor, image);
  await actor.sheet.render({ force: true });
}
