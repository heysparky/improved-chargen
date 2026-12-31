import { ID, ABILITIES, DICE, METHODS } from "./constants.js";
import { describeNeeds, findBroken } from "./classes.js";
import { WizardWindow } from "./wizard-window.js";
import { forgetScores, rememberRolls, whyPoor } from "./rerolls.js";

const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];
const POINTS = 27;
const COSTS = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
/** What six-sided dice can roll, which is what players can type. */
const TYPED = { min: 3, max: 18 };
const FORMULAS = { best3: "4d6kh3", order3: "3d6" };

/** Nothing is placed until the player chooses. */
const unplaced = () => ABILITIES.map(() => null);

/** Six rolls, each null until it is made. */
const unrolled = () => ABILITIES.map(() => null);

const spent = (scores) => scores.reduce((total, score) => total + COSTS[score], 0);

/** Every method keeps its own scores, so trying another method loses nothing. */
export function newScoreState() {
  return {
    method: null,
    // Which value each ability has, as positions in the list of values, or null for none yet.
    array: { order: unplaced() },
    points: { scores: [8, 8, 8, 8, 8, 8] },
    best3: { order: unplaced(), rolls: unrolled() },
    order3: { order: unplaced(), rolls: unrolled() },
    // As text, exactly as typed, so a mistake stays in its box to be fixed.
    typed: { scores: ABILITIES.map(() => "") }
  };
}

/** Do rolls stay with the ability they were made for? Only 3d6 can, if the GM wants it. */
const inTurn = (method, options) => method === "order3" && options.downTheLine;

/**
 * The numbers in one ability's list, each group from high to low: first those still free, then those in use, with
 * the ability that has each one.
 */
const listChoices = (values, order, index) => {
  const choices = values
    .map((value, i) => {
      const owner = order.indexOf(i);
      const taken = owner !== -1 && owner !== index;
      const ability = taken && CONFIG.DND5E.abilities[ABILITIES[owner]].label;
      return {
        index: i,
        value,
        used: owner !== -1,
        selected: owner === index,
        taken,
        label: taken ? game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.UsedBy", { score: value, ability }) : value
      };
    })
    .filter(({ value }) => value)
    .sort((a, b) => b.value - a.value);
  return [
    { label: "IMPROVED_CHARGEN.Wizard.Scores.Unused", values: choices.filter(({ used }) => !used) },
    { label: "IMPROVED_CHARGEN.Wizard.Scores.Used", values: choices.filter(({ used }) => used) }
  ].filter(({ values }) => values.length);
};

/** A typed score as a number, or null if it is empty or not allowed. */
function readTyped(text) {
  const score = Number(text);
  return Number.isInteger(score) && score >= TYPED.min && score <= TYPED.max ? score : null;
}

const formatModifier = (score) => score === null ? ""
  : new Intl.NumberFormat(game.i18n.lang, { signDisplay: "always" }).format(Math.floor((score - 10) / 2));

/** The six scores for the chosen method, null where there is none yet. */
function currentScores({ scores: state, options }) {
  const { method } = state;
  if (method === "points") return state.points.scores;
  if (method === "typed") return state.typed.scores.map(readTyped);
  const { order, rolls } = state[method];
  const values = rolls?.map((roll) => roll?.total) ?? STANDARD_ARRAY;
  return ABILITIES.map((key, index) => values[inTurn(method, options) ? index : order[index]] ?? null);
}

/** The scores step: a level if the GM offers a choice, a method and six scores. */
export class AbilityScoresWindow extends WizardWindow {
  constructor(wizard, options) {
    super(options);
    this.#wizard = wizard;
  }

  static DEFAULT_OPTIONS = {
    id: `${ID}-ability-scores`,
    actions: {
      adjust: AbilityScoresWindow.#onAdjust,
      roll: AbilityScoresWindow.#onRoll,
      startOver: AbilityScoresWindow.#onStartOver,
      options: AbilityScoresWindow.#onOptions
    }
  };

  static PARTS = {
    manager: {
      template: `modules/${ID}/templates/ability-scores.hbs`,
      templates: [`modules/${ID}/templates/score-rolls.hbs`]
    }
  };

  #wizard;
  /** The rolls being made now, so a double click makes only one. */
  #pending = new Set();
  /** What the window says about broken choices now. */
  #brokenShown = "";

  get step() {
    return "scores";
  }

  get subtitle() {
    return game.i18n.localize("IMPROVED_CHARGEN.Wizard.Scores.Subtitle");
  }

