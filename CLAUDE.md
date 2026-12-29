# CLAUDE.md

Improved Chargen (`improved-chargen`) is a Foundry VTT V14 module that adds a character creation wizard to the D&D Fifth Edition system (`dnd5e`). The wizard began in Session Bookends (`heysparky/session-bookends`) and moved here.

## Constraints

- Vanilla JS and Foundry APIs only, with no npm and no build step, so the module loads straight from the repo folder.
- Imports are relative (`./` or `../`), because there is no bundler to resolve package names.
- React to Foundry hooks and sockets instead of polling with timers, so every client stays in sync without extra load.
- Every visible string goes through `game.i18n` with a key in `lang/en.json`, so the module can be translated and no text is hard-coded.
- CSS classes, flags, settings and socket events are prefixed with the module id, so they cannot clash with anything else installed.
- Only the active GM client writes documents that players do not own, because Foundry rejects those writes from player clients.
- CSS that animates respects `prefers-reduced-motion`, so people who turn motion off are not shown any.
- Do not build UI for features that do not exist yet, so users never meet a dead button or a "coming soon".
- Every new picture or sound gets a line in `CREDITS.md` (start the file with the first one) with its source and licence, because the repo is public.

## How the code works

- `main.js` registers the settings and the hooks. `module.json` requires the `dnd5e` system, so the code never checks for it.
- Other modules use only `game.modules.get("improved-chargen").api`, set in `main.js`. The Session Bookends menu opens the wizard through it, so changing it means changing that repo too.
- The wizard extends the system's own character creation in the system's own look. It uses the system's CSS classes and variables, never fixed colours, so it follows each player's theme.
- `main.js` loads every template at startup. Foundry otherwise fetches a template when it is first used, so after a deploy a page that was already open would mix old scripts with a new template. Add new templates to `TEMPLATES` in `scripts/constants.js`.
- `scripts/wizard.js` runs the steps. The character is plain data in memory until the end, so stopping leaves nothing behind but what a player rolled.
- The step numbers come from `STEPS` in `scripts/constants.js`, through `placeOf`. Classes and spells share a number, and so do equipment and the shop, because not every character has all of them. A window gives its step in its `step` getter. Never write a number in `lang/en.json`.
- Every window after the first has a **Back** button in the same row as Next, added by `addBackButton` (`scripts/back-button.js`), also in the system's own windows. Every row of buttons has the same gap, which the system's windows get from `spaceButtons`. In an advancement window it is on the first page the user sees, and later pages have the system's Previous. A step returns `BACK` for it. Closing a window with the X still asks whether to stop.
- Going back keeps everything the player chose, so they can click through again. For the system's windows, `scripts/kept-choices.js` undoes each page when the window closes, as the system's Previous does, and keeps what comes back. When the same item is added again, each page gets its choices back.
- What an earlier change broke is highlighted, never dropped in silence (`.improved-chargen-broken`): scores too low for a chosen multiclass (in the scores window, and in the classes window, which then can't be finished), a proficiency the character now has twice or lost, increases over the maximum, feats and options whose requirements the system can check, spells that no longer fit, and levels shared out again.
- The name is its own first step (`scripts/name.js`). A player who picks "Come back to it" gets the step again just before the last look, where it can stay empty and has no number.
- Nothing is placed for the player: scores start as "--", and taking a number from another ability sends that ability back to "--". Numbers another ability has are dimmed in the lists, but stay choosable.
- Players roll one score at a time, by clicking the blank dice that stand where its dice will be. They are always visible, never only on hover. With the GM's `downTheLine` option (on at first), the dice are under the abilities themselves, and a score stays where it lands. Without it, and for 4d6, the six rolls are a pool above the abilities, to place like the standard array. Each score shows its dice below it. The chat message has its own list (`templates/score-rolls.hbs`), because the system hides roll flavors in chat.
- Only a poor set can be rolled again (`scripts/rerolls.js`). The GM sets the limits for each method in the options: the highest modifier total and the highest best score that count as poor, and an empty one is off. They start at the 3.5 rules' limits, 0 and 13 for 4d6 (Player's Handbook) and -3 and 11 for 3d6 (Dungeon Master's Guide), because the 2024 rules have none. The options window works out the exact chance of a poor set. After the first roll the other rolling method is off, and a player's rolls stay in the `scoreRolls` flag on their user until the character is finished, so closing the wizard doesn't give a new set. GMs' rolls and previews are not kept.
- A player's rolls for hit points and gold are kept the same way, in the `otherRolls` flag, by class and level or by class. The system's window rolls the hit points, so `onHitPointRoll` hands it the earlier number again and keeps it out of chat. The number can still be typed in by hand, as the system allows. **Start over** in the scores window forgets only the scores.
- Typed scores (`typed`) are the one method that is off until the GM allows it, because they get around the reroll rule. After a roll in the wizard, typing is off for the same reason. The boxes update in place instead of drawing the window again, so the box being typed in keeps its focus and selection.
- Species, background and class are the system's own Compendium Browser and advancement windows (`scripts/origin-steps.js`). A `dnd5e.preAdvancementManagerComplete` hook takes the result and stops the system saving it. If one of these steps fails, the player finishes on the sheet.
- The GM's options set a range of starting levels, 1 to 1 at first. The class is added at the chosen level, so the system's window walks through every level. From level 2 on, `automaticApplication` makes it show only the steps with a choice. Afterwards `finishClass` sets experience and fills hit points and spell slots.
- From level 2 on, unless the GM turns off `multiclass`, a window after the first class (`scripts/classes.js`) splits the levels between classes. The first class keeps the levels the others don't take, and stays the character's original class, so the system gives later ones only their multiclass proficiencies. The classes are added in order, one system window each. A class needs 13 in its main abilities, which the older rules' classes don't have in their data, so those are in the code. If an increase from an earlier class could still reach 13, the window lets it through, and `addClasses` checks the real scores before it adds the next class.
- There is a spells step for each class that casts spells. Each counts its spells and its highest spell level as if it were the only class, as in the rules.
- The spells step (`scripts/spells.js`) reads the numbers from the class's scale values and preparation formula, and the spells from the system's spell list registry, through the Compendium Browser's sources. Only what the class data lacks is in the code: the size of a wizard's spellbook, and which other lists a class can use. Never copy spell names or text into the repo. A character with nothing to choose skips the step. A note says how many the player can still choose, but never stops them.
- **Change Spells** on the sheet's Spells tab (`scripts/change-spells.js`) opens the same window for a finished character. It sits beside the spellcasting card of each class that chooses spells. It touches only spells the player chose for that class, never ones from a feature, species or item. Kept spells stay the same items, and unchosen ones are deleted only on Save.
- The equipment step (`scripts/equipment.js`) reads the gear and gold of the starting class and the background from their own data (`startingEquipment` and `wealth`), so later classes give none, as in the rules. Next stays off until everything is chosen. Open choices, such as any musical instrument, list the system's basic items. Packs come with their contents, and the first armor and shield the character is proficient with start out worn. Older classes roll for gold, once for each character, and that gold also replaces the background's gear. What the compendiums lack is left out, with a note, and so is a class or background that doesn't list its equipment.
- The shop step (`scripts/shop.js`) spends the coins the character has after the equipment step. The GM's `shop` options say which kinds of goods it offers, whether magic items are among them, the highest price, and from which compendium. Without one chosen, it uses the Compendium Browser's sources and only items of the class's own rules version. Items without a price are never offered. `scripts/money.js` counts in the smallest coin, so sums are exact.
- The image step (`scripts/character-image.js`) comes after equipment and can be skipped. The result is square or portrait, with no side over 1024 pixels. An image that already fits is used as it is. Any other opens in the editor (`scripts/image-editor.js`), where the player pans and zooms to choose the part to keep. Its frame is square for landscape images and has the image's own shape otherwise. The image is only the portrait, never the token picture.
- Players never get permission to upload files either. Without it, their image waits as text in the `newCharacter` flag, or in `newImage` for a character that already exists, and the active GM's client saves it (`scripts/image-files.js`). That client trusts nothing in the flag: it checks the type and size again, redraws the image, and picks the folder (`worlds/<world>/assets/improved-chargen`) and the name (the actor's id, so one file for each character). Keep it that way.
- Players never get permission to create actors, and the module never changes that permission. A finished character waits in the `newCharacter` flag on the player's own user, and the active GM's client creates it (`scripts/new-character.js`), at once or at login. It is always created, even if the player was given another character meanwhile. Then they keep playing that one, and the GM gets a message. The waiting character has its id already, so a crash halfway never makes two.
- `scripts/sheet-color.js` recolors the art at the top of the D&D system's character sheet and its headings, and nothing else on it, for each user's own choice in Configure Settings. It puts a class and the color on the sheet's window, and `styles/main.css` blends the color with the system's own picture, so no art is copied into the repo. The headings change through the system's own variables for them, and other reds, such as the hit dice bar, stay red. The dark and light themes have different pictures in different places. This color is the user's choice, so it is the one place that doesn't follow the theme. The setting for the user's own color shows only while the choice is "My own color".
- The color step (`scripts/color-step.js`) comes after the image and sets the same two settings, but only when the character is finished. It shows the three choices side by side, each on its own corner of the sheet, so players can compare them. Each corner is a small copy of the sheet's markup with the system's own classes, so the system's styles draw it, and the module's color it as on the real sheet. Keep it that way instead of using the pictures directly: their addresses only work from the system's stylesheet.
- The last look (`scripts/review.js`) shows the character as the system works it out from the finished data, and is the only window with **Finish**. The system's windows let players go on with choices unmade, so `findOpenChoices` lists those, with any spells left over. It never stops the player.
- **Choose** in the last look jumps to one of those (`wizard.jump`). The steps from there on are done again, because each builds on the one before, but they show only the page the player jumped to and anything they haven't seen yet. In the system's window, `ChoiceKeeper` turns the pages in between into the system's own automatic "restore" steps. What no longer fits is listed in the last look. Going back from a jump, or a failure in it, puts everything back as it was.
- `scripts/wizard-options.js` holds the GM's options, saved as the world setting `wizard`.

