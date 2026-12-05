# Test cases

What to check after a Spotify update (or any theme change), how to check it automatically, and how to turn
what the check finds into a fix. Written after Spotify 1.3.4 → 1.3.11, which broke submenus, the
now-playing panel, dialogs and several pages. A report that Discord "Listen along" failed is still open.

## Run the audit

`scripts/audit.mjs` drives the real Spotify over a local debug port, opens every page and overlay below,
and reports what is wrong with the theme on each.

1. Quit Spotify (tray icon → Quit), then start it with a local debug port:
   ```powershell
   & "$env:APPDATA\Spotify\Spotify.exe" --remote-debugging-port=9222 --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling
   ```
   The port listens on this machine only and closes with Spotify. Start Spotify normally afterwards.
   The other three flags keep Spotify rendering while its window is covered. Without them a covered window
   runs no animation frames: scroll events never fire, the theme's scripts stall, and JS-driven checks
   (pinned header, `opaque.ts`) give false results. The audit refuses to run in that state.
2. Build and audit the build, without installing anything:
   ```powershell
   npm run build
   npm run audit -- --dev
   ```
   `--dev` blocks the installed `user.css` / `theme.js`, injects the ones in `dist/Glass`, and reloads
   Spotify; at the end it reloads again so the installed theme is back. Without `--dev` it audits what is
   installed. `--only home,submenu` runs some cases.
3. Read `audit/<time>/report.md` (screenshots next to it). Exit code 0 means every case passed.

Spotify takes over the window while it runs (about two minutes); do not use it meanwhile. The audit records
the library's state (collapsed / open / expanded) and puts it back at the end, and `--dev` reloads the
installed theme; anything else a case opens it closes again.

Always look at the screenshots of the cases you touched as well. The scan finds surfaces; it cannot judge
everything a person sees, and every miss so far was caught by looking and then turned into a rule.

### What a case reports

- **selector matches nothing**: a selector in `src/scss/_selectors.scss` that the case expects to find on
  this page matched no element. Spotify renamed or restructured something.
- **artifact**: a visible box inside a themed area (panels, menus, dialogs) that is one of:
  - *solid*: effective alpha ≥ 0.85 (background alpha × opacity of it and its ancestors);
  - *hard-edged band*: spans ≥ 80% of the main view's width, effective alpha ≥ 0.25, a plain colour, ends
    inside the window: a translucent wash still shows a line where it stops;
  - *gradient* that ends in a colour (a gradient ending fully transparent is a fade and is fine);
  - *small cut-out*: a box under the size floor (100×28, down to 20×20), not round, filled solid with one of
    Spotify's surface colours (`--background-highlight` etc.). Spotify uses these to fake transparency
    against a solid card; on glass they show as boxes.

  Not counted: anything faded by a gradient mask (checked on the computed style, never by class name),
  pictures and image placeholders, buttons and selected chips, hovered/selected rows and menu items.
  Each artifact comes with its element path, colour and position.
- **allowed**: the same, but on a surface listed as intended (`DESIGNED` in the script, with the reason).
  Not a failure. Keep this list short and specific: twice an allowance hid a real hard edge (see Past
  incidents), because it matched by class name while the rule that made the surface fine had stopped
  applying.
- **check**: a case's own assertion, e.g. a dialog really is the top-most element.
- **error**: the case could not open its surface (a button label changed, a page did not load).

## Cases

| id | Covers | Assertions beyond the artifact scan |
|---|---|---|
| health | Theme loaded; stacking | `html.glass` set; `#main` keeps Spotify's `z-index: 0`; backdrop at `z-index: -1` |
| home | Home feed, shortcuts, shelves, cards | `card` matches |
| home-hover | Home colour wash (only coloured while a shortcut tile is hovered) | colour-wash selector matches |
| playlist | Header colour band, action bar, rows | track rows, header, page body, colour band match |
| playlist-scrolled | Pinned track-list header, top bar | header gets `.glass-stuck` once pinned |
| liked | Liked Songs | track rows match |
| album | Album page | track rows match |
| artist / artist-scrolled | Photo header, body, popular tracks | |
| search / search-results | Browse tiles; results with sticky filter bar | |
| show / episode | Podcast pages (found through search) | |
| profile | User profile | |
| preferences | Settings page (drop-downs, switches) | |
| preferences-zoom | Settings → zoom level picker | zoom-step selector matches |
| preferences-end | Settings, rest of the page | |
| content-feed | What's New ("latest releases") | |
| history | Recently played | |
| lyrics | Lyrics page (track colour background) | |
| npv / npv-scrolled | Now-playing panel: cover, cards, sticky title | panel and card selectors match |
| queue | Queue panel | |
| devices | Connect to a device | |
| friends | Listening activity panel | |
| context-menu | Right-click menu | menu is on top |
| submenu | Add to playlist submenu with search field | submenu is on top; same blur as the parent menu, fill slightly darker |
| track-menu | Track row "More options" menu | |
| profile-menu | Account menu | |
| library-open | Library opened from the collapsed rail | |
| library-sort | Library sort / view menu | |
| library-expanded | Expanded library over the main view | covered (inert) main view is hidden |
| tooltip | Hover tooltip / next-up preview | its container is never drawn while empty or around a tooltip |
| volume | Volume and extra controls | |
| modal | Edit details dialog | dialog is the top-most element (Discord / Jam regression) |
| glass-settings | The theme's own settings popover | popover is on top |
| fullscreen | Full-screen now playing | |

