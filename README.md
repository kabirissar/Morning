# Morning

A private time tracker for macOS. Morning runs quietly in the background, notes which app,
website and window you're using, and turns your day into a calendar you can look back on,
including your WhatsApp, Zoom, Teams and Meet calls.

Everything stays on your Mac. Nothing is uploaded unless you switch on email reports or cloud backup yourself.

![Morning's calendar: apps, auto-written time entries, categories and calls side by side, with a summary of the day](docs/screenshot.png)

---

## Download (easiest)

For Macs with Apple silicon (M1 or newer):

1. Open the [latest release](https://github.com/kabirissar/Morning/releases/latest) and download **Morning-mac.zip**.
2. Double-click the ZIP to unzip it and drag **Morning** into your Applications folder.
3. Morning isn't signed by Apple, so the first time you open it macOS blocks it. Open **System Settings → Privacy & Security**,
   scroll down to the message about Morning and click **Open Anyway**, then confirm. You only do this once.

On an Intel Mac, or to build it yourself, follow the steps below.

## Install from the code (about 5 minutes)

You need a Mac (Apple silicon or Intel, macOS 12 or later) and **Node.js**.

1. **Install Node.js** if you don't have it. Download the "LTS" installer from <https://nodejs.org> and run it.
2. **Get the code.** On the GitHub page click the green **Code** button → **Download ZIP**, then double-click
   the ZIP to unzip it. If you use git, run `git clone` instead.
3. **Open Terminal** (press ⌘ Space, type *Terminal*, press Enter).
4. Type `cd ` (with a space), drag the unzipped **Morning-main** folder (or **Morning** if you used `git clone`) into the Terminal window, and press Enter.
5. Run:

   ```bash
   npm install
   ```

   ```bash
   npm run install-app
   ```

6. Open **Morning** from your Applications folder (Finder → press ⌘⇧H → **Applications**).

### First launch
A short setup asks for your **name** and **role**, explains how tracking works, lets you pick two preferences, gives a quick tour of what's inside, and then asks for two permissions:

- **Window titles (Accessibility).** Click **Open settings**, switch on **Morning**, then come back.
- **Websites (Automation).** Click **Allow browsers**. macOS asks once per browser; click **OK**.

Tracking starts when you click **Start Morning**.

> **Updating:** download the new release, or the new code and run `npm install` and `npm run install-app` again.
> macOS sometimes forgets the Accessibility permission after an update. If window titles stop showing,
> open System Settings → Privacy & Security → Accessibility and switch Morning off and on.

---

## Using it

Morning works in **silent mode**: no pop-ups, no timers, nothing to start or stop. You get:

- a **menu bar icon**: click it to see today's total, pause tracking or open Morning
- a small **"time since last break"** pill in the top-right corner (you can hide it in Settings)
- short **reminders from the notch** at the top of the screen when planned time ends (Tasks)

### Pages
| Page | What it shows |
|---|---|
| **Calendar** | Your day as a timeline that fills itself in: Apps, auto-written **time entries**, Categories, **Calls**, your **Plan** and your **AI agents**. Hover a block to see the pages inside it; click an entry to rename it. |
| **Tasks** | A backlog built from what you worked on. After your first week, Morning suggests tasks every Sunday evening; keep, rename or skip them, plan time for them this week, and find their sheets and pages later. |
| **Apps & Websites** | Overview (totals, timeline, hourly chart, top apps and sites) and an **Event log** of every switch. |
| **Week** | Day-by-day totals and categories. |
| **Reports** | Daily and weekly summaries. You can also get them by email. |
| **Categories** | How apps and sites are sorted ("figma.com → Design"). Change any item from the Event log too. |
| **Settings** | Profile, silent mode, tracking, email reports, cloud backup, export and delete data. |

### Optional extras (Settings)
- **Email reports (Gmail).** Daily at 6 PM and weekly on Friday. You need a Gmail **App Password**; the steps are shown in Settings.
- **Cloud backup (Supabase).** Copies your data to your own Supabase project. Run `supabase/schema.sql` once in the Supabase SQL Editor first.
  Use your **own** project: the secret key it needs can read everything in that project.
- **Distraction check** (off until you turn it on). A gentle question from the notch when you drift to streaming, social media or a long email stretch during work hours.
- **AI agents** (on). If you use Claude Code or Codex, shows when they were working and tells you when one finishes. Reads only their logs on this Mac.
- **Night mode.** Pull the lamp cord at the top right for *Midnight Manifestations*, a place to write down what you want to come true.
- **Silent mode off.** Turns on focus timers, break reminders and a distraction blocker.

---

## Privacy
- Everything stays on your Mac, in `~/Library/Application Support/Morning/daybook.sqlite`. Nothing is uploaded unless you turn on
  email reports or cloud backup (both are off until you set them up).
- The Gmail password and Supabase key are encrypted with your macOS Keychain.
- Morning never captures screenshots, keystrokes or page contents. It only reads the app name, window title and the current tab's address.
- Incognito windows in Chrome, Brave and Edge are recorded as "browser in use" only, never the page. (Safari doesn't tell other apps when a window is private.)
- Mark a category **Private** to stop saving titles and addresses for it; titles already saved for it are removed too.
- Pause any time from the menu bar. Delete history from Settings → Your data.

---

## For developers
```bash
npm start                                   # run from source (macOS lists it as "Electron" for permissions)
npm test                                    # checks for the risky logic (day boundary, deletes, agent logs…)
npm run demo-data -- /tmp/daybook-test      # fill a TEST folder with sample data
DAYBOOK_USER_DATA=/tmp/daybook-test npm start
```
Build the download for a GitHub release with `npm run release` (Apple silicon zip in `dist/release`).
Code layout: `src/main` (tracking, database, reports, sync) and `src/renderer` (windows: onboarding, dashboard, widget).

Headings use [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans), included in `src/renderer/fonts` under the SIL Open Font License.

## Licence
MIT. See [LICENSE](LICENSE).
