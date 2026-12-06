<!-- English release notes, shown in the app when it is in English. Same sections as CHANGELOG.md; a version missing here is shown in French. -->
## v2.6.0

### Taktik speaks three languages: French, English and Spanish

After English in 2.5.0, here comes Spanish: the whole app now exists in three languages, picked with the small globe at the top of the sidebar (or **Auto**, which follows the game's language). Everything is translated: settings, setup assistant, fight recap, farm list, tracker window, OBS overlay and heads-up display.

- **Game in Spanish**: the app reads Spanish logs (spells, damage, heals, armor, loot, kamas) and, with the language on **Auto**, switches to Spanish by itself.
- **Game names**: items, spells and classes under their official Spanish names.
- **What's new**: in Spanish, it shows in English until it's translated.

### Improvements

- **Language picker**: it shows the language's code (FR, EN, ES), readable even in a narrow sidebar.
- **Sidebar**: in a short window, it tightens instead of scrolling, and a label that's too long ends with "…" instead of widening it.
- **Heads-up display guide**: its text is now translated; it stayed in French.

## v2.5.0

### Taktik speaks English

The whole app is now available in English: settings, setup assistant, fight recap, farm list, tracker window, OBS overlay, heads-up display and what's new.

- **Choosing the language**: the small globe next to **Taktik**, at the top of the sidebar, and on the very first page of the setup assistant.
- **Auto** (the default): the app follows your game's language as soon as it spots it in the game's logs, otherwise Windows' language. You can also pick French or English yourself.
- **Game names**: items, spells and classes show under their official English names, in the recap as well as in the farm list and build import.
- **Live switch**: changing the language updates every open window, without restarting the app.
- Monster names stay as the game writes them in its logs.

### Fixes

- **OBS & diagnostics**: in a short window, the note about Ankama at the bottom of the page no longer runs over the **Setup** card; the page scrolls instead.

## v2.4.3

### Farm list icons show up much faster

- **Icon loading**: the first time an item shows, its icon is downloaded. They used to come one at a time, and the window waited for the last one before showing any: a well-filled list could stay without icons for about ten seconds. They're now downloaded several at once and appear as they arrive.
- **Farm tracker window**: it updates as soon as icons arrive, even when the fight recap asked for them. Before, it could stay without icons until the list's next change.
- **Support the project**: a link to Taktik's Ko-fi page, for anyone who wants to give it a boost.

## v2.4.2

### Turn the OBS overlay off in one click

- **OBS overlay**: a new switch in **Display**. Off, the OBS source shows nothing at all (no spells, no damage counter), without having to remove it from your scene. Turn it back on and everything returns with the next spell.
- The **heads-up display** isn't affected: it keeps working whether the OBS overlay is on or off.

## v2.4.1

### The item pack arrives by itself, no restart needed

With 2.4.0, the app downloaded the items, recipes and their icons at launch, but only used them from the next launch. Sometimes it took two or three restarts before the loot icons showed or a build could be imported.

- **Used right away**: as soon as the pack is downloaded, the recap, the farm list and the tracker window update by themselves. No need to restart the app.
- **Slow connections**: the download now gets all the time it needs. If it fails (connection not ready yet, a drop…), it's tried again by itself a few minutes later.
- **Pack status**: in **OBS & diagnostics**, the **Setup** card shows the icon and item pack's version, the download in progress or the error, if any.
- **Importing a build**: until the item pack has arrived, the import says so clearly instead of calling every piece of gear unknown.

## v2.4.0

### New: loot and the farm list

Taktik no longer stops at damage: it now records what you pick up and helps you farm what you need. The fight recap shows each fight's loot, and a **farm list** follows your progress item by item. It knows the recipes, can import a build from a link, and can be followed in a small window above the game.

### Getting started in 5 steps

- **1. Open the farm list**: the **Farm list** button in the main window, under **Fight recap**. It's also at the very top of the recap's left column, with its completion percentage.
- **2. Add an item**: type its name in **Search for an item** (accents are optional), pick it from the suggestions, enter the quantity, then **Add**. Quicker: in a fight's loot, click an item to add it.
- **3. For gear to craft**, the recipe panel opens: pick the **target rarity**, keep **Break down to raw resources** ticked to only farm what drops or is gathered, and enter in **have** what's already in your bag. **Add** puts it under **To craft**, with all its resources in the list.
- **4. Or import a whole build**: paste the link of a **Wakfuli** or **Zenith** build in **Import a build**, tick the gear you want, choose **Craft** or **Farm the item** for each, then add them. They're grouped in a card of their own, named after the build.
- **5. Go farm**: each item you receive moves the list forward by itself. **Open the tracker** shows a small always-on-top window, with a progress ring per item and its name on hover.

### Loot in the fight recap

- Each fight won shows a **Loot** card: the items picked up at the end of the fight with their icon and quantity, and the **kamas** earned.
- The loot is your **accounts'** (the game writes "You picked up", without saying which hero got it): so it's shown for the fight, not for each character.
- The items of your farm list carry a **Farm** badge. Click another item to add it to your list.

### What moves the list forward

- **Counted by itself**: everything the game announces as received. That covers fights, gathering, opened dungeon chests, **auction house purchases**, **crafted** items and what **another player gives you in a trade**.
- **Not counted**: the game writes nothing when you put an item in or take it out of a **haven bag chest**. A trade between two of your own characters isn't counted either, since those items already were when they were picked up.
- The **Owned** counter can still be edited by hand to match your inventory (items you already had, sold, used…).
- Ingredients used up by a craft are **not** taken off: crafting a step of your recipe doesn't set your progress back.

### Items to craft

- Recipes and item rarities come from Ankama's official public game data.
- Each item under **To craft** **unfolds** (▸) to show its resources, with what you have and what it takes.
- Every rarity of an item is offered. A version **without a recipe** (a drop) has a dashed border. When a recipe takes the item's lower version (a Legendary that takes its Mythical), its rarity is shown.
- In the recipe panel, click a **craft step** you've already made to say you no longer need it: what it took to make is taken off.
- **→ Farm the item** swaps an item to craft for the item itself (to get it as a drop), and **→ Craft** does the opposite, in one click.
- **Not needed anymore** removes the item and everything it needed. A resource that's also used for something else keeps the share it needs there.

### Imported builds

- Each imported build has its own card: name, level, **bracket** (186-200, 216-230…), the site it comes from and its overall progress.
- **Open the build ↗** shows it in your browser.
- **⟳ Resync** reads the build again from its site after a change. Your choices from last time are kept, new gear is flagged "new", gear that left the build is listed. Confirming replaces what came from the build, never counting anything twice. Your counts and what you hid are kept.
- **Not needed anymore** on the card removes everything that came from the build.
- The same piece of gear in two builds counts for each of them.
- Stratfu doesn't let other apps read its builds: its links can't be imported.

### Organising the list

- Click a build's header to **collapse** or expand it. That's remembered from one opening to the next.
- **Drag and drop**: grab an item by its handle (⋮⋮) to move it, put it in a build or take it out.
- The **eye** hides an item, an item to craft or a whole build from the tracker window, without removing it from the list.
- **All resources** shows, whenever you want, every resource your crafts need, added up.
- The list is saved in `farm_list.json`, next to your settings. If saving fails, a message tells you.

### Other changes

- Item icons are downloaded when needed, the first time an item shows, then kept on your computer.
- A note at the bottom of the settings reminds you that Taktik is an unofficial app, not affiliated with Ankama.