  /** The scores by ability, for the character. */
  get scores() {
    const scores = currentScores(this.#wizard);
    return Object.fromEntries(ABILITIES.map((key, index) => [key, scores[index]]));
  }

  /** After going back, the chosen classes that these scores would rule out. */
  #findBroken(scores) {
    const { classes, raises, level, options } = this.#wizard;
    if (level === 1 || !options.multiclass || classes.length < 2 || scores.includes(null)) return null;
    const { classes: broken, abilities } = findBroken(classes, Object.fromEntries(
      ABILITIES.map((key, index) => [key, scores[index] + raises[key]])
    ));
    if (!broken.length) return null;
    return {
      abilities,
      notes: broken.map((cls) => game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.Broken", { class: cls.name, needs: describeNeeds(cls) }))
    };
  }

  async _prepareContext() {
    const { scores: state, options, preview } = this.#wizard;
    const methods = Object.keys(METHODS).filter((method) => options.methods[method]);
    if (!methods.includes(state.method)) state.method = methods[0];
    const { method } = state;
    // Rolling with another method would be a second set, and so would typing one, so the first roll settles it.
    const rolledWith = methods.find((value) => state[value].rolls?.some(Boolean));
    // The GM may have changed the levels while this window is open.
    const { min, max } = options.levels;
    this.#wizard.level = Math.clamp(this.#wizard.level, min, max);
    const { level } = this.#wizard;
    const scores = currentScores(this.#wizard);
    const broken = this.#findBroken(scores);
    const left = POINTS - spent(state.points.scores);
    this.#brokenShown = String(broken?.notes ?? "");
    const downTheLine = inTurn(method, options);
    const { rolls } = state[method];
    const values = rolls?.map((roll) => roll?.total) ?? STANDARD_ARRAY;
    // Where the player's choices are, for the methods that have any.
    const order = downTheLine ? null : state[method].order;
    const complete = rolls?.every(Boolean);
    // One line whose words change, so the scores stay put between rolls.
    const rollHint = complete ? !preview && "InChat" : "RollHere";
    const isUnplaced = (value, index) => !order.includes(index);
    const toPlace = method === "array" && values.filter(isUnplaced).sort((a, b) => b - a);

    return {
      preview,
      // With no choice to make, a level is only worth showing when it isn't the usual first one.
      showLevel: max > 1,
      level,
      levels: max > min && Array.fromRange(max - min + 1, min).map((value) => ({ value, selected: value === level })),
      methods: methods.map((value) => ({ value, label: inTurn(value, options) ? "IMPROVED_CHARGEN.Wizard.Method.DownTheLine" : METHODS[value], selected: value === method, disabled: rolledWith && value !== rolledWith && (value in FORMULAS || value === "typed") })),
      hint: method === "points"
        ? game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.PointsLeft", { left, total: POINTS })
        : method === "typed"
          ? game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.TypeHere", TYPED)
          : game.i18n.localize(`IMPROVED_CHARGEN.Wizard.Scores.${downTheLine ? "InOrder" : "Place"}`),
      canRoll: method in FORMULAS,
      // Stands where the dice will be, as the button that rolls them.
      blankDice: Array.fromRange(DICE[method] ?? 0),
      rollHint: rolls && rollHint && game.i18n.localize(`IMPROVED_CHARGEN.Wizard.Scores.${rollHint}`),
      // Only a poor set can be rolled again.
      whyPoor: rolls && whyPoor(rolls, options.rerolls[method]),
      toPlace: toPlace?.length && game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.ToPlace", { scores: toPlace.join(", ") }),
      // The six rolls to place. Those an ability has are dimmed.
      pool: order && rolls?.map((roll, index) => ({
        ...roll,
        index,
        label: game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.RollNumber", { number: index + 1 }),
        placed: order.includes(index)
      })),
      broken: broken?.notes,
      canFinish: scores.every((score) => score !== null),
      canAdjust: method === "points",
      typed: method === "typed" && TYPED,
      abilities: ABILITIES.map((key, index) => {
        const score = scores[index];
        return {
          key,
          index,
          score,
          text: state.typed.scores[index],
          broken: broken?.abilities.has(key),
          canRoll: downTheLine && !rolls[index],
          label: CONFIG.DND5E.abilities[key].label,
          modifier: formatModifier(score),
          choices: order && listChoices(values, order, index),
          dice: rolls?.[order ? order[index] : index]?.dice,
          canDecrease: score > 8,
          canIncrease: score < 15 && COSTS[score + 1] - COSTS[score] <= left
        };
      })
    };
  }

  /** The GM's shortcut to the options. A preview shows what players see, so it has none. */
  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    if (!game.user.isGM || this.#wizard.preview) return frame;
    const label = game.i18n.localize("IMPROVED_CHARGEN.WizardOptions.Title");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "header-control icon fa-solid fa-gear";
    button.dataset.action = "options";
    button.dataset.tooltip = label;
    button.setAttribute("aria-label", label);
    frame.querySelector('.window-header [data-action="close"]').before(button);
    return frame;
  }

  _attachFrameListeners() {
    super._attachFrameListeners();
    this.element.addEventListener("input", ({ target }) => {
      if (target.dataset.typed) this.#onType(target);
    });
  }

  /** Follow each key without drawing the window again, which would disturb the box being typed in. */
  #onType(input) {
    const { scores: state } = this.#wizard;
    const index = ABILITIES.indexOf(input.dataset.typed);
    state.typed.scores[index] = input.value;
    const scores = currentScores(this.#wizard);
    input.closest("li").querySelector(".delta").textContent = formatModifier(scores[index]);
    this.element.querySelector('nav [type="submit"]').disabled = scores.includes(null);
  }

  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);
    const { name, value, dataset } = event.target;
    const state = this.#wizard.scores;
    if (name === "level") {
      this.#wizard.level = Number(value);
      this.render();
    } else if (name === "method") {
      state.method = value;
      this.render();
    } else if (dataset.typed) {
      // Only the warnings about broken choices need the window drawn again.
      const broken = this.#findBroken(currentScores(this.#wizard));
      if (String(broken?.notes ?? "") !== this.#brokenShown) this.render();
    } else if (dataset.ability) {
      // A number is used once, so take it from whichever ability had it.
      const chosen = value === "" ? null : Number(value);
      const placed = state[state.method];
      placed.order = placed.order.map((index) => (index === chosen ? null : index));
      placed.order[ABILITIES.indexOf(dataset.ability)] = chosen;
      this.render();
    }
  }

  static #onAdjust(event, button) {
    const { scores } = this.#wizard.scores.points;
    const index = ABILITIES.indexOf(button.dataset.ability);
    const changed = scores.with(index, scores[index] + Number(button.dataset.by));
    if (!(changed[index] in COSTS) || spent(changed) > POINTS) return;
    this.#wizard.scores.points.scores = changed;
    this.render();
  }

