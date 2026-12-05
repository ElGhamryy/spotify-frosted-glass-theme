# Glass for Spicetify

A frosted-glass theme for the Spotify desktop app, built on [Spicetify](https://spicetify.app/) and inspired by Apple's translucent materials:
floating glass panels over a blurred copy of the album art, with the whole interface taking its accent colour from whatever is playing.

Written in SCSS and TypeScript. Tested on Windows with desktop Spotify 1.3.3 to 1.3.12 and Spicetify 2.45.3 to 2.46.7; 1.3.12 is verified with the live audit described below.

![Glass on an album page: the album art blurred behind floating glass panels](docs/images/dune.webp)

## Features

- **Album-art backdrop.** The cover of the current track, blurred and saturated, fills the window behind the panels and crossfades on every song change.
- **Accent colours from the cover.** Each track's art sets the accent for the whole app: play, pause, previous and next, the saved checkmark, shuffle and repeat when on, the "now playing" bars beside the current track, the progress and volume bars, the big play buttons, toggles and links. A deep shade of the same colour tints the player bar, the top bar and pinned headers while you scroll. While nothing plays, the controls return to a neutral colour; greyscale covers keep the scheme's own accent.
- **Glass everywhere.** Library, main view, now-playing panel and player bar float as separate glass panels. Menus, submenus, dialogs, popovers and tooltips use a thicker glass with live blur.
- **Minimal chrome.** Top-bar icons (home, search, notifications, friends) stand on their own without circles behind them. Play and pause is a plain icon like the controls beside it. Text buttons such as "Show all" underline on hover instead of growing a pill. Corners match Spotify's own proportions.
- **Fast.** The panels show a pre-blurred copy of the backdrop instead of a live blur, so scrolling costs about the same as stock Spotify (see [Performance](#performance)).
- **Settings.** A button in the top bar turns the backdrop on or off and sets menu blur and panel opacity.
- **Three colour schemes:** `dark` (default), `graphite` and `light`.
- **Keeps working after Spotify updates.** An optional auto-repair re-applies the theme when Spotify updates itself (Windows; see [Staying working after Spotify updates](#staying-working-after-spotify-updates)).

## Before and after

Same page, same colour scheme, with the theme switched off and on.

| Without Glass | With Glass |
|---|---|
| ![The album page without the theme](docs/images/before.webp) | ![The album page with the theme](docs/images/dune.webp) |

## Gallery

Every track brings its own backdrop and accent: the play button, checkmarks, progress bar and player bar all take the cover's colour. Captured live, while playing.

![Cyberpunk: Edgerunners, its green and violet cover blurred behind the glass panels](docs/images/cyberpunk.webp)

| | |
|---|---|
| ![SILO: Season 2, a teal and amber backdrop with amber accents](docs/images/silo.webp) | ![Hades II, a deep blue and green backdrop with blue accents](docs/images/hades.webp) |

Menus use a thicker material with live blur; submenus share it, one shade darker:

![Track menu with its Share submenu, over the Hades II backdrop](docs/images/menus.webp)

Screenshots are produced by `scripts/screenshots.mjs` (see [Develop](#develop)), which masks account details before capturing. Album artwork and text shown belong to their owners.

## Engineering

The interesting problems were not the look but keeping it correct and fast inside an app the theme does not control, which changes its markup with every release.

- **Performance.** A live `backdrop-filter` on a large panel is re-run every time anything inside it repaints, so a scrolling list cost about 2-4x the GPU time of stock Spotify when measured. The panels instead show a pre-saturated copy of the backdrop, clipped to their outlines with an SVG path that is rebuilt only when a panel moves or resizes. See [Performance](#performance) for how it was measured and on which version.
- **Resilience to Spotify updates.** Every selector lives in one file (`src/scss/_selectors.scss`) and uses only stable hooks: ids, `data-testid`, ARIA roles and semantic class names, never the hashed class names that change each release. Instead of chasing every solid surface, the theme redefines Spotify's own surface variables inside the content areas, so new pages arrive glass from their first frame. A small runtime pass (`opaque.ts`) clears whatever is left, retrying nodes that render before their content arrives.
- **Behaviour Spotify does not expose.** Sticky bars are tinted in with CSS scroll-driven animations, as Spotify does with its own. A pinned header is detected from script, with a re-check after scrolling settles. The view under the expanded library is hidden because Spotify marks it `inert`.
- **Not breaking the app.** Earlier versions raised the app above `<body>`-level portals, so dialogs without a z-index of their own could be covered. The backdrop now sits below the app instead, and a regression check asserts that dialogs are the top-most element.
- **A live audit as the test suite.** `scripts/audit.mjs` drives the real app over the Chrome DevTools Protocol through 37 cases (pages, scrolled states, menus, submenus, dialogs, panels, settings, expanded library). On each it reports selectors that match nothing, opaque surfaces, hard-edged colour bands and small cut-outs, plus case-specific assertions, with screenshots. `--dev` tests a build without installing it, by blocking the installed files and injecting the new ones. [docs/test-cases.md](docs/test-cases.md) records every past incident with its cause and fix.
- **Install and repair tooling.** The PowerShell installer and an optional scheduled auto-repair re-patch Spotify after its silent self-updates, including the Windows PowerShell 5.1 trap where redirected native stderr becomes a terminating error.

## Requirements

1. **Desktop Spotify** from [spotify.com/download](https://www.spotify.com/download). The Microsoft Store version does not work: Spicetify cannot patch it.
2. **The Spicetify CLI.** See the [getting started guide](https://spicetify.app/docs/getting-started), or on Windows:
   ```powershell
   winget install Spicetify.Spicetify
   ```

Node.js is only needed if you build the theme yourself.

## Install

### From Marketplace

With [Spicetify Marketplace](https://github.com/spicetify/marketplace) installed, open **Marketplace > Themes**, find **Glass** and click install. Pick a color scheme from the dropdown at the top of Marketplace.

Marketplace only loads its themes while `current_theme` is `marketplace`. If you installed Glass with the script before, switch first:

```bash
spicetify config current_theme marketplace
spicetify apply
```

### From this repository

Download this repository (or a release), then run the installer from its folder.

**Windows (PowerShell)**

```powershell
./install.ps1
```

**macOS / Linux**

```bash
./install.sh
```

The script copies the theme into Spicetify's `Themes` folder, sets it as the active theme, and runs `spicetify apply`, which restarts Spotify. Spotify must have been launched at least once and be logged in.

To do the same by hand:

```bash
# copy dist/Glass into the folder printed by: spicetify -c   (then Themes/Glass)
spicetify config current_theme Glass color_scheme dark inject_css 1 replace_colors 1 inject_theme_js 1 overwrite_assets 1
spicetify apply
```

### Color schemes

`dark` (default), `graphite` and `light`. With Marketplace, use its dropdown; otherwise:

```bash
spicetify config color_scheme graphite
spicetify apply
```

### Settings

Click the sliders icon in the top bar, next to the Spicetify icon:

- Album art backdrop: on or off
- Menu blur: low, medium, high (menus, popovers and dialogs; the main panels use no live blur, see Performance)
- Frost (panel opacity): low, medium, high

Settings are saved in Spotify's local storage.

## Staying working after Spotify updates

Spotify updates itself, and each update overwrites Spicetify's patch, so the theme disappears until it is re-applied (and an old Spicetify CLI may not understand the new Spotify). Windows:

```powershell
./auto-repair.ps1 -Enable     # check at sign-in and every 6 hours, repair when needed
./auto-repair.ps1 -DryRun     # just report what it would do
./auto-repair.ps1 -Disable    # turn it off
```

When Spotify's version no longer matches Spicetify's backup, it updates the CLI and runs `spicetify backup apply`. A repair restarts Spotify for a few seconds. Log: `%LOCALAPPDATA%\spicetify-glass-auto-repair.log`.

This cannot help when Spotify *renames* the elements the theme styles. In that case Glass shows a one-time notice (once per Spotify version) and you need a theme update: `git pull` and re-run `install.ps1` (or reinstall from Marketplace).

The alternative is to stop Spotify updating at all: `spicetify spotify-updates block` (undo with `unblock`). That keeps the theme working but also keeps you on an old Spotify, without its fixes, so it is not the default recommendation.

## Uninstall

Turn the theme off and remove it, keeping Spicetify:

```powershell
./uninstall.ps1          # macOS / Linux: ./uninstall.sh
```

Also put Spotify back to its original, unpatched state:

```powershell
./uninstall.ps1 -Restore    # macOS / Linux: ./uninstall.sh --restore
```

To remove Spicetify itself afterwards (Windows):

```powershell
spicetify restore
winget uninstall Spicetify.Spicetify
```

then delete `%APPDATA%\spicetify` and `%LOCALAPPDATA%\spicetify`.

## Troubleshooting

- **Spotify updated and the theme looks broken or is gone.** Spotify updates overwrite Spicetify's patch. In order:
  1. Update Spicetify (`spicetify update`). Spicetify mounts its own top-bar button by Spotify's class names, so an old CLI can lose the Glass settings button on a new Spotify.
  2. Re-patch. If Spicetify says the Spotify version and backup are mismatched, `spicetify backup apply` takes a fresh backup of the new version and applies; otherwise use `spicetify restore backup apply`.
  3. If the panels are plain and unstyled, Spotify renamed the elements the theme targets. Open an issue with your Spotify version; the fix is in `src/scss/_selectors.scss`, the only place selectors are defined.
- **Spotify dialogs do not appear, or Discord "Listen along" / Jams do not work.** Versions before November 2026 raised the app above dialogs that have no z-index of their own, which could leave a prompt covered. Update the theme. This is a likely cause of the Listen along problem, not a confirmed one: if it persists, please open an issue.
- **Spicetify says "Reinstall Spotify and try again" (or "cannot be backed up at this state").** Spotify's files were patched without a backup of that version. Reinstall Spotify (`winget install Spotify.Spotify --force` with Spotify closed, or the installer from spotify.com), then run `spicetify backup apply`.
- **Home shows "Something went wrong" on Spotify 1.3.12.** A Spicetify bug with this Spotify version, not the theme: Spicetify's start-up code sometimes loads Home's filter chips too early. Reload Spotify (Ctrl+R); it usually loads on the next try. A Spicetify update should fix it.
- **`spicetify apply` fails or reports it cannot find Spotify.** You probably have the Microsoft Store version. Uninstall it and install the desktop version.
- **Spotify is slow.** Make sure `spicetify watch` is not running and that Spotify was not started with a debug port (`--remote-debugging-port`); both add overhead. If it is still slow, open an issue with your Spotify version and the page you were on.
- **The minimize, maximize and close buttons look darker than the rest of the top bar.** Windows draws those buttons, so the theme cannot style them. The Fluent theme documents a `--transparent-window-controls` Spotify launch flag for this. It is untested with Glass.
- **A page shows a solid colour band or a hard edge.** Spotify renames its CSS classes between releases. Please open an issue with a screenshot and the page you were on.

## Develop

```bash
npm install
npm run dev       # watch: SCSS -> user.css, TS -> theme.js, color.ini -> dist/Glass
npm run build     # one-off minified build into dist/Glass (committed, so the theme installs without Node)
npm run link      # junction dist/Glass into Spicetify's Themes folder
```

With the theme linked, run `spicetify enable-devtools` once, then `spicetify watch -s` in another terminal to reload Spotify on every change. Stop both when you are done: they add overhead to Spotify.

Rebuild (`npm run build`) before committing, so `dist/Glass` matches the source.

After a Spotify update, run the live audit (`npm run audit -- --dev`, Spotify started with a local debug port): it opens every page, menu and dialog, and reports selectors that match nothing and leftover solid surfaces, with screenshots. See [docs/test-cases.md](docs/test-cases.md) for the cases and how to turn findings into fixes.

To refresh the README screenshots, pause Spotify (on the debug port) and run `npm run screenshots`. It plays the albums listed at the top of its capture section, audibly, and the plays count in your history. While capturing it removes the account button, replaces your display name and username, filters the library to albums and hides blocks about your own listening or location. It refuses to capture while a name is still visible, then restores the track, position, library and page. Check every image before committing it.

Layout of `src/`:

| Path | Purpose |
|---|---|
| `scss/_tokens.scss` | Blur, fill, rim, shadow, radius and motion tokens |
| `scss/_mixins.scss` | `glass()`, `glass-flat()`, `glass-panel()`, `clear`, `lift` |
| `scss/_selectors.scss` | Every Spotify class name the theme uses. Fix breakage here first |
| `scss/_layout.scss`, `_components.scss`, `_backdrop.scss`, `_settings.scss` | Styling |
| `ts/backdrop.ts` | Album-art backdrop, drawn on small canvases |
| `ts/settings.ts` | Top-bar button and settings popover |
| `ts/opaque.ts` | Finds solid background bands by colour and marks them for CSS |
| `ts/sticky.ts` | Pinned track-list header detection, artist-photo header marking and scrolling |
| `ts/vibrancy.ts` | Clips the saturated backdrop copy to the glass panels' outlines |
| `ts/scheme.ts` | Light or dark scheme detection |
| `color.ini` | Color schemes |
| `../scripts/audit.mjs` | Live audit of every page, menu and dialog over the DevTools Protocol |
| `../scripts/screenshots.mjs` | README screenshots, with account details masked |

Reference notes: [docs/selectors.md](docs/selectors.md).

## Performance

Measured by scrolling Liked Songs, Home, an artist page and an album with a scripted wheel and recording CPU time per Spotify process, against Spotify with the theme switched off. On Spotify 1.3.3 Glass was within run-to-run noise of vanilla on all four. The scripts have gained work since (repeat scans after navigation, retries for nodes that grow late) and have not been re-measured. What keeps the cost down:

- **No live `backdrop-filter` on persistent panels.** The browser re-runs one whenever anything inside the panel repaints, which for a scrolling list is every frame (the single largest GPU cost, about 2-4x vanilla). Only the static backdrop sits behind the panels, so `vibrancy.ts` keeps a saturated copy of the backdrop behind them, clipped to their outlines. Menus, popovers and dialogs keep the live blur: they sit over text and are short-lived.
- **No `:has()` over a `style` attribute.** Spotify rewrites inline styles on list rows constantly, and each rewrite re-evaluated such selectors. It doubled style and layout cost while scrolling. The artist-header photo is marked from script instead (`sticky.ts`).
- Script work is incremental: observers look at added nodes only, and the per-node checks are O(1).

When changing the theme, avoid reintroducing either pattern, and re-measure.

## Known limits

- The top bar and pinned track-list header use a mostly opaque tint instead of live blur, because blur does not reach the scrolling rows underneath in Spotify's renderer.
- Cards and sidebar sections have no blur of their own: a blur nested inside another blur draws a hard seam.
- Panels are glass over the album-art backdrop only. Content never shows through them live, because nothing scrolls behind a panel.
- Spicetify's built-in popup modal and profile-menu items do not show on current Spotify builds, so settings use their own popover.
- Not tested on macOS or Linux.

## License

[MIT](LICENSE)
