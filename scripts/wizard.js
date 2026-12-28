import { ID } from "./constants.js";
import { AbilityScoresWindow, newScoreState } from "./ability-scores.js";
import { chooseOrigin, addOrigin, changeBackgroundScores } from "./origin-steps.js";
import { SpellsWindow, addSpells, getSpellChoices } from "./spells.js";
import { ScoreTraitsWindow, getTraitRows, writeTraits } from "./score-traits.js";
import { deliverCharacter } from "./new-character.js";

/**
 * The character creation wizard: ability scores, species, background, class,
 * spells, and how the scores show. The character is plain data in memory until
 * the last step, so stopping leaves nothing behind.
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
    name: "",
    // Kept within the GM's range by the scores window.
    level: 1,
    scores: newScoreState(),
    spells: { identifier: null, chosen: new Map() },
    traits: {},
    app: null,
    get options() {
      return options ?? game.settings.get(ID, "wizard");
    }
  };
  try {
    const source = await runSteps(wizard, startingData(wizard));
    if (source) await save(wizard, source);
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
  scoresStep,
  (wizard, source) => originStep(wizard, source, "race", "IMPROVED_CHARGEN.Wizard.Choose.Species"),
  (wizard, source) => originStep(wizard, source, "background", "IMPROVED_CHARGEN.Wizard.Choose.Background"),
  (wizard, source) => originStep(wizard, source, "class", "IMPROVED_CHARGEN.Wizard.Choose.Class"),
  spellsStep,
  traitsStep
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
      // The scores are ours to get right. After that, keep what is done and finish on the sheet.
      if (step === 0) throw error;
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

async function scoresStep(wizard, source) {
  const app = wizard.app = new AbilityScoresWindow(wizard);
  if (!await app.prompt()) return null;
  source.name = wizard.name || wizard.defaultName;
  for (const [key, score] of Object.entries(app.scores)) source.system.abilities[key].value = score;
  return source;
}

async function originStep(wizard, source, type, hint) {
  const onOpen = (app) => { wizard.app = app; };
  // Closing the advancement window goes back to the list, to choose something else.
  for (;;) {
    const uuid = await chooseOrigin(type, game.i18n.localize(hint), onOpen);
    if (!uuid) return null;
    const result = await addOrigin(source, uuid, onOpen, wizard.level);
    if (result) return result;
  }
}

async function spellsStep(wizard, source) {
  const choices = await getSpellChoices(source);
  if (!choices) return SKIPPED;
  const app = wizard.app = new SpellsWindow(wizard, choices);
  if (!await app.prompt()) return null;
  await addSpells(source, choices, app.chosen);
  return source;
}

async function traitsStep(wizard, source) {
  const rows = await getTraitRows(source, wizard.options);
  if (!rows.length) return SKIPPED;
  wizard.app = new ScoreTraitsWindow(wizard, rows);
  if (!await wizard.app.prompt()) return null;
  writeTraits(source, rows, wizard.traits);
  return source;
}

async function save({ actor, preview }, source) {
  if (preview) return ui.notifications.info("IMPROVED_CHARGEN.Wizard.PreviewDone", { localize: true });
  if (!actor) return deliverCharacter(source);
  // The same way the system's advancement window saves.
  const { name, system, items } = source;
  await actor.performBulkUpdate(
    { actor: { name, system }, create: items.filter((item) => !actor.items.has(item._id)) },
    { isAdvancement: true, updateOptions: { diff: false, recursive: false } }
  );
  await actor.sheet.render({ force: true });
}
