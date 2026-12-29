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
  order3: "IMPROVED_CHARGEN.Wizard.Method.Order3"
};

/** How many d6 each rolling method rolls for one score. The best three count. */
export const DICE = { best3: 4, order3: 3 };

/** Every template, loaded with the scripts so that the two always match. */
export const TEMPLATES = ["name", "ability-scores", "score-rolls", "classes", "spells", "equipment", "character-image", "wizard-options"]
  .map((name) => `modules/${ID}/templates/${name}.hbs`);
