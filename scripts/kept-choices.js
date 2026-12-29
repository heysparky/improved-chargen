/**
 * Keeping the choices made in the system's advancement windows, so that going
 * back a step loses nothing. When a window closes, each of its pages is undone in
 * turn, the way the system's own Previous button does it, and what the page hands
 * back is kept. When the same item is added again, each page gets its choices
 * back, except those that are no longer possible. Those are listed on the page.
 */

/** The abilities a background can't raise, before the player opened all six. By page. */
export const originalLocks = new WeakMap();

/** Older kinds of pages can't be undone this way. */
const canKeep = (flow) => flow instanceof dnd5e.applications.advancement.AdvancementFlowV2;

/** The same page of the same item, in any window. */
export const pageKey = ({ item, advancement, level }) => (
  [item._stats.compendiumSource ?? item.getFlag("dnd5e", "sourceId"), advancement.id, level].join("|")
);

/** The items whose ids are noted in what a page adds. They get new ids each time they are added. */
const parentIds = ({ item }) => [item.id, item.getFlag("dnd5e", "advancementRoot")?.split(".")[0]];

/**
 * Take the choices out of a closed window.
 * @param {AdvancementManager} manager
 * @returns {Promise<object[]>}  The choices of each page, in order.
 */
export async function takeChoices(manager) {
  const { steps, step } = manager;
  // After the last page, the window has no current step.
  const reached = step ? steps.indexOf(step) : steps.length - 1;
  const choices = [];
  for (const [index, { flow }] of [...steps.entries()].reverse()) {
    if (!canKeep(flow)) continue;
    const data = index > reached ? flow.retainedData : await undo(flow);
    manager.clone.reset();
    // A page the player saw and left open is noted too, so that jumping to another one can pass it by.
    if (!data && index > reached) continue;
    choices.unshift({
      key: pageKey(flow),
      parentIds: parentIds(flow),
      data: data ?? null,
      // Did the player open every ability for this background?
      isOpen: originalLocks.has(flow) && !flow.advancement.configuration.locked.size
    });
  }
  return choices;
}

async function undo({ advancement, level }) {
  // Undoing empties this set, and the system may hand back the same one.
  const chosen = advancement.constructor.typeName === "Trait" && [...advancement.value.chosen ?? []];
  const data = await advancement.reverse(level);
  if (chosen) return chosen.length ? { chosen } : null;
  return data;
}

/**
 * Give the pages of a new window their earlier choices, each just before it is first shown.
 * @param {object[]} choices      From takeChoices. Those given back are removed from this list.
 * @param {object|null} jump       What the player jumped to, if anything. Its page is shown, and other pages they have
 *                                 seen are filled in again without showing them.
 * @param {Function} onLost        Called with what a page that isn't shown could not get back, in words.
 */
export class ChoiceKeeper {
  constructor(choices, jump = null, onLost = null) {
    this.#choices = choices;
    this.#jump = jump;
    this.#onLost = onLost;
  }

  #choices;
  #jump;
  #onLost;
  #seen = new WeakSet();
  /** What could not be given back on each page, in words. */
  #lost = new WeakMap();

