import { ID, ABILITIES } from "./constants.js";
import { WizardWindow } from "./wizard-window.js";

/**
 * Splitting a character's levels between classes. The player takes the classes in
 * the order of the list. The first one is the starting class: the system gives it
 * all of its proficiencies, and later ones only those the rules allow.
 */

/** The score a character needs in the main abilities of each of their classes, to have more than one. */
const NEEDED_SCORE = 13;

/** The main abilities of the older rules' classes, whose data leaves them out. The 2024 classes have their own. */
const MAIN_ABILITIES = {
  barbarian: { value: ["str"] },
  bard: { value: ["cha"] },
  cleric: { value: ["wis"] },
  druid: { value: ["wis"] },
  fighter: { value: ["str", "dex"], all: false },
  monk: { value: ["dex", "wis"] },
  paladin: { value: ["str", "cha"] },
  ranger: { value: ["dex", "wis"] },
  rogue: { value: ["dex"] },
  sorcerer: { value: ["cha"] },
  warlock: { value: ["cha"] },
  wizard: { value: ["int"] }
};

/** The abilities a class needs for multiclassing, and whether it needs all of them or only one. */
function getNeeds(cls) {
  const { value, all } = cls.system.primaryAbility;
  const source = value.size ? { value: [...value], all } : MAIN_ABILITIES[cls.identifier];
  return { abilities: (source?.value ?? []).filter((key) => ABILITIES.includes(key)), all: source?.all ?? true };
}

/** How many points a character is short of what a class needs. */
function pointsShort(cls, scores) {
  const { abilities, all } = getNeeds(cls);
  if (!abilities.length) return 0;
  const short = abilities.map((key) => Math.max(0, NEEDED_SCORE - scores[key]));
  return all ? short.reduce((total, points) => total + points, 0) : Math.min(...short);
}

/** The most points that ability score increases can add while these classes are taken. */
function pointsToCome(classes) {
  return classes.flatMap(({ cls, levels }) => (
    (cls.advancement.byType.AbilityScoreImprovement ?? [])
      .filter((advancement) => advancement.levels.some((level) => level <= levels))
      .map((advancement) => advancement.configuration.points || 2)
  )).reduce((total, points) => total + points, 0);
}

/** What a class needs, in words, such as "Strength 13 or Dexterity 13". */
export function describeNeeds(cls) {
  const { abilities, all } = getNeeds(cls);
  return game.i18n.getListFormatter({ type: all ? "conjunction" : "disjunction" })
    .format(abilities.map((key) => `${CONFIG.DND5E.abilities[key].label} ${NEEDED_SCORE}`));
}

/** The character's scores now, by ability. */
export function getScores(source) {
  const { abilities } = new Actor.implementation(source).system;
  return Object.fromEntries(ABILITIES.map((key) => [key, abilities[key].value]));
}

/** The first of these classes whose needs the character doesn't meet, if any. */
export function findUnmet(classes, scores) {
  return classes.find(({ cls }) => pointsShort(cls, scores))?.cls;
}

/**
 * Can the character have the class in this place of the list: yes ("met"), only
 * after an increase ("later"), or no ("unmet")?
 */
function checkClass(classes, index, scores) {
  if (classes.length === 1) return "met";
  const short = pointsShort(classes[index].cls, scores);
  if (!short) return "met";
  // The starting class has to meet its needs only when the second one begins.
  return short <= pointsToCome(classes.slice(0, Math.max(index, 1))) ? "later" : "unmet";
}

/** Which of these classes the character can't have with these scores, and the abilities that are too low for them. */
export function findBroken(classes, scores) {
  const broken = classes.filter((entry, index) => checkClass(classes, index, scores) === "unmet").map(({ cls }) => cls);
  return {
    classes: broken,
    abilities: new Set(broken.flatMap((cls) => getNeeds(cls).abilities.filter((key) => scores[key] < NEEDED_SCORE)))
  };
}

