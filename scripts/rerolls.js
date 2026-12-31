import { ID, ABILITIES } from "./constants.js";

/**
 * When a player may roll again, and remembering what they rolled. The GM sets
 * the limits for each method of rolling ability scores. Gold and hit points are
 * rolled once.
 */

const FLAG = "scoreRolls";
const OTHER_FLAG = "otherRolls";

/**
 * The limits to start with, which the 3.5 rules recommend for each method's
 * dice. The 2024 rules have none.
 */
export const REROLL_LIMITS = {
  best3: { modifiers: 0, best: 13 },
  order3: { modifiers: -3, best: 11 }
};

const modifier = (score) => Math.floor((score - 10) / 2);

/**
 * Why a full set is poor enough to roll again, in words. Null if it isn't, or isn't full.
 * @param {object[]} rolls
 * @param {object} limits                    A limit that is null is off.
 * @param {number|null} limits.modifiers     The highest modifier total that is poor.
 * @param {number|null} limits.best          The highest best score that is poor.
 */
export function whyPoor(rolls, { modifiers, best }) {
  if (!rolls.every(Boolean)) return null;
  const totals = rolls.map((roll) => roll.total);
  if (best !== null && Math.max(...totals) <= best) return game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.PoorBest", { score: best });
  const sum = totals.reduce((total, score) => total + modifier(score), 0);
  if (modifiers === null || sum > modifiers) return null;
  const signed = new Intl.NumberFormat(game.i18n.lang, { signDisplay: "exceptZero" });
  return game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.PoorModifiers", { sum: signed.format(sum) });
}

/** The highest limit for a best score. With 18 every set would be poor, because no score is above that. */
export const MAX_BEST = 17;

/** How likely each score is, with this many dice and the best three counting. */
function scoreChances(dice) {
  const chances = new Map();
  const count = 6 ** dice;
  for (let n = 0; n < count; n++) {
    const rolled = Array.from({ length: dice }, (_, die) => (Math.floor(n / 6 ** die) % 6) + 1).sort((a, b) => b - a);
    const score = rolled[0] + rolled[1] + rolled[2];
    chances.set(score, (chances.get(score) ?? 0) + 1 / count);
  }
  return chances;
}

/** The chance that a set of six is poor, from 0 to 1. */
export function chancePoor(dice, { modifiers, best }) {
  const scores = scoreChances(dice);
  // The chance of each modifier total so far, for sets with a score above the limit and sets without.
  let sums = new Map([["0,false", 1]]);
  for (let i = 0; i < ABILITIES.length; i++) {
    const next = new Map();
    for (const [key, chance] of sums) {
      const [sum, good] = key.split(",");
      for (const [score, likely] of scores) {
        const to = `${Number(sum) + modifier(score)},${good === "true" || best === null || score > best}`;
        next.set(to, (next.get(to) ?? 0) + chance * likely);
      }
    }
    sums = next;
  }
  let total = 0;
  for (const [key, chance] of sums) {
    const [sum, good] = key.split(",");
    if (good === "false" || (modifiers !== null && Number(sum) <= modifiers)) total += chance;
  }
  return total;
}

/** Does the first roll count? GMs may roll as they like, but a preview shows them what players get. */
export const isBound = ({ preview }) => preview || !game.user.isGM;

// A preview leaves nothing behind.
const remembers = (preview) => !preview && !game.user.isGM;

/** Put back the rolls of a character this player started and didn't finish. */
export function restoreRolls(wizard) {
  const { scores, preview } = wizard;
  const others = remembers(preview) && game.user.getFlag(ID, OTHER_FLAG);
  if (others) {
    const { gold, hitPoints } = JSON.parse(others);
    wizard.gold = new Map(gold);
    wizard.hitPoints = new Map(hitPoints);
  }
  const saved = remembers(preview) && game.user.getFlag(ID, FLAG);
  if (!saved) return;
  const { method, rolls } = JSON.parse(saved);
  if (!scores[method]?.rolls || rolls?.length !== ABILITIES.length) return;
  scores.method = method;
  scores[method].rolls = rolls;
}

/** Remember these rolls, so that closing the wizard doesn't give new ones. */
export async function rememberRolls({ preview }, method, rolls) {
  if (remembers(preview)) await game.user.setFlag(ID, FLAG, JSON.stringify({ method, rolls }));
}

/** Remember the gold and hit points rolled so far, for the same reason. */
export async function rememberOtherRolls({ preview, gold, hitPoints }) {
  // As text, because the keys have dots, which Foundry would read as paths.
  if (remembers(preview)) await game.user.setFlag(ID, OTHER_FLAG, JSON.stringify({ gold: [...gold], hitPoints: [...hitPoints] }));
}

/** Forget the ability scores, to roll them again. */
export async function forgetScores() {
  if (game.user.getFlag(ID, FLAG)) await game.user.unsetFlag(ID, FLAG);
}

/** Forget every roll, once the character is finished. */
export async function forgetRolls() {
  await forgetScores();
  if (game.user.getFlag(ID, OTHER_FLAG)) await game.user.unsetFlag(ID, OTHER_FLAG);
}

/** Is this change to a user only about their rolls? */
export const isRollChange = (changes) => Object.keys(changes).every((key) => [FLAG, OTHER_FLAG].some((flag) => key.endsWith(flag)));