  /** Roll the score that was clicked: an ability's own, or one of six to place. */
  static async #onRoll(event, button) {
    const { scores: state, options, preview } = this.#wizard;
    const { method } = state;
    const { rolls } = state[method];
    // The list of methods is only as new as the last drawing of the window.
    if (Object.keys(FORMULAS).some((other) => other !== method && options.methods[other] && state[other].rolls.some(Boolean))) return;
    const index = Number(button.dataset.index);
    const pending = `${method}-${index}`;
    if (rolls[index] || this.#pending.has(pending)) return;
    this.#pending.add(pending);
    const downTheLine = inTurn(method, options);
    let roll;
    try {
      roll = await new Roll(FORMULAS[method]).evaluate();
      rolls[index] = {
        label: downTheLine
          ? CONFIG.DND5E.abilities[ABILITIES[index]].label
          : game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.RollNumber", { number: index + 1 }),
        total: roll.total,
        dice: roll.dice[0].results
          .map(({ result, active }) => ({ icon: DICE_ICONS[result], dropped: !active }))
          .sort((a, b) => a.dropped - b.dropped)
      };
    } finally {
      this.#pending.delete(pending);
    }
    // The window comes first, so nothing in chat can keep the scores from showing.
    await this.render();
    await rememberRolls(this.#wizard, method, rolls);
    if (!preview) await this.#showInChat(downTheLine ? "IMPROVED_CHARGEN.Wizard.Method.DownTheLine" : METHODS[method], roll, rolls[index]);
  }

  /** Clear a poor set, to roll it again. */
  static async #onStartOver() {
    const { scores: state, options, preview } = this.#wizard;
    const { method } = state;
    if (!state[method].rolls || !whyPoor(state[method].rolls, options.rerolls[method])) return;
    state[method] = newScoreState()[method];
    await this.render();
    if (!preview) await forgetScores();
  }

  /** Everyone sees every roll, so rolling again is no secret. */
  async #showInChat(method, roll, result) {
    // The system hides the flavor of each roll in chat, so our own list names them.
    const content = await foundry.applications.handlebars.renderTemplate(`modules/${ID}/templates/score-rolls.hbs`, { rolls: [result] });
    return foundry.documents.ChatMessage.implementation.create({
      speaker: { alias: this.#wizard.name || this.#wizard.defaultName },
      flavor: game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.ChatFlavor", { method: game.i18n.localize(method) }),
      content,
      rolls: [roll],
      sound: CONFIG.sounds.dice
    });
  }

  static async #onOptions() {
    // Loaded here because the options window can start a preview of this one.
    const { WizardOptionsWindow } = await import("./wizard-options.js");
    await new WizardOptionsWindow().render({ force: true });
  }
}

const DICE_ICONS = {
  1: "fa-dice-one", 2: "fa-dice-two", 3: "fa-dice-three", 4: "fa-dice-four", 5: "fa-dice-five", 6: "fa-dice-six"
};
