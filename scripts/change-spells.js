import { ID } from "./constants.js";
import { SpellsWindow, createSpellData, getPrepared, getSpellChoices } from "./spells.js";

/**
 * Changing the spells of a finished character, in the same window as the wizard's
 * spells step. Nothing changes until the user saves, and spells they keep stay the
 * same items, with any edits or notes.
 */

/** Let the user change the spells they chose for one of the character's classes. */
export async function changeSpells(actor, cls) {
  const id = `${ID}-spells-${actor.id}-${cls.id}`;
  const open = foundry.applications.instances.get(id);
  if (open) {
    if (open.minimized) await open.maximize();
    return open.bringToFront();
  }
  try {
    const choices = await getSpellChoices(actor, cls, true);
    if (!choices) return;
    const app = new SpellsWindow(null, choices, {
      id,
      window: { title: game.i18n.format("IMPROVED_CHARGEN.ChangeSpells.Title", { name: actor.name }) }
    });
    if (await app.prompt()) await save(actor, choices, app.chosen);
  } catch (error) {
    console.error(`${ID} |`, error);
    ui.notifications.error("IMPROVED_CHARGEN.ChangeSpells.Failed", { localize: true });
  }
}

async function save(actor, choices, chosen) {
  const changes = { create: [], delete: [], item: [] };
  for (const spell of choices.spells) {
    // The sheet may have changed while the window was open.
    const item = actor.items.get(spell.item?.id);
    if (!chosen.has(spell.uuid)) {
      if (item && choices.current.has(spell.uuid)) changes.delete.push(item.id);
    } else if (!spell.item) changes.create.push(await createSpellData(choices, spell, chosen));
    else if (item && spell.level > 0 && !choices.knows) {
      const prepared = getPrepared(choices, spell, chosen);
      if (item.system.prepared !== prepared) changes.item.push({ _id: item.id, "system.prepared": prepared });
    }
  }
  if (Object.values(changes).some((list) => list.length)) await actor.performBulkUpdate(changes);
}
