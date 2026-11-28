# <img src="assets/icon.svg" width="32" alt="" align="top"> margin

keep the lines worth keeping.

highlight text on any page, press `⌥ S`, and it becomes a sticky note on your screen, with a link back to where you found it.

a test version. needs macos 14.

<img src="assets/demo-x.jpg" width="100%" alt="A highlighted paragraph in the browser with a new sticky note beside the cursor">

## a note for every site

each note takes its highlight colour from the site it came from, and each new site gets its own paper. you remember where an idea came from before you read it.

<img src="assets/notes.png" width="100%" alt="Four sticky notes from x.com, anthropic.com, huyenchip.com and karpathy.github.io, each with a different paper and colour">

<table>
<tr>
<td width="50%"><img src="assets/demo-anthropic.jpg" alt="Saving a line from an Anthropic article"></td>
<td width="50%"><img src="assets/demo-huyen.jpg" alt="Saving a line from Chip Huyen's article"></td>
</tr>
<tr>
<td width="50%"><img src="assets/demo-karpathy.jpg" alt="Saving a line from Andrej Karpathy's blog"></td>
<td width="50%"><img src="assets/demo-side.jpg" alt="Notes arranged and grouped at the side of the screen"></td>
</tr>
</table>

## use

- `⌥ S` with text highlighted: save it. the note appears at your cursor.
- `⌥ S` with nothing highlighted: write your own, then press enter.
- **drag** a note: put it anywhere, on any screen.
- **drop** one right on top of another: group them. a group moves together.
- hold `⌥` and drag: take the top note out of a group.
- **click** the words to edit, or the link to go back to the page.
- **✕**: delete. you have 24 hours to bring it back.
- `⌃ ⌥ L`: hide or show your notes.

## the window

`⌃ ⌥ N`, or the note in your menu bar. search, filter by site, restore deleted notes.

<img src="assets/window.png" width="100%" alt="The Margin window with search, website filters and four notes">

## 64 papers

washi tape, push pins, boarding passes, receipts, bookmarks and more. all light, with one colour each.

<img src="assets/types.png" width="100%" alt="Twelve of the note types">

see them all in [`prototypes/note-types`](prototypes/note-types/index.html): download the repo and open `index.html`.

## start

needs node 20 and the xcode command line tools.

```sh
cd mock-app
./start.sh
```

then add the extension to your browser:

1. open your extensions page and turn on developer mode if there is a switch for it.
2. choose **load unpacked** and pick `mock-app/extension`.
3. pin **margin** to the toolbar, and reload the tabs you had open.

each browser profile needs its own copy. it has been used in ardia and tested in chromium. zen and firefox builds are untested; see the [full guide](mock-app/README.md).

## your notes

they stay on your computer, in `mock-app/data/notes.json`. saving a highlight also fetches that page's icon and preview picture, to pick its colour.

## develop

```sh
cd mock-app
node --test test/*.test.mjs   # the note service
```

| folder | what's in it |
|---|---|
| `mock-app/extension` | saving from the browser, and the note designs |
| `mock-app/server` | the local note service |
| `mock-app/desktop` | the mac app: notes, window and menu bar |
| `mock-app/ui` | the pages the app shows |
| `prototypes` | the gallery and earlier explorations |
