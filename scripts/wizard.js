import { ID, MAX_LEVEL, placeOf } from "./constants.js";
import { BACK } from "./back-button.js";
import { NameWindow } from "./name.js";
import { AbilityScoresWindow, newScoreState } from "./ability-scores.js";
import { chooseOrigin, addOrigin, changeBackgroundScores, limitSpellPicks } from "./origin-steps.js";
import { ClassesWindow, describeNeeds, findUnmet, getScores, shareLevels } from "./classes.js";
import { SpellsWindow, addSpells, getSpellChoices } from "./spells.js";
import { EquipmentWindow, addEquipment, getEquipmentChoices } from "./equipment.js";
import { ShopWindow, addPurchases, getOffers, getSellable } from "./shop.js";
import { ImageWindow } from "./character-image.js";
import { ColorWindow } from "./color-step.js";
import { ReviewWindow } from "./review.js";
import { deliverCharacter } from "./new-character.js";
import { deliverImage } from "./image-files.js";
import { forgetRolls, isBound, rememberOtherRolls, restoreRolls } from "./rerolls.js";
import { getSheetColor, saveSheetColor } from "./sheet-color.js";

/**
 * The character creation wizard: name, ability scores, species, background,
 * classes, spells, equipment, a shop, an image and the color of the sheet's art, then the name again
 * if the player left it for later, and a last look at everything. The character is plain data in memory
 * until then, so stopping leaves nothing behind but what the player rolled.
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

/** Called when the system draws a compendium list, such as the one for a feat's spells. */
export function onCompendiumBrowser(browser, element, context, options) {
  if (current && options.isFirstRender) limitSpellPicks(browser);
}

/** The class level that hit points are being chosen for, as a key for its roll. */
const hitPointKey = ({ advancement, level }) => `${advancement.item.identifier}.${level}`;

/** Called when the system draws a hit point step. A player rolls once for each level, so afterwards the die is off. */
export function onHitPointFlow(flow, element) {
  if (!current || flow.manager !== current.app) return;
  const total = current.hitPoints.get(hitPointKey(flow));
  const button = element.querySelector('[data-action="rollHitPoints"]');
  // With another number in the box, the die still works, and brings the roll back.
  if (!button || total === undefined || flow.advancement.value[flow.level] !== total) return;
  button.disabled = true;
  button.dataset.tooltip = game.i18n.format("IMPROVED_CHARGEN.Wizard.HitPointsRolled", { total });
}

/** Called before hit points are rolled for a level. Rolls in a preview stay out of chat. */
export function onHitPointRoll(actor, item, config) {
  if (!current || actor !== current.app?.clone) return;
  if (current.preview) config.chatMessage = false;
  const { flow } = current.app.step;
  const total = current.hitPoints.get(hitPointKey(flow));
  // Until the window is drawn again, so a double click makes only one roll.
  const button = flow.element?.querySelector('[data-action="rollHitPoints"]');
  if (button) button.disabled = true;
  if (total === undefined) return;
  // This level was rolled before, so the same number comes back, and chat has it already.
  config.formula = String(total);
  config.chatMessage = false;
}