/**
 * Fit the classes to the character's level, which may have changed since they were
 * chosen. The first class takes up the difference, then the last ones give up levels.
 * This changes the list. Returns whether several classes had to be changed.
 */
export function shareLevels(classes, level, canSplit) {
  if (!classes.length || (classes.reduce((total, { levels }) => total + levels, 0) === level && (canSplit || classes.length === 1))) return false;
  const hadSeveral = classes.length > 1;
  // Every class needs a level.
  classes.splice(canSplit ? level : 1);
  const [first, ...others] = classes;
  let left = level - 1;
  others.forEach((entry, index) => {
    entry.levels = Math.min(entry.levels, left - (others.length - 1 - index));
    left -= entry.levels;
  });
  first.levels = left + 1;
  return hadSeveral;
}

/** Choose how many levels to take in each class, and add or change classes. */
export class ClassesWindow extends WizardWindow {
  /**
   * @param {object} wizard     The wizard in progress.
   * @param {object[]} classes  Each class and its levels, in order. The window changes this list.
   * @param {object} scores     From getScores, before any class is added.
   * @param {boolean} shared    From shareLevels: did a new level change the list?
   */
  constructor(wizard, classes, scores, shared, options) {
    super(options);
    this.#wizard = wizard;
    this.#classes = classes;
    this.#scores = scores;
    this.#shared = shared;
  }

  static DEFAULT_OPTIONS = {
    id: `${ID}-classes`,
    actions: {
      choose: ClassesWindow.#onChoose,
      adjust: ClassesWindow.#onAdjust,
      remove: ClassesWindow.#onRemove
    }
  };

  static PARTS = {
    manager: { template: `modules/${ID}/templates/classes.hbs`, scrollable: [`.${ID}-classes`] }
  };

  /** The place in the list to choose a class for next, or null if the player is done here. */
  choosing = null;

  #wizard;
  #classes;
  #scores;
  #shared;

  get step() {
    return "class";
  }

  get subtitle() {
    return game.i18n.localize("IMPROVED_CHARGEN.Wizard.Classes.Subtitle");
  }

  async _prepareContext() {
    const [first] = this.#classes;
    const { level, preview } = this.#wizard;
    // The first class has every level the others don't.
    const canTake = first.levels > 1;
    const checks = this.#classes.map((entry, index) => checkClass(this.#classes, index, this.#scores));
    const notes = { later: "IMPROVED_CHARGEN.Wizard.Classes.NeedsLater", unmet: "IMPROVED_CHARGEN.Wizard.Classes.Needs" };
    return {
      preview,
      shared: this.#shared,
      hint: game.i18n.format("IMPROVED_CHARGEN.Wizard.Classes.Hint", { level }),
      several: this.#classes.length > 1,
      canTake,
      next: this.#classes.length,
      canFinish: !checks.includes("unmet"),
      classes: this.#classes.map(({ cls, levels }, index) => ({
        index,
        levels,
        name: cls.name,
        img: cls.img,
        first: index === 0,
        unmet: checks[index] === "unmet",
        note: notes[checks[index]] && game.i18n.format(notes[checks[index]], { needs: describeNeeds(cls) }),
        canLower: levels > 1,
        canRaise: canTake
      }))
    };
  }

  static async #onChoose(event, button) {
    this.choosing = Number(button.dataset.index);
    await this.finish();
  }

  static #onAdjust(event, button) {
    const by = Number(button.dataset.by);
    const [first] = this.#classes;
    const entry = this.#classes[button.dataset.index];
    if (entry.levels + by < 1 || first.levels - by < 1) return;
    entry.levels += by;
    first.levels -= by;
    this.render();
  }

  static #onRemove(event, button) {
    const [removed] = this.#classes.splice(Number(button.dataset.index), 1);
    this.#classes[0].levels += removed.levels;
    this.render();
  }
}
