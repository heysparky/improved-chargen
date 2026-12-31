import { ID, ABILITIES } from "./constants.js";
import { BACK, addBackButton, spaceButtons } from "./back-button.js";
import { ChoiceKeeper, originalLocks, takeChoices } from "./kept-choices.js";

/**
 * Species, background and class. These steps are the D&D system's own windows:
 * its Compendium Browser to choose, then its advancement window for the choices
 * that come with it. We only catch the result, because the character is not
 * saved until the whole wizard is finished.
 */

/** Where the system notes which of the character's items is which. */
const DETAILS = { race: "race", background: "background", class: "originalClass" };

/**
 * Let the user pick one species, background or class. BACK if they go back, or null if they close the list.
 * @param {object} [options]
 * @param {string[]} [options.taken]  Identifiers to leave out, such as the classes the character already has.
 * @param {string} [options.chosen]   The one they chose before, which starts out selected.
 */
export async function chooseOrigin(type, hint, onOpen, { taken = [], chosen = null } = {}) {
  const before = chosen && await fromUuid(chosen);
  if (before) hint += ` ${game.i18n.format("IMPROVED_CHARGEN.Wizard.Choose.Kept", { name: before.name })}`;
  const filters = { locked: { types: new Set([type]) } };
  if (taken.length) filters.locked.arbitrary = [{ o: "NOT", v: { k: "system.identifier", o: "in", v: new Set(taken) } }];
  if (type === "class") filters.initial = { additional: { properties: { sidekick: -1 } } };
  return new Promise((resolve, reject) => {
    const browser = new dnd5e.applications.CompendiumBrowser({ filters, hint, selection: { min: 1, max: 1 } });
    onOpen(browser);
    if (before) browser.selected.add(chosen);
    // Something can be selected when the user leaves another way, so only the Select button counts.
    let result = null;
    const hook = Hooks.on("dnd5e.compendiumBrowserSelection", (submitted, selected) => {
      if (submitted === browser) result = selected.first();
    });
    browser.addEventListener("render", () => {
      const select = browser.element.querySelector('.footer [type="submit"]');
      addBackButton(select?.parentElement, select, () => {
        result = BACK;
        browser.close();
      });
    });
    browser.addEventListener("render", () => selectOnlyOne(browser), { once: true });
    browser.addEventListener("close", () => {
      Hooks.off("dnd5e.compendiumBrowserSelection", hook);
      resolve(result);
    }, { once: true });
    browser.render({ force: true }).catch(reject);
  });
}

/** Let a new pick replace the one before. The list would otherwise ask the user to take that one off first. */
function selectOnlyOne({ element, selected }) {
  // Before the list's own listener, which adds the new pick.
  element.addEventListener("change", ({ target }) => {
    if (target.name !== "selected" || !target.checked) return;
    for (const uuid of [...selected]) {
      selected.delete(uuid);
      const box = element.querySelector(`[name="selected"][value="${CSS.escape(uuid)}"]`);
      if (!box) continue;
      box.checked = false;
      box.closest(".item").classList.remove("selected");
    }
  }, { capture: true });
}

/**
 * In the list where a feat's or feature's spells are chosen, lock the other spells once
 * the player has as many as they may choose, as our own spells window does. The system
 * would let them go on, and only turn off its Select button.
 */
export function limitSpellPicks({ element, options, selected }) {
  const { max } = options.selection;
  if (!max || !options.filters.locked?.types?.has("spell")) return;
  const lock = () => {
    const isFull = selected.size >= max;
    for (const box of element.querySelectorAll('[name="selected"]')) {
      box.toggleAttribute("disabled", isFull && !selected.has(box.getAttribute("value")));
    }
  };
  element.addEventListener("change", lock);
  // The list draws its rows after the window, and more of them on scrolling or filtering, without calling a hook.
  new MutationObserver(lock).observe(element, { childList: true, subtree: true });
  lock();
}

/**
 * Add the chosen item to a character that exists only in memory. A class is
 * added with all of its levels, and the choices of each of them.
 * @param {object} [options]
 * @param {number} [options.levels]          How many levels of a class to add.
 * @param {boolean} [options.onlyChoices]    Show only the steps with something to choose?
 * @param {Map} [options.kept]               The choices made with each item before, by its UUID. This adds to it.
 * @param {object|null} [options.jump]       What the player jumped to. Only its page is shown, and any they haven't seen.
 * @param {Function} [options.onLost]        Called with the choices that no longer fit, from pages that aren't shown.
 * @returns {Promise<object|null>}  The character's new data, or null if the user went back or stopped.
 */
export async function addOrigin(source, uuid, onOpen, { levels = 1, onlyChoices = false, kept = new Map(), jump, onLost } = {}) {
  const actor = new Actor.implementation(source);
  const item = game.items.fromCompendium(await fromUuid(uuid), { keepId: true });
  if (item.type === "class") item.system.levels = levels;
  const options = { automaticApplication: onlyChoices || !!jump };
  const manager = game.settings.get("dnd5e", "disableAdvancements")
    ? null
    : dnd5e.applications.advancement.AdvancementManager.forNewItem(actor, item, options);
  const result = manager?.steps.length
    ? await runAdvancement(manager, onOpen, uuid, { kept, jump, onLost })
    : { ...source, items: [...source.items, { ...item, _id: foundry.utils.randomID() }] };
  if (!result) return null;

  // The system fills these in when it saves an item to a character, which has not happened yet.
  const added = result.items.findLast((data) => data.type === item.type);
  // Of several classes, the first stays the original one.
  const isExtraClass = item.type === "class" && source.items.some((data) => data.type === "class");
  if (!isExtraClass) result.system.details[DETAILS[item.type]] = added._id;
  if (item.type === "class") finishClass(result, added._id);
  return result;
}

