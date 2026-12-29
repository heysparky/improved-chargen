export const ID = "improved-chargen";

/** The six abilities, by the keys the D&D system uses. */
export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];

/** The highest level a character can have. */
export const MAX_LEVEL = 20;

/** Ways to get ability scores, in the order players see them. */
export const METHODS = {
  array: "IMPROVED_CHARGEN.Wizard.Method.Array",
  points: "IMPROVED_CHARGEN.Wizard.Method.Points",
  best3: "IMPROVED_CHARGEN.Wizard.Method.Best3",
  order3: "IMPROVED_CHARGEN.Wizard.Method.Order3",
  typed: "IMPROVED_CHARGEN.Wizard.Method.Typed"
};

/** What the shop can sell, in the order players see it, and whether it does until the GM says otherwise. */
export const SHOP_KINDS = {
  weapons: { label: "IMPROVED_CHARGEN.Wizard.Shop.Kind.Weapons", initial: true },
  armor: { label: "IMPROVED_CHARGEN.Wizard.Shop.Kind.Armor", initial: true },
  gear: { label: "IMPROVED_CHARGEN.Wizard.Shop.Kind.Gear", initial: true },
  tools: { label: "IMPROVED_CHARGEN.Wizard.Shop.Kind.Tools", initial: true },
  containers: { label: "IMPROVED_CHARGEN.Wizard.Shop.Kind.Containers", initial: true },
  poisons: { label: "IMPROVED_CHARGEN.Wizard.Shop.Kind.Poisons", initial: false }
};

/** How many d6 each rolling method rolls for one score. The best three count. */
export const DICE = { best3: 4, order3: 3 };

/**
 * The steps players see, in order. Spells belong to the class step, and the shop to
 * the equipment step, so the numbers are the same for every character.
 */
const STEPS = ["name", "scores", "race", "background", "class", "equipment", "image", "color", "review"];

/** Where a step is in the wizard, such as { step: 2, total: 9 }. */
export const placeOf = (step) => ({ step: STEPS.indexOf(step) + 1, total: STEPS.length });

/** Every template, loaded with the scripts so that the two always match. */
export const TEMPLATES = ["name", "ability-scores", "score-rolls", "classes", "spells", "equipment", "shop", "character-image", "sheet-color", "review", "wizard-options"]
  .map((name) => `modules/${ID}/templates/${name}.hbs`);
