import { ID, ABILITIES, METHODS } from "./constants.js";
import { WizardWindow } from "./wizard-window.js";

const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];
const POINTS = 27;
const COSTS = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 };
const FORMULAS = { best3: "4d6kh3", order3: "3d6" };

/** Nothing is placed until the player chooses. */
const unplaced = () => ABILITIES.map(() => null);

const spent = (scores) => scores.reduce((total, score) => total + COSTS[score], 0);

/** Every method keeps its own scores, so trying another method loses nothing. */
export function newScoreState() {
  return {
    method: null,
    // Which value each ability has, as positions in the list of values, or null for none yet.
    array: { order: unplaced() },
    points: { scores: [8, 8, 8, 8, 8, 8] },
    best3: { order: unplaced(), rolls: [] },
    order3: { order: unplaced(), rolls: [] }
  };
}

/** Do rolls stay with the ability they were made for? Only 3d6 can, if the GM wants it. */
const inTurn = (method, options) => method === "order3" && options.downTheLine;

/** The six scores for the chosen method, null where there is none yet. */
function currentScores({ scores: state, options }) {
  const { method } = state;
  if (method === "points") return state.points.scores;
  const { order, rolls } = state[method];
  const values = rolls?.map((roll) => roll.total) ?? STANDARD_ARRAY;
  return ABILITIES.map((key, index) => values[inTurn(method, options) ? index : order[index]] ?? null);
}