/** Fill in what follows from the classes and levels so far: the spellcasting ability, experience, hit points and spell slots. */
function finishClass(result, classId) {
  const actor = new Actor.implementation(result);
  // Some subclasses cast spells when their class doesn't. This covers both.
  const casting = actor.items.get(classId).spellcasting?.ability;
  if (casting) result.system.attributes.spellcasting ||= casting;
  const { attributes, details, spells } = actor.system;
  result.system.details.xp.value = Math.max(details.xp.value, details.xp.min);
  // A new character is rested. Later levels can raise Constitution, which the system adds only to the maximum.
  if (attributes.hp.max) result.system.attributes.hp.value = attributes.hp.max;
  for (const [key, slot] of Object.entries(spells)) {
    if (slot.max) foundry.utils.setProperty(result.system, `spells.${key}.value`, slot.max);
  }
}

/** Run the system's advancement window, and take its result instead of letting it save. */
function runAdvancement(manager, onOpen, uuid, { kept, jump, onLost }) {
  return new Promise((resolve, reject) => {
    let result = null;
    const choices = [...kept.get(uuid) ?? []];
    const keeper = new ChoiceKeeper(choices, jump, onLost);
    const stopListening = () => {
      Hooks.off("dnd5e.preAdvancementManagerComplete", hook);
      Hooks.off("dnd5e.preAdvancementManagerRender", renderHook);
    };
    let isFinished = false;
    const finish = async () => {
      // Undoing the pages a second time would find nothing, and lose the choices.
      if (isFinished) return;
      isFinished = true;
      stopListening();
      try {
        // Pages that weren't reached this time keep the choices from before.
        kept.set(uuid, [...await takeChoices(manager), ...choices]);
      } catch (error) {
        // The character is fine without them. Going back would only start this window afresh.
        console.error(`${ID} |`, error);
        kept.delete(uuid);
      }
      resolve(result);
    };
    const renderHook = Hooks.on("dnd5e.preAdvancementManagerRender", (rendering) => {
      if (rendering === manager && manager.step?.flow) keeper.prepare(manager.step);
    });
    const hook = Hooks.on("dnd5e.preAdvancementManagerComplete", (completed, updates, toCreate, toUpdate) => {
      if (completed !== manager) return;
      result = { ...updates, items: [...toUpdate, ...toCreate] };
      // With nothing to choose, the window never opens and so never closes.
      if (!manager.rendered) finish();
      return false;
    });
    let firstPage = null;
    manager.addEventListener("render", () => {
      firstPage ??= manager.step;
      spaceButtons(manager.element.querySelector("nav"));
      if (manager.step === firstPage) leadBack(manager);
      showLost(manager, keeper.lost(manager.step?.flow));
    });
    manager.addEventListener("close", finish, { once: true });
    onOpen(manager);
    manager.render({ force: true }).catch((error) => {
      stopListening();
      reject(error);
    });
  });
}

/** On the first page the user sees, put our Back button where later pages have the system's Previous. */
function leadBack(manager) {
  const nav = manager.element.querySelector("nav");
  // Pages the system filled in by itself come before this one, with nothing to choose.
  nav.querySelectorAll('[data-action="previous"], [data-action="restart"]').forEach((button) => button.remove());
  addBackButton(nav, nav.firstElementChild, () => manager.close({ skipConfirmation: true }));
}

/** Above the page, list the earlier choices that no longer fit. */
function showLost(manager, lost) {
  const step = manager.element.querySelector(".step");
  if (!lost.length || !step) return;
  const list = document.createElement("div");
  list.className = `${ID}-broken`;
  list.setAttribute("role", "alert");
  list.append(...lost.map((text) => Object.assign(document.createElement("p"), { textContent: text })));
  step.before(list);
}

/**
 * Gray out the abilities a background can't raise and, if the GM allows it, add
 * the Customize switch that opens all six. It changes only this character's copy
 * of the background.
 */
export function changeBackgroundScores(flow, element, { customize }) {
  const { advancement } = flow;
  if (advancement.item.type !== "background" || !advancement.configuration.points) return;
  element.classList.add(`${ID}-background`);
  if (!customize) return;

  if (!originalLocks.has(flow)) originalLocks.set(flow, [...advancement.configuration.locked]);
  const original = originalLocks.get(flow);
  const list = element.querySelector(".ability-scores");
  if (!list || !original.some((key) => ABILITIES.includes(key))) return;

  const text = (tag, key) => {
    const node = document.createElement(tag);
    node.textContent = game.i18n.localize(key);
    return node;
  };
  const toggle = document.createElement("slide-toggle");
  toggle.checked = !advancement.configuration.locked.size;
  toggle.setAttribute("aria-label", game.i18n.localize("IMPROVED_CHARGEN.Wizard.Customize.Label"));
  toggle.addEventListener("change", async (event) => {
    // The window saves its form on every change, and this switch is not part of that form.
    event.stopPropagation();
    // Hand back the points already placed, because they may not be allowed any more.
    await advancement.reverse(flow.level);
    advancement.updateSource({ "configuration.locked": toggle.checked ? [] : original });
    await advancement.apply(flow.level, {}, { initial: true });
    await flow.render();
  });
  const label = document.createElement("div");
  label.append(
    text("strong", "IMPROVED_CHARGEN.Wizard.Customize.Label"),
    text("span", "IMPROVED_CHARGEN.Wizard.Customize.Hint")
  );
  const row = document.createElement("div");
  row.className = `${ID}-customize`;
  row.append(label, toggle);
  list.before(row);
}
