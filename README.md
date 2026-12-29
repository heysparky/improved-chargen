# Improved Chargen

A Foundry VTT v14 module that adds a step-by-step character creation wizard to the D&D Fifth Edition system, in the system's own look.

- It asks for the character's name first, and a player who isn't ready can come back to it at the end.
- Ability scores are next, by standard array, point buy, 4d6 keep the best three, or 3d6. Every roll shows its dice, in the window and in chat. Players roll one score at a time. The GM chooses whether 3d6 goes down the line, each roll staying with its ability, or makes six numbers to place freely. Only a poor set can be rolled again, and the GM sets what counts as poor: by default, modifiers that add up to 0 or less or no score above 13 for 4d6, and -3 or less or no score above 11 for 3d6. Then come species, background and class, using the system's own windows.
- Every step after the first has a **Back** button. Going back keeps the choices already made, and highlights any that a change has broken, such as an ability score that is now too low for a second class.
- Players start it with **Create Character** in the Actors tab or on a blank character sheet. With [Session Bookends](https://github.com/heysparky/session-bookends), they can also start it from **My character** on its menu.
- Players don't need permission to create actors. The GM's Foundry creates the finished character for them, or does it when the GM next logs in.
- Characters can start above level 1. The GM sets the lowest and highest starting level, and the class step then goes through every level: hit points, subclass, ability score increases or feats, and other choices.
- From level 2 on, players can multiclass, unless the GM turns that off. They choose the classes and split the levels between them, and each class then goes through its own choices and spells. Each class needs a score of 13 in its main abilities, as in the rules.
- The GM chooses what players can do in **Game Settings > Configure Settings > Improved Chargen > Character Creation Options**, and can preview the wizard there without saving anything.
- Characters whose class casts spells choose cantrips and spells next, by level, from their class's list in the compendiums they can see. Wizards fill a spellbook and mark which spells are prepared. To fix or change them later, **Change Spells** on the character sheet's Spells tab opens the same window with the current choices.
- The last step helps players add a picture of their character: PNG, JPEG or WebP, up to 1024 × 1024 pixels, square or portrait. A landscape or larger image opens in a small editor, where they pan and zoom to choose the part to use. They can skip it. The picture becomes the portrait on the character sheet, and the token stays as it was.
- Players can add that picture without permission to upload files, because the GM's Foundry checks and saves it for them. Everywhere else, Foundry's own upload permissions apply as usual. Pictures are saved in the world's folder, under `assets/improved-chargen`.
- Starting equipment is chosen on the character sheet afterwards.
