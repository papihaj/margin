# Learn, a test version

Highlight something you are reading, save it as a flashcard, check the card, and review it from a stack on your desktop.
This is a mock to try the interactions. It is not ready for daily use.

## Start it

You need macOS 14 or later, Node.js 20 or later, the Xcode command line tools, and Ardia, Chrome, Zen or Firefox.
Cards are written by Claude through your `claude` command line login, so each saved card uses your plan.

In this folder, run `./start.sh`.

### Ardia

Open **Settings → Extensions → Load Unpacked Extension** and pick the `extension` folder.
Learn has not been tested inside Ardia itself, only in Chromium, the engine Ardia is built on.

### Chrome

Open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and pick the `extension` folder.
Check the shortcut at `chrome://extensions/shortcuts`.

### Zen or Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Press **Load Temporary Add-on** and pick `build/firefox/manifest.json` in this folder. `start.sh` creates it.

The browser removes a temporary add-on when it quits, so load it again after a restart.
Check the shortcut at `about:addons`, under the gear, **Manage Extension Shortcuts**.

## Turn it on for a tab

Learn is off in every tab until you click its button there. Pin the button to the toolbar, as it starts in the extensions menu.

- **Click the button** to turn Learn on for that tab. The button shows **on** and a note appears on the page.
- It stays on in that tab as you move between pages, until you click the button again or close the tab.
- After a browser restart or an extension reload, every tab is off.
- While a tab is off, Learn runs nothing in it. The browser's own pages and its add-on store cannot be read, and the button shows **!** there.

Try it on <http://127.0.0.1:4777/demo>.

## Make a card

1. Highlight some text in a tab where Learn is on, and click **Save card**.
2. A small card about the highlighted idea appears on the page. Click the question or the answer to change it. Changes save as you type.
3. Press the green check and the card flies off the page to your desktop stack. Enter does the same, unless you have clicked or typed somewhere else.

✕ or Escape puts the card away. It stays waiting.
Words the service has not confirmed are kept in the browser for 7 days. They come back when Learn is on, or when you save the same highlight.
If the card changed meanwhile, you choose which words to keep.

A card you have not checked is **waiting**. It never joins your deck by itself, and it is not reviewed or exported.
Waiting cards are at the top of the Learn window. Saving the same highlight again shows the card on the page, ready to check.

⌥S, and right-click → **Save to Learn**, save the highlight in any tab, on or off. They do this once and leave the tab as it was.
If another add-on already uses ⌥S, it gets the key and Learn does not. Clear it there, or give Learn a different key.

## Write your own card

Press ⌥S with nothing highlighted. A blank card appears. Type the question, press Tab, type the answer and press Enter.
Claude is not used, and the card joins your deck at once. If you close it first, the words come back the next time you do this.

## The stack on your screen

The stack is always on screen, in front of your other windows.

- **Take a card** by clicking the stack, or press ⌃⌥L from anywhere.
- **Move it** by dragging the resting stack, or the top strip of a card, anywhere on any screen. It stays where you drop it.
- **Put it back** by dropping it near the bottom right corner.
- **Collapse it** with **▤ Learn → Collapse cards**. Press ⌃⌥L, or choose **▤ Learn → Show cards**, to bring it back.
- **Quit** from the **▤ Learn** menu, or with **Quit Learn** in the Learn window.

The stack stays on screen when you finish. When nothing is due, click it to go through all your cards again.
The stack shows only the words on a card. To change them later, use the Learn window.

An earlier version could switch off your Mac's bottom right hot corner. This version switches it back the first time it starts, which restarts the Dock.
If you have changed that corner in System Settings since, your newer choice stays.

| Command | What it does |
|---|---|
| `./start.sh` | Start with your cards. |
| `./start.sh --reset` | Move your cards to a backup file and start with none. |
| `LEARN_AI=fake ./start.sh` | Try every flow without calling Claude. Card text is made up from the page. |

## Keys and clicks