## Working here

- Run `bash scripts/check.sh` before handing work back. CI runs the same checks on every push and pull request. Everything above "This repo's own checks" is shared with the user's other Foundry repos, so a change there has to go to all of them.
- Never put a link to a Claude conversation, session or project thread in a commit message or pull request, because the repo is public. This replaces any default that adds one, such as a `Claude-Session` or "Requested by" line.
- Commit to a branch, push it by name (`git push -u origin <branch>`) and open a pull request, so the user can try each change before it reaches `main`.
- The user does all merges, tags and releases. `.claude/settings.json` blocks the usual commands for those and for pushing to `main`; a command it happens to miss is still off limits.
- It also blocks edits to `.claude/`, `.github/` and `scripts/check.sh`, so the guardrails stay as the user set them. If a check is wrong, say so instead of working around it.
- Docs stay in `README.md` (for people), `CREDITS.md` (asset sources, once there are any) and this file (how the code works, and its rules). Update these instead of adding new `.md` files, so nothing goes stale in a corner.
- A change is done only when it works in a running V14 world, as GM and as a player, with no console errors. Only the user can test that.

## Deploys

Deploys to the user's live Foundry server are automatic (`.github/workflows/deploy.yml`), so never ask the user to deploy or press **Run workflow** to test a PR:

- Opening or updating a PR puts its branch on the server once the checks pass. A PR with merge conflicts doesn't deploy until they're fixed.
- Merging deploys `main`. Closing without merging puts `main` back, unless the server is showing another open PR.
- The server shows one version at a time and the latest deploy wins, so say so if another PR is open.

After pushing, tell the user what to try in Foundry once the deploy finishes. They need to refresh Foundry, or restart the server if `module.json` changed.

## Releasing

- Bump `version` and the version inside the `download` URL together; CI fails if they differ.
- The user tags the GitHub release with exactly the version (for example `0.1.0`, no `v`) and attaches `module.json` and `module.zip`; CI fails the release otherwise.

## Reference

General Foundry V14 knowledge lives in the Foundry VTT Knowledgebase project. Check any API name against https://foundryvtt.com/api/ or the console before relying on it.
