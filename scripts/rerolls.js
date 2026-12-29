import { ID, ABILITIES } from "./constants.js";

/**
 * When a player may roll again, and remembering what they rolled. Each method
 * has the limits that the 3.5 rules recommend for its dice, because the 2024
 * rules have none.
 */

const FLAG = "scoreRolls";

/** A set is poor if its modifiers add up to `modifiers` or less, or its best score is `best` or less. */
const LIMITS = {
  best3: { modifiers: 0, best: 13 },
  order3: { modifiers: -3, best: 11 }
};

/** Why a full set is poor enough to roll again, in words. Null if it isn't, or isn't full. */
export function whyPoor(method, rolls) {
  if (!LIMITS[method] || !rolls.every(Boolean)) return null;
  const totals = rolls.map((roll) => roll.total);
  const { modifiers, best } = LIMITS[method];
  if (Math.max(...totals) <= best) return game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.PoorBest", { score: best });
  const sum = totals.reduce((total, score) => total + Math.floor((score - 10) / 2), 0);
  if (sum > modifiers) return null;
  const signed = new Intl.NumberFormat(game.i18n.lang, { signDisplay: "exceptZero" });
  return game.i18n.format("IMPROVED_CHARGEN.Wizard.Scores.PoorModifiers", { sum: signed.format(sum) });
}

// GMs may roll as they like, and a preview leaves nothing behind.
const remembers = (preview) => !preview && !game.user.isGM;

/** Put back the rolls of a character this player started and didn't finish. */
export function restoreRolls({ scores, preview }) {
  const saved = remembers(preview) && game.user.getFlag(ID, FLAG);
  if (!saved) return;
  const { method, rolls } = JSON.parse(saved);
  if (!LIMITS[method] || rolls?.length !== ABILITIES.length) return;
  scores.method = method;
  scores[method].rolls = rolls;
}

/** Remember these rolls, so that closing the wizard doesn't give new ones. */
export async function rememberRolls({ preview }, method, rolls) {
  if (remembers(preview)) await game.user.setFlag(ID, FLAG, JSON.stringify({ method, rolls }));
}

/** Forget the rolls, once they are cleared or their character is finished. */
export async function forgetRolls() {
  if (game.user.getFlag(ID, FLAG)) await game.user.unsetFlag(ID, FLAG);
}

/** Is this change to a user only about their rolls? */
export const isRollChange = (changes) => Object.keys(changes).every((key) => key.endsWith(FLAG));
