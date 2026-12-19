# Chrome Web Store: what to paste into each field

## Package
Upload `app/build/margin-extension.zip` (make it with `sh store/package.sh`).

## Store listing

**Description**

Margin turns the lines worth keeping into sticky notes.

Hold Command while you highlight text on a web page. It becomes a sticky note on your screen, with a link back to the page. Each website gets a note design tinted with a colour from the site, so you recognise where an idea came from.

- Save by holding Command, from the right-click menu or with the Save note button
- Hold Command and double-click a blank spot to write your own note
- Drag notes anywhere and stack them into groups
- Search and filter by website in the Margin window
- Deleted notes go to your Trash or Recycle Bin

IMPORTANT: this extension works only together with the free Margin app for Mac (Apple chip, macOS 14 or later) or Windows. Download it from https://joharapurkar.com/margin/

Your notes stay on your computer. There is no account.

**Category:** Workflow and planning (under Productivity)
**Language:** English
**Store icon:** `app/extension/icons/128.png`
**Screenshots:** `store/screenshot-1.jpg`, `screenshot-2.jpg`, `screenshot-3.jpg`
**Small promo tile:** `store/promo-small.jpg`
**Homepage and support:** https://github.com/papihaj/margin and https://github.com/papihaj/margin/issues

## Privacy

**Single purpose**

Save text the user highlights on web pages as sticky notes in the Margin app on the same computer.

**Permission justifications**

| Permission | Justification |
|---|---|
| activeTab | Reads the highlighted text in the current tab when the user holds Command to save or start a note, uses a shortcut they set or the right-click item, or clicks the toolbar button. |
| scripting | Adds the script that reads the highlight and shows the Save note button and the blank note on the page. |
| contextMenus | Adds "Save as sticky note" for highlighted text and "See all notes" on the toolbar button. |
| storage | Remembers which tabs are turned on, and keeps an unsaved typed note for 7 days. |
| Host permissions (all websites) | Saves a highlight made while Command is held, keeps the Save note button working as the user moves between pages in a tab they turned on, and downloads the page's icons and preview picture to choose the note's colour. |
| Host permission (127.0.0.1) | Sends notes to the Margin app running on the user's own computer. |

**Remote code:** No, I am not using remote code.

**Data usage:** tick **Website content** and **Web history** (the addresses and titles of pages the user saves from). Tick all three certification boxes only after reading them and agreeing that they are true.

**Privacy policy URL:** https://github.com/papihaj/margin/blob/main/PRIVACY.md

## Distribution
Free, public, all regions. Choose **Unlisted** if you only want people with the link to find it.

## Test instructions

This extension needs the companion Mac app (Apple chip, macOS 14 or later).

1. Download Margin.dmg from https://github.com/papihaj/margin/releases/latest and drag Margin to Applications.
2. Open Margin. macOS will block it the first time: open System Settings > Privacy & Security and click Open Anyway.
3. In Chrome, open http://127.0.0.1:4777/demo
4. Hold Command while you highlight a sentence. A sticky note appears on the screen.
5. Hold Command and double-click a blank spot on the page, type a note and press Return.
6. Click the Margin toolbar button, highlight text and click Save note.

No account or password is needed.