### Manual checks (not automatable)

- **Discord "Listen along" and Jams**: from Discord, start Listen along on a friend's activity; in Spotify,
  start a Jam from a playlist's menu. Any prompt must appear and be clickable. The automated proxy is the
  `health` and `modal` stacking checks.
- **Keyboard shortcuts dialog** (Ctrl+/): Spotify ignores keys sent over the debug port. Same dialog
  component as `modal`.
- **Light and graphite schemes**: `spicetify config color_scheme light` then `spicetify apply`, rerun.
- **Window sizes**: narrow the window until the library collapses and the right panel turns into the
  overlay; nothing solid should appear.
- **Settings options**: toggle album art backdrop, menu blur and frost; each must apply at once.

## Turning a finding into a fix

Work from the most general fix to the most specific. Hashed class names (`GECIboaMmkIqHDKwQ3vR`) change
every release: never put one in the theme.

1. **A selector matches nothing.** Find the element's new stable hook with the audit's element path, then
   change only `src/scss/_selectors.scss`. Prefer, in order: id, `data-testid`, `data-encore-id`, role/aria,
   a semantic class (`main-…`, `Root__…`, `x-…`, `playlist-…`), structure. Spotify flips between hashed and
   semantic names across releases; 1.3.10–1.3.11 brought many semantic names back.
2. **A solid surface the colour of the scheme's main / elevated colour.** Usually Spotify painting with
   `--background-base` or `--background-elevated-base`. These are redefined as transparent inside
   `$content-root` and `$panel-root` (`_components.scss`), which clears them from the first frame. If the
   surface is outside those roots, add its container there rather than a rule for the element.
3. **A solid surface that appears late or only after scrolling.** Check whether it comes from a
   scroll-driven animation (`animation-timeline`), as the panel title bar does: override the variable the
   keyframes read (`--background-base`) on the element, and its `box-shadow` with `!important` (beats
   animations).
4. **Sticky bands** (filter bars) must not simply go transparent, or content shows through them when
   scrolled. `opaque.ts` tags wide sticky elements `.glass-sticky`, tinted in over the first 64px of scroll.
5. **Cut-outs**: a small box in the card's own colour, hiding a line or border behind it. It only worked
   against a solid card. Make it transparent and let what it hid show, or give the hidden thing a gap.
6. **Anything else solid** with a fixed colour: `opaque.ts` handles exact main / elevated colours at run time
   (`.glass-clear`, `.glass-soft`, retried while nodes are still growing). For other colours, decide whether
   the colour is content (artist/track colour: keep it as a tint, e.g. opacity 0.55–0.7, and list it in
   `DESIGNED`) or chrome (clear it).
7. **Overlays.** Menus, submenus and dialogs get the glass on their outer container and the inner wrappers
   are cleared (`$context-menu-wrapper`, `$submenu`, `$modal-content`). A new wrapper with its own background
   shows up as an artifact inside a menu or dialog.
8. **Never raise the app above `<body>`-level portals.** Spotify portals dialogs into `<body>` without a
   z-index and relies on `#main { z-index: 0 }`. Raising `#main` can cover them (a likely cause of
   the Discord Listen along report, never reproduced). The backdrop goes below instead (`z-index: -1`).

After a fix: `npm run build`, `npm run audit -- --dev`, look at the screenshots of the cases you touched,
then `./install.ps1`.

## Past incidents