/** Called after hit points are rolled for a level. */
export function onHitPointsRolled(actor, roll) {
  if (!current || actor !== current.app?.clone || !isBound(current)) return;
  const key = hitPointKey(current.app.step.flow);
  if (current.hitPoints.has(key)) return;
  current.hitPoints.set(key, roll.total);
  rememberOtherRolls(current);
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
    // The scores the player last left that step with, and what species and background then added to them.
    baseScores: null,
    raises: null,
    // What the player chose in the system's windows, so that going back loses none of it: the species
    // and background, each class with its levels, and the choices that came with every one of them.
    chosen: {},
    classes: [],
    kept: new Map(),
    // The chosen spells of each class, by its identifier.
    spells: new Map(),
    // The equipment chosen for each class and background, by its UUID, and any gold rolled instead.
    equipment: new Map(),
    gold: new Map(),
    // The hit points rolled for each level of a class.
    hitPoints: new Map(),
    // What the player could still have chosen in the spells steps, and the class's name, by its identifier.
    spellsLeft: new Map(),
    // What the player jumped to from the last look, until they are back there, and what no longer fits since then.
    jump: null,
    lost: [],
    // What the player buys: how many of each item, by its UUID.
    purchases: new Map(),
    // What the player sells of their starting equipment, in the same way.
    sales: new Map(),
    // The character's image as text, if the player adds one.
    image: null,
    // The original and the chosen part, if that image came from the editor.
    crop: null,
    // The color of the sheet's art, which is a setting of this user's and not part of the character.
    color: getSheetColor(),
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
      if (!preview) {
        await forgetRolls();
        await saveSheetColor(wizard.color);
      }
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
/** What the last look returns when the player jumps to something they left open. */
const JUMP = Symbol("jump");

const raceStep = (wizard, source) => originStep(wizard, source, "race");
const backgroundStep = (wizard, source) => originStep(wizard, source, "background");

// Each step returns the character's new data, SKIPPED, BACK, or null if the user closed its window.
const STEPS = [
  nameStep,
  scoresStep,
  raceStep,
  backgroundStep,
  classStep,
  // One for each class that casts spells. A character has at most as many classes as levels.
  ...Array.from({ length: MAX_LEVEL }, (_, index) => (wizard, source) => spellsStep(wizard, source, index)),
  equipmentStep,
  shopStep,
  imageStep,
  colorStep,
  (wizard, source) => (wizard.nameLater ? nameStep(wizard, source, true) : SKIPPED),
  reviewStep
];

/** What the system's list says above the species, backgrounds or classes. */
const HINTS = {
  race: "IMPROVED_CHARGEN.Wizard.Choose.Species",
  background: "IMPROVED_CHARGEN.Wizard.Choose.Background",
  class: "IMPROVED_CHARGEN.Wizard.Choose.Class"
};
/** The step where the player makes a choice that the last look lists as open. */
function findStep(wizard, { origin }) {
  if (origin === wizard.chosen.race) return STEPS.indexOf(raceStep);
  if (origin === wizard.chosen.background) return STEPS.indexOf(backgroundStep);
  // Without an origin it is about spells, whose steps come right after the classes.
  return STEPS.indexOf(classStep) + (origin ? 0 : 1);
}

/** What a jump can change, to put back if the player goes back instead of choosing. */
const copyChoices = ({ kept, spells, spellsLeft, equipment, purchases, sales, lost }) => ({
  kept: new Map(kept),
  spells: new Map(spells),
  spellsLeft: new Map(spellsLeft),
  equipment: new Map([...equipment].map(([key, { option, picks }]) => [key, { option, picks: new Map(picks) }])),
  purchases: new Map(purchases),
  sales: new Map(sales),
  lost
});

const hintFor = (type) => game.i18n.format(HINTS[type], placeOf(type));

/** Go through the steps. Resolves to the finished character, or null if the user stopped. */
async function runSteps(wizard, start) {
  // What the character was before each step, so that a step can be done again.
  let before = [start];
  let skipped = new Set();
  // How things were at the last look, while the player is away from it.
  let lastLook = null;
  const returnToLastLook = () => {
    ({ before, skipped } = lastLook);
    Object.assign(wizard, lastLook.choices, { jump: null });
    return STEPS.indexOf(reviewStep);
  };
  // A skipped step would only send the user forward again.
  const stepBefore = (step) => {
    if (wizard.jump) return returnToLastLook();
    do step--; while (skipped.has(step));
    return step;
  };
  for (let step = 0; step < STEPS.length;) {
    // Back from a jump, with the steps after it done again.
    if (STEPS[step] === reviewStep) wizard.jump = null;
    let result;
    try {
      result = await STEPS[step](wizard, foundry.utils.deepClone(before[step]));
    } catch (error) {
      // Without scores there is nothing to keep. After that, keep what is done and finish on the sheet.
      if (step <= STEPS.indexOf(scoresStep)) throw error;
      console.error(`${ID} |`, error);
      if (wizard.jump) {
        ui.notifications.warn("IMPROVED_CHARGEN.Wizard.Review.JumpFailed", { localize: true });
        step = returnToLastLook();
        continue;
      }
      ui.notifications.warn("IMPROVED_CHARGEN.Wizard.FinishOnSheet", { localize: true, permanent: true });
      return before[step];
    }
    if (result === SKIPPED) {
      skipped.add(step);
      before[step + 1] = before[step];
      step++;
    } else if (result === JUMP) {
      lastLook = { before: [...before], skipped: new Set(skipped), choices: copyChoices(wizard) };
      wizard.lost = [];
      step = findStep(wizard, wizard.jump);
    } else if (result === BACK) step = stepBefore(step);
    else if (result) {
      skipped.delete(step);
      before[++step] = result;
    } else {
      const answer = await askToStop(wizard, step);
      if (answer === "stop") return null;
      if (answer === "back") step = stepBefore(step);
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
  if (wizard.jump) return { ...source, name: wizard.name || wizard.defaultName };
  const app = wizard.app = new NameWindow(wizard, { last });
  const answer = await app.prompt();
  if (answer !== true) return answer;
  if (!last) wizard.nameLater = app.later;
  source.name = wizard.name || wizard.defaultName;
  return source;
}

async function scoresStep(wizard, source) {
  const app = wizard.app = new AbilityScoresWindow(wizard);
  const answer = await app.prompt();
  if (answer !== true) return answer;
  wizard.baseScores = app.scores;
  for (const [key, score] of Object.entries(app.scores)) source.system.abilities[key].value = score;
  return source;
}

/** For addOrigin: what the player chose before, and what they jumped to, if anything. */
const getJumpOptions = ({ kept, jump, lost }) => ({ kept, jump, onLost: (texts) => lost.push(...texts) });

/** Show a step's window. After a jump, only if there is something the player has to decide. Resolves like prompt. */
async function promptUnlessDone(wizard, app, isDone) {
  if (!wizard.jump || !isDone) return app.prompt();
  if (app.lost) wizard.lost.push(app.lost);
  return true;
}

async function originStep(wizard, source, type) {
  const onOpen = (app) => { wizard.app = app; };
  if (wizard.jump) return await addOrigin(source, wizard.chosen[type], onOpen, getJumpOptions(wizard)) ?? BACK;
  // Going back from the advancement window, or closing it, returns to the list, to choose something else.
  for (;;) {
    const uuid = await chooseOrigin(type, hintFor(type), onOpen, { chosen: wizard.chosen[type] });
    if (!uuid || uuid === BACK) return uuid;
    wizard.chosen[type] = uuid;
    const result = await addOrigin(source, uuid, onOpen, getJumpOptions(wizard));
    if (result) return result;
  }
}

/** Choose a class and, if the GM allows it, more classes to share the character's levels. */
async function classStep(wizard, source) {
  const onOpen = (app) => { wizard.app = app; };
  const choose = async (hint, chosen, others) => {
    const taken = others.map(({ cls }) => cls.identifier);
    const uuid = await chooseOrigin("class", hint, onOpen, { taken, chosen: chosen?.cls.uuid });
    return typeof uuid === "string" ? fromUuid(uuid) : uuid;
  };
  const canSplit = wizard.level > 1 && wizard.options.multiclass;
  // What the earlier steps add, so the scores window can tell when a lower score would rule out a class.
  const scores = getScores(source);
  wizard.raises = Object.fromEntries(Object.entries(scores).map(([key, score]) => [key, score - wizard.baseScores[key]]));
  const { classes } = wizard;
  if (wizard.jump) return await addClasses(wizard, source, classes, onOpen) ?? BACK;
  const shared = shareLevels(classes, wizard.level, canSplit);
  // Someone who comes back with several classes sees them all at once, with any that no longer fit.
  let choosing = classes.length < 2;
  // Going back from a window, or closing it, returns to the one before it.
  for (;;) {
    if (choosing) {
      const cls = await choose(hintFor("class"), classes[0], classes.slice(1));
      if (!cls || cls === BACK) return cls;
      if (classes.length) classes[0].cls = cls;
      else classes.push({ cls, levels: wizard.level });
    }
    choosing = true;
    do {
      if (canSplit && !await splitLevels(wizard, classes, scores, shared, choose)) break;
      const result = await addClasses(wizard, source, classes, onOpen);
      if (result) return result;
    } while (canSplit);
  }
}

/** Let the player divide the levels between classes. Resolves to false if they go back or close the window. */
async function splitLevels(wizard, classes, scores, shared, choose) {
  for (;;) {
    const app = wizard.app = new ClassesWindow(wizard, classes, scores, shared);
    if (await app.prompt() !== true) return false;
    const index = app.choosing;
    if (index === null) return true;
    const others = classes.filter((entry, i) => i !== index);
    const cls = await choose(game.i18n.localize("IMPROVED_CHARGEN.Wizard.Choose.AnotherClass"), classes[index], others);
    if (!cls || cls === BACK) continue;
    if (classes[index]) classes[index].cls = cls;
    else {
      classes[0].levels--;
      classes.push({ cls, levels: 1 });
    }
  }
}

/** Add the classes in order, each with all of its levels. Null if the player went back, or can't have one of them after all. */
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
    result = await addOrigin(result, cls.uuid, onOpen, { levels, onlyChoices: wizard.level > 1, ...getJumpOptions(wizard) });
    if (!result) return null;
  }
  return result;
}

async function spellsStep(wizard, source, index) {
  // The classes may have changed since the last time.
  if (index === 0) wizard.spellsLeft.clear();
  // Most of these steps are for classes the character doesn't have.
  if (source.items.filter((item) => item.type === "class").length <= index) return SKIPPED;
  const actor = new Actor.implementation(source);
  const cls = Object.values(actor.spellcastingClasses)[index];
  const choices = cls && await getSpellChoices(actor, cls);
  if (!choices) return SKIPPED;
  // A subclass chosen after a jump can bring spells the player hasn't seen yet.
  const isDone = wizard.spells.has(cls.identifier) && wizard.jump?.spells !== cls.identifier;
  const app = wizard.app = new SpellsWindow(wizard, choices);
  const answer = await promptUnlessDone(wizard, app, isDone);
  if (answer !== true) return answer;
  if (app.left) wizard.spellsLeft.set(cls.identifier, { name: cls.name, left: app.left });
  else wizard.spellsLeft.delete(cls.identifier);
  await addSpells(source, choices, app.chosen);
  return source;
}

async function equipmentStep(wizard, source) {
  const actor = new Actor.implementation(source);
  const sections = await getEquipmentChoices(actor);
  if (!sections) return SKIPPED;
  const app = wizard.app = new EquipmentWindow(wizard, sections);
  const answer = await promptUnlessDone(wizard, app, app.isDone);
  if (answer !== true) return answer;
  await addEquipment(wizard, source, actor, sections);
  return source;
}

async function shopStep(wizard, source) {
  const actor = new Actor.implementation(source);
  const sellable = await getSellable(source, wizard.actor);
  const offers = await getOffers(wizard.options.shop, actor, sellable);
  if (!offers) return SKIPPED;
  const app = wizard.app = new ShopWindow(wizard, offers, sellable, source.system.currency);
  const answer = await promptUnlessDone(wizard, app, app.isDone);
  if (answer !== true) return answer;
  await addPurchases(wizard, source, actor, offers, sellable);
  return source;
}

async function imageStep(wizard, source) {
  const app = wizard.app = new ImageWindow(wizard);
  const answer = await promptUnlessDone(wizard, app, true);
  return answer === true ? source : answer;
}

async function colorStep(wizard, source) {
  const app = wizard.app = new ColorWindow(wizard, source);
  const answer = await promptUnlessDone(wizard, app, true);
  return answer === true ? source : answer;
}

async function reviewStep(wizard, source) {
  const app = wizard.app = new ReviewWindow(wizard, source);
  const answer = await app.prompt();
  if (app.jump) {
    wizard.jump = app.jump;
    return JUMP;
  }
  // The windows show this themselves when the player goes back through them.
  if (answer === BACK) wizard.lost = [];
  return answer === true ? source : answer;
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
  // Whoever fills in a blank sheet of their own plays that character, unless they already have one.
  if (!game.user.isGM && !game.user.character) await game.user.update({ character: actor.id });
  await actor.sheet.render({ force: true });
}