  /** Prepare a page that is about to be shown. */
  prepare(step) {
    const { flow } = step;
    if (!canKeep(flow) || this.#seen.has(flow)) return;
    this.#seen.add(flow);
    const { advancement } = flow;
    const { restore } = advancement;
    // The system calls this for a page that has earlier choices, here and after its Previous button.
    advancement.restore = (level, data) => this.#restore(step, restore, level, data);

    const index = this.#choices.findIndex(({ key }) => key === pageKey(flow));
    if (index < 0) return;
    const [{ key, data, parentIds: before, isOpen }] = this.#choices.splice(index, 1);
    // The system applies steps like this by itself, and goes on to the next.
    if (this.#jump && key !== this.#jump.page) Object.assign(step, { type: "restore", automatic: true });
    if (!data) return;
    if (isOpen) {
      originalLocks.set(flow, [...advancement.configuration.locked]);
      advancement.updateSource({ "configuration.locked": [] });
    }
    const now = parentIds(flow);
    const newIds = before.map((id, i) => [id, now[i]]).filter(([from, to]) => from && to && from !== to);
    flow.retainedData = replaceIds(data, newIds);
  }

  /** What this page lost, in words. */
  lost(flow) {
    return this.#lost.get(flow) ?? [];
  }

  async #restore(step, restore, level, data) {
    const { flow } = step;
    const { advancement } = flow;
    const lost = [];
    this.#lost.set(flow, lost);
    try {
      const possible = data && await dropImpossible(advancement, level, data, lost);
      const wanted = { ...possible?.assignments };
      if (possible) await restore.call(advancement, level, possible);
      else await advancement.apply(level, {}, { initial: true });
      const missing = Object.keys(wanted).filter((key) => (advancement.value.assignments?.[key] ?? 0) < wanted[key]);
      if (missing.length) lost.push(describe("Increases", missing.map((key) => CONFIG.DND5E.abilities[key].label)));
    } catch (error) {
      // The system's own errors say what is wrong, after giving back the rest. Without this, the window would stop.
      const isExpected = error instanceof dnd5e.documents.advancement.Advancement.ERROR;
      if (!isExpected) console.error("improved-chargen |", error);
      lost.push(isExpected ? error.message : game.i18n.localize("IMPROVED_CHARGEN.Wizard.Lost.Unknown"));
    }
    if (step.automatic) this.#onLost?.(lost.map((text) => `${flow.item.name}, ${advancement.name}: ${text}`));
  }
}

const describe = (key, names) => (
  game.i18n.format(`IMPROVED_CHARGEN.Wizard.Lost.${key}`, { names: game.i18n.getListFormatter().format(names) })
);

/** Leave out choices that an earlier change made impossible, which the system doesn't check. Null if none is left. */
async function dropImpossible(advancement, level, data, lost) {
  switch (advancement.constructor.typeName) {
    case "Trait": {
      const { grants, mode } = advancement.configuration;
      const { selected, available } = await advancement.actorSelected();
      // A proficiency can't be chosen twice, and expertise and mastery need the proficiency first.
      const needsProficiency = ["expertise", "mastery"].includes(mode);
      const isPossible = (key) => grants.has(key) || (!selected.has(key) && (!needsProficiency || available.has(key)));
      const [impossible, chosen] = [...data.chosen ?? []].partition(isPossible);
      const names = (keys) => keys.map((key) => dnd5e.documents.Trait.keyLabel(key));
      const needed = impossible.filter((key) => !selected.has(key));
      const twice = impossible.filter((key) => selected.has(key));
      if (twice.length) lost.push(describe("Twice", names(twice)));
      if (needed.length) lost.push(describe("NotProficient", names(needed)));
      return { ...data, chosen };
    }
    case "AbilityScoreImprovement": {
      const [uuid] = Object.values(data.feat ?? {});
      const feat = uuid && await fromUuid(uuid);
      const { actor } = advancement;
      const problems = feat?.system.assertPrerequisites?.(actor, { level: level || actor.system.details.level });
      if (!Array.isArray(problems)) return data;
      lost.push(game.i18n.format("IMPROVED_CHARGEN.Wizard.Lost.Feat", { name: feat.name, problems: problems.join(" ") }));
      return null;
    }
    default:
      return data;
  }
}

/** A copy of a page's choices, with new ids in place of the old ones, also inside longer text. */
function replaceIds(value, ids) {
  if (typeof value === "string") return ids.reduce((text, [from, to]) => text.replaceAll(from, to), value);
  if (value instanceof Set) return new Set([...value].map((entry) => replaceIds(entry, ids)));
  if (Array.isArray(value)) return value.map((entry) => replaceIds(entry, ids));
  if (typeof value?.toObject === "function") return replaceIds(value.toObject(), ids);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [replaceIds(key, ids), replaceIds(entry, ids)]));
}
