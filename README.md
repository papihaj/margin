# <img src="assets/icon.svg" width="34" alt="" align="top"> Margin

I made Margin because I would have so many browser tabs open, and then I would
close them even though I wanted to read into them. I felt that if I turned the
part that caught my eye into a sticky note that looks a bit like its website, I
would be reminded of it, and I could look into it whenever I had spare time.

Margin is a Mac app that keeps those notes on your screen.

**[Download Margin for Mac](https://github.com/papihaj/margin/releases/latest/download/Margin.dmg)**.
You don't need a GitHub account.

- **Save a line:** highlight text on a web page, then hold Option (⌥) and press
  S. It becomes a sticky note beside your mouse pointer.
- **Recognise it later:** each website is given a note design, usually a
  different one, tinted with a colour from the site when it has one.
- **Go back to it:** every note has a link to the page you found it on.
- **Arrange them:** drag notes anywhere on your screen. Drop one right on top of
  another to group them.
- **Find them:** one window holds all your notes. Search them or pick a website.
- **Make it yours:** change the colour and design for any website, and choose how
  big your notes are.

![Highlighting a sentence in an article and saving it as a sticky note](assets/demo-huyen.jpg)

![The Margin window, with notes from several websites](assets/window.png)

![Choosing a colour and design for one website](assets/customize.png)

## How to install

You need a Mac with an Apple chip (M1 or later) and macOS 14 or later, and
Google Chrome, Microsoft Edge, Brave or Ardia. Intel Macs, Safari and Firefox
are not supported. To check your chip, open the Apple menu and choose
**About This Mac**.

1. [Download Margin.dmg](https://github.com/papihaj/margin/releases/latest/download/Margin.dmg).
2. Open the file you downloaded, and drag Margin onto the Applications folder
   next to it.
3. Open your Applications folder and double-click Margin. Your Mac warns you that
   it could not check the app, because I haven't had Apple check it. Click
   **Done** (**Cancel** on macOS 14). Don't click Move to Trash.
4. Open the Apple menu, then **System Settings › Privacy & Security** (it may be
   called **Privacy**). Scroll down, click **Open Anyway**, confirm, and enter
   your Mac password if asked.

Margin opens its **Setup** page, and a small sticky note icon appears in the menu
bar, the row of icons at the top of your screen.

## How to set it up

Margin needs an extension, a small add-on for your browser. It comes with the
app, and you add it once.

![The setup steps inside Margin](assets/setup.png)

1. In your browser, click the address bar at the top, type
   `chrome://extensions` and press Return.
2. Turn on **Developer mode** if you see that switch, usually at the top right.
   It lets you add an extension that didn't come from the Chrome Web Store.
3. In Margin, on the **Setup** page, click **Show the folder**. A folder called
   **Margin Extension** is shown.
4. Drag that folder onto your browser's extensions page. If dragging doesn't
   work, click **Load unpacked** on that page and choose the folder. It is in
   your home folder (in the file window, press Shift, Command and H).
5. Click the puzzle-piece button near the address bar, then the pin beside
   **Margin**, so its button stays visible.
6. Open any article, highlight a sentence and press ⌥ S. Your first note appears,
   and the Setup page says **Connected**.

Keep the **Margin Extension** folder where it is, because your browser uses it.
If your browser has more than one profile (separate sign-ins, such as work and
personal), add the extension in each one you use.

## How to use it

⌥ is the Option key and ⌃ is the Control key.

| To do this | Do this |
|---|---|
| Save some text | Highlight it and press ⌥ S |
| Save with your mouse | Highlight text, right-click it and choose **Save as sticky note** |
| Save with a button | Click the Margin button in your browser so it shows **on**, highlight text, then click **Save note**. Click the Margin button again to turn it off |
| Write your own note | Press ⌥ S with nothing highlighted, type, then press Return |
| Move a note or a group | Drag it |
| Group notes | Drop one right on top of another |
| Take the top note out of a group | Hold ⌥ first, then drag it |
| See the next note in a group | Click the small number |
| Change the words | Click them and type |
| Visit the page again | Click the link on the note |
| Delete a note | Point at it and click ✕. It stays on the **Deleted** page for 24 hours |
| Hide or show your notes | Press ⌃ ⌥ L |
| Open the Margin window | Press ⌃ ⌥ N, or click the note icon in the menu bar and choose **Open Margin** |
| Change the size of notes | In the Margin window, click **Settings**, then pick a **Note size** |
| Change how a website's notes look | In the Margin window, click the website's name, then pick a colour or click **Change paper** |

## Permissions

Your Mac doesn't ask you for any permission to run Margin. The app doesn't look
at your screen or record what you type. It reads and writes its own notes and
the **Margin Extension** folder.

Your browser tells you the extension can read and change data on websites. Here
is what it does with that:

| What it does | When and why |
|---|---|
| Reads the text you highlighted or type into a new note, with the page's address and title | To make your note |
| Looks at the page's colours, and downloads its icons and preview picture | When you press ⌥ S or save, even if you then cancel, to pick the note's colour. The pictures come from wherever the page keeps them, which may be another company's website. Your sign-in details are not sent |
| Notices when you highlight something | Only in tabs where you turned Margin on, to show the **Save note** button |
| Remembers a note you started typing but didn't save | For 7 days, so you can finish it |

The extension doesn't read hidden password boxes. Margin has no account and
doesn't send your notes over the internet. Your notes are kept on your Mac, where
other programs and browser extensions you have installed could read them.

## If something goes wrong

- **Nothing happens when I press ⌥ S:** make sure your browser is the window in
  front and Margin is added in that profile. Reload the web page and try again.
- **It still doesn't work:** another extension may be using ⌥ S. Type
  `chrome://extensions/shortcuts` in the address bar, find **Margin**, click the
  box beside **Save the highlight as a sticky note** and press ⌥ S.
- **The Margin button shows !:** Margin can't read that page. This happens on
  browser settings pages and the extension store.
- **It says Margin isn't running:** open Margin from your Applications folder.
- **I can't see my notes:** click the note icon in the menu bar. Choose **Show
  notes** if it's there, then **Gather notes on this screen**.
- **I deleted a note by mistake:** open the Margin window, go to **Deleted** and
  click **Restore**.
- **I can't find the menu bar icon:** your menu bar may be full. Open Margin
  again from Applications to bring up its window.
- **Something else:** please
  [tell me on the Issues page](https://github.com/papihaj/margin/issues). You
  need a free GitHub account for this: sign up, then click **New issue**.

## Updating and removing

**To update:** quit Margin from its menu bar icon, download it again, drag it
onto Applications and choose Replace. Your Mac may ask you to allow it again, as
in step 4. Then click the round arrow on Margin's box on your browser's
extensions page, and reload your tabs.

**To remove:** quit Margin, drag it from Applications to the Trash, remove it on
your browser's extensions page, and delete the **Margin Extension** folder in
your home folder. To delete your notes too, open Finder, choose **Go › Go to
Folder**, paste `~/Library/Application Support/Margin`, and move that folder to
the Trash.

Have an idea for Margin?
[Tell me on the Issues page](https://github.com/papihaj/margin/issues).

---

Building Margin yourself? See the [notes for developers](mock-app/README.md).
