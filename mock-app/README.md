# Margin

Highlight something you are reading and keep it as a sticky note with a link to the page.
Put the notes anywhere on your screen.
This is a mock to try the interactions. It is not ready for daily use.

## Start it

You need macOS 14 or later, Node.js 20 or later, the Xcode command line tools, and Ardia, Chrome, Zen or Firefox.

In this folder, run `./start.sh`. Use `./start.sh --reset` to back up your notes and start with none.

## Load the extension

- **Ardia:** Settings → Extensions → Load Unpacked Extension, then pick the `extension` folder. Each profile needs it added separately.
- **Chrome:** open `chrome://extensions`, turn on Developer mode, press Load unpacked and pick the `extension` folder.
- **Zen or Firefox:** open `about:debugging#/runtime/this-firefox`, press Load Temporary Add-on and pick `build/firefox/manifest.json`. Load it again after the browser restarts.

After an update, reload the extension and then reload the tabs that were already open.

## Save a note

| Do this | Result |
|---|---|
| Click the Margin button in the browser | Turns it on or off for the tab |
| Highlight text, then click **Save note** | The exact text and the page's link are saved |
| Highlight text, then press ⌥S or right-click → Save as sticky note | The same, in any tab |
| Press ⌥S with nothing highlighted | Write your own note. Enter saves it with the page's link. |

A highlight longer than 2,000 characters is cut to that length. A new note appears beside your cursor, ready to drag.
Saving the same text from the same page again brings that note to your cursor.

## How a note looks

Every note has a neutral off-white background. One main colour from the site is used for its highlights, such as the tape, pin, fold or lines.
The colour is chosen from the site's icon, preview picture and page. A dark colour is lightened, and no note or page has a dark background.
Notes from one site match, and each new site gets another of the 64 paper types.
See them all in `../prototypes/note-types/index.html`.

## The notes on your screen

| Do this | Result |
|---|---|
| Drag a note | Put it anywhere, on any screen. A pile moves together. |
| Drop it right on top of another note | They become a pile and take the look of the note underneath. Notes that are only close or partly overlapping stay separate. |
| Click the small number on a pile | Shows the next note in the pile |
| Hold ⌥ and drag a note | Takes the top note out of its pile, and it gets its own look back |
| Click the words | Change them. Changes save as you type. |
| Click the link | Opens the page |
| Click ✕ | Deletes the note at once. It is kept for 24 hours. |
| ⌃⌥L | Hides or shows the notes |
| ⌃⌥N | Opens all your notes in one window |
| **Menu bar note icon → Gather notes on this screen** | Lines the notes up on the screen your pointer is on |

## The Margin window

Press ⌃⌥N, choose **Open Margin** from the note icon in the menu bar, right-click the browser button and choose **See all notes**, or open <http://127.0.0.1:4777/notes>.

- **Notes:** search, pick a website, edit and delete. Press ⌘A to select every note shown, or ⌘-click to choose some, then press ⌫. **Undo** or ⌘Z brings them back.
- **Deleted:** restore a note within 24 hours. After that it is removed for good, or at the next start if Margin is not running then.
- **Settings:** the keys, and in the Mac window, show or hide, gather and quit.

## Your data

Notes are kept in `data/notes.json` on this computer. Your notes are not sent anywhere. Saving a highlight also fetches that page's icon and preview picture from its website, to pick the note's colour.
The first start copies each earlier flashcard's highlight into a note. `data/cards.json` is left as it was.

## Tests

    node --test test/*.test.mjs

They cover saving, grouping, deleting and restoring in the note service. The browser extension and the Mac app have no automated tests.