/** The first step: a name, a level if the GM offers a choice, a method and six scores. */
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
  #rolling = false;

  get subtitle() {
    return game.i18n.localize("IMPROVED_CHARGEN.Wizard.Scores.Subtitle");
  }

  /** The scores by ability, for the character. */
  get scores() {
    const scores = currentScores(this.#wizard);
    return Object.fromEntries(ABILITIES.map((key, index) => [key, scores[index]]));
  }

  async _prepareContext() {
    const { name, defaultName, scores: state, options, preview } = this.#wizard;
    const methods = Object.keys(METHODS).filter((method) => options.methods[method]);
    if (!methods.includes(state.method)) state.method = methods[0];
    const { method } = state;
    // The GM may have changed the levels while this window is open.
    const { min, max } = options.levels;
    this.#wizard.level = Math.clamp(this.#wizard.level, min, max);
    const { level } = this.#wizard;
    const scores = currentScores(this.#wizard);
    const left = POINTS - spent(state.points.scores);
    const signed = new Intl.NumberFormat(game.i18n.lang, { signDisplay: "always" });
    const downTheLine = inTurn(method, options);
    const { rolls } = state[method];
    const values = rolls?.map((roll) => roll.total) ?? STANDARD_ARRAY;
    // Where the player's choices are, for the methods that have any.
    const order = downTheLine ? null : state[method].order;
    const complete = rolls?.length === ABILITIES.length;
    const isUnplaced = (value, index) => !order.includes(index);
    const toPlace = method === "array" && values.filter(isUnplaced).sort((a, b) => b - a);

    return {
      name,
      defaultName,
      preview,
      // With no choice to make, a level is only worth showing when it isn't the usual first one.
      showLevel: max > 1,
      level,
      levels: max > min && Array.fromRange(max - min + 1, min).map((value) => ({ value, selected: value === level })),
      methods: methods.map((value) => ({ value, label: inTurn(value, options) ? "IMPROVED_CHARGEN.Wizard.Method.DownTheLine" : METHODS[value], selected: value === method })),
      hint: method === "points"
        ? game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.PointsLeft", { left, total: POINTS })
        : game.i18n.localize(`IMPROVED_CHARGEN.Wizard.Scores.${downTheLine ? "InOrder" : "Place"}`),
      canRoll: method in FORMULAS,
      rollLabel: this.#rollLabel(method, complete),
      rolled: rolls?.length > 0,
      canStartOver: method === "order3" && complete,
      toPlace: toPlace?.length && game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.ToPlace", { scores: toPlace.join(", ") }),
      // The rolls no ability has yet, with their dice.
      unplaced: order && rolls?.filter(isUnplaced).sort((a, b) => b.total - a.total),
      canFinish: scores.every((score) => score !== null),
      canAdjust: method === "points",
      abilities: ABILITIES.map((key, index) => {
        const score = scores[index];
        return {
          key,
          score,
          label: CONFIG.DND5E.abilities[key].label,
          modifier: score === null ? "" : signed.format(Math.floor((score - 10) / 2)),
          values: order && values
            .map((value, i) => ({
              index: i,
              value,
              selected: i === order[index],
              taken: i !== order[index] && order.includes(i)
            }))
            .sort((a, b) => b.value - a.value),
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

  _onChangeForm(formConfig, event) {
    super._onChangeForm(formConfig, event);
    const { name, value, dataset } = event.target;
    const state = this.#wizard.scores;
    if (name === "name") this.#wizard.name = value.trim();
    else if (name === "level") this.#wizard.level = Number(value);
    else if (name === "method") {
      state.method = value;
      this.render();
    } else if (dataset.ability) {
      // A number is used once, so take it from whichever ability had it.
      const chosen = value === "" ? null : Number(value);
      const placed = state[state.method];
      placed.order = placed.order.map((index) => (index === chosen ? null : index));
      placed.order[ABILITIES.indexOf(dataset.ability)] = chosen;
      this.render();
    }
  }

  /** The words on the roll button. 3d6 is rolled one at a time, and has no button once all six are made. */
  #rollLabel(method, complete) {
    const { scores: state, options } = this.#wizard;
    if (method !== "order3") return game.i18n.localize(`IMPROVED_CHARGEN.Wizard.Scores.${complete ? "RollAgain" : "Roll"}`);
    if (complete) return null;
    const next = state.order3.rolls.length;
    return inTurn(method, options)
      ? game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.RollAbility", { ability: CONFIG.DND5E.abilities[ABILITIES[next]].label })
      : game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.RollNext", { number: next + 1, total: ABILITIES.length });
  }

  static #onAdjust(event, button) {
    const { scores } = this.#wizard.scores.points;
    const index = ABILITIES.indexOf(button.dataset.ability);
    const changed = scores.with(index, scores[index] + Number(button.dataset.by));
    if (!(changed[index] in COSTS) || spent(changed) > POINTS) return;
    this.#wizard.scores.points.scores = changed;
    this.render();
  }

  static async #onRoll() {
    if (this.#rolling) return;
    const { scores: state, options, preview } = this.#wizard;
    const { method } = state;
    // 4d6 rolls all six at once. 3d6 makes the next roll, for the next ability or for the pool.
    const single = method === "order3";
    const first = single ? state.order3.rolls.length : 0;
    if (first >= ABILITIES.length) return;
    const downTheLine = inTurn(method, options);
    this.#rolling = true;
    let rolls, results;
    try {
      rolls = await Promise.all(Array.fromRange(single ? 1 : ABILITIES.length).map(() => new Roll(FORMULAS[method]).evaluate()));
      results = rolls.map((roll, index) => ({
        label: downTheLine
          ? CONFIG.DND5E.abilities[ABILITIES[first + index]].label
          : game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.RollNumber", { number: first + index + 1 }),
        total: roll.total,
        dice: roll.dice[0].results
          .map(({ result, active }) => ({ icon: DICE_ICONS[result], dropped: !active }))
          .sort((a, b) => a.dropped - b.dropped)
      }));
      if (single) state.order3.rolls.push(...results);
      else state[method] = { order: unplaced(), rolls: results };
    } finally {
      this.#rolling = false;
    }
    // The window comes first, so nothing in chat can keep the scores from showing.
    await this.render();
    if (!preview) await this.#showInChat(downTheLine ? "IMPROVED_CHARGEN.Wizard.Method.DownTheLine" : METHODS[method], rolls, results);
  }

  /** Clear the 3d6 rolls, to make them again. */
  static #onStartOver() {
    this.#wizard.scores.order3 = newScoreState().order3;
    this.render();
  }

  /** Everyone sees every roll, so rolling again is no secret. */
  async #showInChat(method, rolls, results) {
    // The system hides the flavor of each roll in chat, so our own list names them.
    const content = await foundry.applications.handlebars.renderTemplate(`modules/${ID}/templates/score-rolls.hbs`, { rolls: results });
    return foundry.documents.ChatMessage.implementation.create({
      speaker: { alias: this.#wizard.name || this.#wizard.defaultName },
      flavor: game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.ChatFlavor", { method: game.i18n.localize(method) }),
      content,
      rolls,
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