| Spotify | Symptom | Cause | Fix |
|---|---|---|---|
| 1.3.4 | Discord Listen along reported not working (not reproduced, fix unconfirmed) | Likely: theme set `#main { z-index: 1 }`, above body-level dialogs | Backdrop at `z-index: -1`; `#main` untouched; `health` + `modal` checks |
| 1.3.10 | Install aborted on `spicetify backup` | PowerShell 5.1 + `$ErrorActionPreference = Stop` turns redirected stderr into a terminating error | Spicetify calls judged by exit code; fresh `backup apply` after an update |
| 1.3.10 | Right panel a solid slab | `.NowPlayingView` / `NPV_Panel_OpenDiv` gone; panel is `#Desktop_PanelContainer_Id` with a solid `::before` | New selectors |
| 1.3.10 | Submenus framed by a solid box | Submenus moved into an Encore popover (with a search field) | Glass on `[data-encore-id=popover][data-trigger=ContextMenuSubmenu]`, list cleared |
| 1.3.11 | Dialogs solid | `.GenericModal` class gone | `.GenericModal__overlay > [role=dialog]`, content child cleared |
| 1.3.11 | Panel title bar solid with a shadow past the panel edge | Scroll-driven animation to `--background-base` + shadow | Variable overridden, shadow `!important` none |
| 1.3.11 | What's New / Recently played rows, artist body, playlist body solid | `var(--background-base)` (feed rows with `!important`), late-growing nodes | Surface variables transparent in content roots; `opaque.ts` retries and start-up rescans |
| 1.3.11 | Search filter bar solid | Sticky band on `--background-base` | `.glass-sticky` scroll-in tint |
| 1.3.11 | Lyrics page a full colour slab | Layer painted with `--lyrics-color-background` | Kept solid on purpose: Spotify picks the line colours to contrast with it, so fading it would lower their contrast (reasoned, not measured with real lyrics). Listed in `DESIGNED` |
| 1.3.11 | Dark smudge at the right of Home shelves | Carousel edge fade `::after` | Removed |
| 1.3.11 | Home colour wash and the wash under a page's action bar (Liked Songs) ended in a hard line | They end on `--background-base`, now transparent, so `opaque.ts` no longer recognised them to fade them | Faded in CSS by semantic class (`$colour-washes`); audit gained `home-hover` and the hard-edged band rule. Missed at first because an allowance matched by class name |
| 1.3.12 | Now-playing bar a solid colour slab (only with the `enableNPBNext` flag) | Redesigned bar `[data-testid=desktop-next-now-playing-bar]` inside the aside paints `--background-base`, tinted from the cover | `$now-playing-next` cleared. The audit runs with the flag's default (off): to check it, set `enableNPBNext` in Spicetify's experimental features and reload |
| 1.3.11 (older too) | Expanded library: the page underneath showed through its grid | Spotify only covers the main view; glass panels are see-through | `#main-view[inert]` made transparent; `library-expanded` case |
| 1.3.11 (older too) | Track-list header stayed clear after a single jump scroll | First frame after the scroll still saw it unpinned, and nothing re-checked | Re-check 150ms after scrolling settles (`sticky.ts`) |
| 1.3.11 | Settings → zoom level: an opaque box behind each percentage | Each step is painted in the card's colour (`--background-highlight`) to hide the connecting line: a cut-out | `$zoom-step` transparent; audit gained the small cut-out rule and Settings cases. Missed at first: under the scan's size floor, and only the first screen of Settings was audited |
| 1.3.11 | A line under page headers, where the action-bar colour starts (artists, Liked Songs, shows, profiles) | Spotify darkens the header towards its bottom edge, then a second layer restarts bright. Photo headers show it worst | Second layer removed, header layers dissolve at the bottom (`$page-washes`, `$header-layers`); audit gained the pixel seam check. A first fix for artist pages only was too narrow, and dark covers hid it: test with a bright one |
| 1.3.11 | Backdrop missing after a reload with a paused track | `Spicetify.Player.data` empty until playback changes | Falls back to `PlayerAPI.getState()`; `health` check |
| 1.3.11 | Submenus flat and dark next to their parent menu | Fixed 80% fill (parent: 62%), plus Spotify's drop-shadow filter showing through it. The empty row in "Add to folder" is Spotify's own (same without Glass) | `--glass-fill-submenu`, no filter; `submenu` case compares it with its parent |
| 1.3.11 (older too) | Account and Sort menus flat and dark | Their list sits in a wrapper inside the menu, so the fallback rule gave it a second layer of glass | Every list inside `#context-menu` is cleared; `one layer of glass` check on all menu cases. Missed at first: the fill is translucent, so the scan passed it |
| (audit) | Current track changed around the test runs, cause unknown | Simulated input or the user; nothing recorded it | The audit and the screenshot script refuse to run while playing; the audit fails a case that changes playback |
| (audit) | A fallback click could reach Delete / Remove from profile in the user's playlist menu | It clicked an unidentified menu item | Removed: never click an item the test has not identified |
| 1.3.11 | Expanded library: the covered page's title ghosted through | The title sets itself visible inside the `visibility: hidden` view | `opacity: 0` instead. Missed in an earlier screenshot that had been looked at |
| (audit) | A run on Spotify's "Something went wrong" page scored 24 of 37 cases as passing; cause of the error page unknown (it did not recur, with or without the theme) | An error page has no surfaces to flag | Error page or empty view fails the case; the audit waits for Home before starting and logs failed requests |
| (audit) | Cases tested the previous page (episode, profile, playlist) | Waits matched the old page or the library; a missing link navigated nowhere | Waits scoped to the main view; a case with nothing to open fails |
| 1.3.4 and later | A dot, then an ugly tooltip, when hovering an album | Spotify mounts `#context-menu` empty before the tooltip; the menu glass drew its rim and shadow as a dot, then framed the fading tooltip | Container bare while empty or holding a tooltip; glass on the tooltip itself. Missed because the audit only looked after the tooltip had settled |
| (audit) | JS checks failed or hung at random | Spotify window covered: Chromium runs no frames for it, so no scroll events or `requestAnimationFrame` | Launch flags above; the audit refuses to run when no frames come |
| (audit) | `--dev` loaded the installed theme | Spotify serves app files through its own handler; request interception never sees them | Block the installed files, inject the built ones (`Page.enable` is required first) |