| Where | Do this | Result |
|---|---|---|
| Browser | Click the Learn button | Turn Learn on or off for the tab |
| Browser | ⌥S | Save the highlight as a card. With nothing highlighted, write your own. |
| Anywhere | ⌃⌥L | Take the card on top of the stack |
| Card | space or click | Show the answer. On the answer it counts as **Got it**. |
| Card | 1 | **Again**. The card comes back soon, and the next one shows. |
| Card | 2 | **Got it**. The next card shows. |
| Card | ⌫ twice | Delete |

## All cards, in one window

Choose **▤ Learn → Open Learn…**, or open <http://127.0.0.1:4777/cards>.
There is one row a card, with the question, the answer, and the address of the page you made it on.
Click any words and type. Changes save themselves. Click an address to open the page in your browser.
A waiting card is marked and has a green check beside it. Deleting shows an **Undo** button for a few seconds. Each press brings back one card. Deleting the card on show moves to the next one.

Words that could not be saved are kept on this computer and opened again, marked **Not saved yet**, to save or discard.
If the card changed meanwhile, you can see the newer words and choose.

## Anki

Press **Export for Anki** in the Learn window. It saves your checked cards to your Downloads folder and shows the file in the Finder.
The file is named after the day, such as `learn-anki-2026-11-27.txt`. A second export the same day gets a new name, so no file is written over.
macOS may ask once whether the program running Learn can use the Downloads folder.

In Anki, choose **File → Import** and pick the file. Cards go into a deck called Learn.
Importing a later export updates them without making copies. Review history does not transfer.

Earlier versions kept Markdown copies of your cards in `my-cards`. Learn no longer reads or changes that folder.

## How it behaves

- A card marked **Again** returns in 10 minutes. One marked **Got it** returns in 1 day, then the gaps grow.
- Going through cards again when nothing is due does not change when they return, unless you mark one **Again**.
- Reviews stop after 10 a day. Set `LEARN_CAP` to change that.

## Updating from the previous version

1. Quit Learn and run `./start.sh` again.
2. The extension reloads itself, or reload it on the browser's extensions page.
3. Reload each tab that was already open, once. The previous version's page code stays attached to those tabs until then, and the new version cannot stop it from outside.

Cards that were still inside their ten minute wait stay waiting, and so do cards you never checked. All other cards stay in your deck.

While you are working on Learn, changed extension files are picked up when you turn Learn on in a tab and no other tab is on.

## Your data

Cards are kept in `data/cards.json` on this computer.
When Claude writes a card, it receives the highlight, the nearby text and the page title.
Learn reads a page's text only when you save a highlight.
Each card keeps the address of its page.
Words typed on a new card that are not saved yet are also kept in the browser for up to 7 days.
If `claude` is not found, saving fails and says so. Made-up cards are only written with `LEARN_AI=fake`.

## Font

Learn uses Avenir Next, which macOS includes. No font is loaded.

## Limits

- In Zen, the shortcut did not run in testing while the cursor was inside a text box.
- This version has not been run in Firefox.
- Learn does not show in full screen.
- A page that watches presses before anything else can still close its own menu when you press a Learn button.
- Text inside embedded frames cannot be saved.
- A page that watches every key before anything else can still see what you type on a new card.
- A page can tell that Learn is on in its tab, from the button and notes it adds.
- Other browser extensions you have installed could read or change your cards through the local service.
- There is no installer, and Learn does not start at login.

## Tests

    node --test test/*.test.mjs   # the card rules, the service and the Anki export
    node test/e2e.mjs             # cards, stack, All cards page and font, in Chromium
    node test/fix-pages.mjs       # lost words, undo and other fixes on the stack and All cards page
    node test/fix-ext-words.mjs   # words typed on a new card are never lost. Also -card, -pages and -closed.
    node test/on-off.mjs          # switching Learn on and off, scrolling and long pages, in Chromium
    node test/self-update.mjs     # picking up changed files, in Chromium
    node test/zen.mjs             # the extension in Zen, with a throwaway profile
    node test/native.mjs          # the Mac app. Quit Learn first. Test windows appear on screen.

The Chromium tests need Playwright. Set `PLAYWRIGHT` to its folder if `import "playwright"` does not resolve.
Set `LEARN_OLD` to a folder holding an older build to have `self-update.mjs` check the upgrade from it.
