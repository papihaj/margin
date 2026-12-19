# Margin privacy policy

Last updated: 18 December 2026

This covers the Margin browser extension and the Margin app for Mac and Windows.

## What the extension handles

| Information | When | Why |
|---|---|---|
| The text you highlight, or type into a new note | When you save it | To make your note |
| The address and title of that page | When you save a note or start a new one | So the note can link back to the page |
| The page's colours, icons and preview picture | When you save a note or start a new one, even if you then cancel | To choose the note's colour |
| Whether you held ⌘ (Ctrl on Windows) while highlighting | On web pages while the extension is installed. Nothing is read or sent unless you do | To save that highlight |
| Whether you have highlighted something | Only in tabs where you turned Margin on | To show the Save note button |

A note you started typing but did not save is kept in your browser. It is removed
after 7 days, the next time you use Margin.

Margin skips password boxes, including ones switched to show their text, boxes
marked for one-time codes or card details, and text that is hidden on the page.

## Where it goes

Your notes are sent only to the Margin app on your own computer, at the address
`127.0.0.1`. The app keeps them in `~/Library/Application Support/Margin` on a
Mac, or `%APPDATA%\Margin` on Windows.

To choose a colour, your browser downloads the page's icons and preview picture
from wherever the page keeps them, which may be another company's server. These
downloads do not include your sign-in cookies. Your notes are not sent with them.

The Margin app asks GitHub once a day whether there is a newer version, and
downloads it only if you choose to install it. GitHub sees your internet address,
as it does for any download. Your notes are not sent.

Margin has no account, no analytics and no server of its own. The developer does
not receive your information. It is not sold, shared or used for advertising.

Other programs and browser extensions installed on your computer could read the
notes held by the Margin app.
If your computer has more than one user account signed in at once, only one of them can
run Margin at a time, and a browser in another account would save to that one.

## How long it is kept

A note fades over a week and then moves to your Trash (the Recycle Bin on Windows). Clicking it, editing
it or saving the same words from the same page again starts a new week. If a
note's week ends while Margin is closed or your computer is asleep, it stays for one
more day after Margin is running again. You can turn fading off under
**Settings** in the Margin window, and then a note stays until you delete it.

A note you delete, or one that has faded, is saved as a small text file in your
Trash or Recycle Bin, with its link, and stays there until you empty it. Notes that
leave together share one file.

To remove everything, quit Margin, remove the extension from your browser, delete
the app, and delete the `Margin Extension` folder in your home folder. On Windows,
also delete `%APPDATA%\Margin`. On a Mac, also delete these items in your Library
folder:

- `Application Support/Margin` (your notes)
- `WebKit/local.margin.app` (can hold words you typed that were not saved)
- `Caches/local.margin.app` and `HTTPStorages/local.margin.app`
- `Preferences/local.margin.settings.plist` (your settings)

## Limited use

Margin's use of information received through browser permissions follows the
Chrome Web Store User Data Policy, including the Limited Use requirements. The
information is used only to make and show your notes.

## Questions

[Open an issue](https://github.com/papihaj/margin/issues).
