// Live audit of the theme in a running Spotify, for checking a Spotify update (see docs/test-cases.md).
//
// Spotify must be running with a local debug port (the other flags keep it rendering while its window is
// covered; without them a hidden window runs no animation frames and the theme's scripts stall):
//   & "$env:APPDATA\Spotify\Spotify.exe" --remote-debugging-port=9222 --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling
// Then:
//   npm run audit                      audit the theme as installed
//   npm run audit -- --dev             audit the current build: Spotify is reloaded with dist/Glass/user.css
//                                      and theme.js served in place of the installed ones (nothing installed)
//   npm run audit -- --only home,menu  run only some cases (ids as listed in CASES)
//
// For each case it navigates or opens the surface, then records:
//   - which theme selectors (src/scss/_selectors.scss) match nothing,
//   - every leftover solid or gradient surface inside the themed areas ("artifacts"),
//   - the result of the case's own checks (e.g. a dialog really is on top),
//   - a screenshot.
// Output goes to audit/<timestamp>/ (report.md, report.json, one PNG per case). Exit code 1 if anything failed.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (name) => args.includes(`--${name}`);
const val = (name, d) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : d;
};
const PORT = val("port", "9222");
const ONLY = val("only", "")?.split(",").filter(Boolean);
const OUT = `audit/${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`;
mkdirSync(OUT, { recursive: true });

// ---------- CDP ----------
let targets;
try {
  targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
} catch {
  console.error(`No Spotify debug port on ${PORT}. Start Spotify with --remote-debugging-port=${PORT} (see the top of this file).`);
  process.exit(2);
}
const page = targets.find((t) => t.type === "page" && t.url.includes("xpui"));
if (!page) throw new Error("Spotify's main page not found on the debug port.");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
let seq = 0;
const waiting = new Map();
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  waiting.get(msg.id)?.(msg);
  waiting.delete(msg.id);
  // Failed requests, so an error page in Spotify can be explained. Host and first path part only: no ids.
  const r = msg.method === "Network.responseReceived" ? msg.params.response : null;
  if (r?.status >= 400) failed("HTTP " + r.status + " " + new URL(r.url).host + "/" + new URL(r.url).pathname.split("/")[1]);
  if (msg.method === "Network.loadingFailed" && !msg.params.canceled && !msg.params.blockedReason) failed(msg.params.type + " " + msg.params.errorText);
});
const failures = new Map();
function failed(what) {
  failures.set(what, (failures.get(what) ?? 0) + 1);
}
const failureList = () => [...failures].map(([k, n]) => k + " x" + n).join("; ") || "none";
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const t = setTimeout(() => reject(new Error(`${method} timed out`)), 15000);
    waiting.set(id, (msg) => (clearTimeout(t), msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Runs fn(arg) in the page and returns its JSON-able result.
async function run(fn, arg) {
  const r = await send("Runtime.evaluate", {
    expression: `(${fn})(${JSON.stringify(arg ?? null)})`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

async function mouse(type, x, y, button = "none", clickCount = 0) {
  await send("Input.dispatchMouseEvent", { type, x, y, button, clickCount });
}
async function click(x, y, button = "left") {
  await mouse("mouseMoved", x, y);
  await mouse("mousePressed", x, y, button, 1);
  await mouse("mouseReleased", x, y, button, 1);
}
async function key(k, code = k, vk = 0, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
}
const escape = async () => {
  for (let i = 0; i < 3; i++) await key("Escape", "Escape", 27), await sleep(150);
};

// Centre of the first element matching the selector that is actually hit there (not covered by the top bar
// or anything else), or null.
const centre = (sel) =>
  run((sel) => {
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) continue;
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
      const hit = document.elementFromPoint(x, y);
      if (hit && (el.contains(hit) || hit.contains(el))) return { x, y };
    }
    return null;
  }, sel);
// Centre of a clickable match; if every match is off screen or covered, scroll the first one into view.
async function target(sel) {
  let c = await centre(sel);
  if (!c) {
    await run((sel) => document.querySelector(sel)?.scrollIntoView({ block: "center" }), sel);
    await sleep(500);
    c = await centre(sel);
  }
  if (!c) throw new Error(`nothing visible matches ${sel}`);
  return c;
}
async function clickSel(sel, button = "left") {
  const c = await target(sel);
  await click(c.x, c.y, button);
}
async function hoverSel(sel) {
  const c = await target(sel);
  await mouse("mouseMoved", c.x, c.y);
}
// True once an element matching the selector exists with a size (it may be off screen).
const exists = (sel) => run((sel) => [...document.querySelectorAll(sel)].some((e) => e.getBoundingClientRect().width > 0), sel);
const go = (path) =>
  run((path) => {
    window.Spicetify.Platform.History.push(path);
    return true;
  }, path);
const waitFor = async (sel, ms = 6000) => {
  for (let t = 0; t < ms; t += 200) {
    if (await exists(sel)) return true;
    await sleep(200);
  }
  return false;
};
// The library has three states, each shown by which buttons it offers. The audit changes the state, so it
// records it first and puts it back at the end: the run must leave the user's layout as it found it.
const libraryState = () =>
  run(() => {
    const has = (l) => !!document.querySelector(`#Desktop_LeftSidebar_Id button[aria-label="${l}"]`);
    return has("Open Your Library") ? "collapsed" : has("Minimize Your Library") ? "expanded" : "open";
  });
async function setLibrary(want) {
  const press = (l) => run((l) => document.querySelector(`#Desktop_LeftSidebar_Id button[aria-label="${l}"]`)?.click(), l);
  for (let i = 0; i < 3; i++) {
    const now = await libraryState();
    if (now === want) return;
    if (now === "expanded") await press("Minimize Your Library");
    else if (now === "collapsed") await press("Open Your Library");
    else await press(want === "expanded" ? "Expand Your Library" : "Collapse Your Library");
    await sleep(900);
  }
}

async function screenshot(name) {
  const r = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(r.data, "base64"));
  return r.data;
}

// Seams: a hard line where a colour layer starts or ends (a wash, a header band, the header photo). The DOM
// cannot show these, the pixels can: compare the rows just above and below each such edge in the screenshot,
// using the median per-column difference so text and artwork crossing the edge do not count.
const SEAM_LAYERS = ".main-home-homeHeader, [class*='actionBarBackground-background'], .main-entityHeader-backgroundColor, .glass-hero";
const SEAM_THRESHOLD = 14; // mean RGB difference, 0-255
function findSeams({ png, layers, threshold }) {
  return (async () => {
    const blob = await (await fetch(`data:image/png;base64,${png}`)).blob();
    const bmp = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    const g = c.getContext("2d");
    g.drawImage(bmp, 0, 0);
    const scale = bmp.width / innerWidth;
    const view = document.querySelector("#main-view")?.getBoundingClientRect();
    const out = [];
    for (const el of document.querySelectorAll(layers)) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (!view || r.width < 200 || cs.display === "none" || cs.visibility === "hidden" || parseFloat(cs.opacity) === 0) continue;
      const x0 = Math.max(r.left, view.left) + 0.1 * r.width;
      const x1 = Math.min(r.right, view.right) - 0.1 * r.width;
      for (const [edge, y] of [["top", r.top], ["bottom", r.bottom]]) {
        if (y < view.top + 70 || y > view.bottom - 8 || x1 - x0 < 100) continue; // skip edges under the top bar or off screen
        const row = (yy) => g.getImageData(Math.round(x0 * scale), Math.round(yy * scale), Math.round((x1 - x0) * scale), 1).data;
        const a = row(y - 4);
        const b = row(y + 4);
        const diffs = [];
        for (let i = 0; i < a.length; i += 16) diffs.push((Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])) / 3);
        diffs.sort((p, q) => p - q);
        const median = diffs[Math.floor(diffs.length / 2)];
        if (median >= threshold)
          out.push({
            where: `${el.tagName.toLowerCase()}.${String(el.className).trim().split(/\s+/).slice(0, 2).join(".")} (${edge} edge)`,
            what: `seam: colour jumps by ${Math.round(median)} across y=${Math.round(y)}`,
            box: `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`,
          });
      }
    }
    return out;
  })();
}

// ---------- In-page checks ----------

// Theme selectors, read from the single source of truth.
const SELECTORS = Object.fromEntries(
  [...readFileSync("src/scss/_selectors.scss", "utf8").matchAll(/^\$([a-z-]+):\s+"(.+)";/gm)].map((m) => [m[1], m[2].replace(/\\'/g, "'")]),
);

// A menu has one layer of glass. A list that paints its own fill or blur inside it looks flat and dark.
function singleGlass() {
  const doubled = [...document.querySelectorAll("#context-menu [role='menu'], [data-trigger='ContextMenuSubmenu'] [role='menu']")].filter((m) => {
    const cs = getComputedStyle(m);
    return m.getBoundingClientRect().height > 0 && (cs.backgroundColor !== "rgba(0, 0, 0, 0)" || cs.backdropFilter !== "none" || cs.backgroundImage !== "none");
  });
  return { ok: doubled.length === 0, why: `${doubled.length} list(s) with their own fill` };
}

// Reports leftover solid or gradient surfaces inside the themed areas. "Solid" means an opaque
// (alpha >= 0.85) background on a visible box of real size; "gradient" means a gradient that is not
// an image. Pictures (img/canvas/video and url() backgrounds) are not surfaces and are skipped.
function scanArtifacts() {
  const SCOPES = [
    "#main-view", ".Root__right-sidebar", "#Desktop_LeftSidebar_Id", "[data-testid='now-playing-bar']", "#global-nav-bar",
    "#context-menu", "[data-encore-id='popover']", "[role='dialog']", ".GenericModal", ".glass-popover", "[role='menu']",
  ];
  const IGNORE = [
    // Our own surfaces are glass by definition; their fills are translucent and checked visually.
    ".glass-backdrop",
    // Controls whose solid fill is the design (play buttons, progress, toggles, active chips, avatars).
    "button[data-testid='play-button']", "[data-testid='control-button-playpause']", "[data-testid='progress-bar']",
    "[data-testid='playback-progressbar']", "[role='progressbar']", "[role='slider']", ".glass-switch",
    // Highlighted (hovered / keyboard-focused) menu rows.
    "[role='menuitem']", "[role='menuitemradio']", "[role='menuitemcheckbox']", "[role='option']",
    // Selected / hovered list rows (e.g. the row whose menu is open).
    "[role='row'][aria-selected='true']", "[role='row']:hover",
    // Buttons and selected chips: a filled control is the design, not a leftover surface.
    "button", "[class*='chip__inner--selected']",
    // Image holders: their colour is a placeholder shown until the picture loads.
    ".x-entityImage-imageContainer", ".main-cardImage-imageWrapper", "[data-testid='cover-art-slot']",
  ];
  // Intended tints: reported as "allowed", not as failures. Each needs a reason (see docs/test-cases.md).
  const DESIGNED = [
    [".main-entityHeader-backgroundColor", "page colour band behind a playlist/album/profile header, lowered to 0.7"],
    ["[data-testid='topbar'] > div:first-child", "sticky top bar tint while scrolled"],
    [".glass-stuck", "pinned track-list header tint"],
    [".glass-sticky", "sticky band, tinted in while scrolled (opaque.ts)"],
    [".main-nowPlayingView-headerContainerV2", "sticky panel title bar tint while scrolled"],
    [".encore-announcement-set", "Spotify's info banner (a message, coloured on purpose)"],
    ["[style*='--lyrics-color-background'] > :empty", "lyrics colour: line colours are chosen to contrast with it, so it stays solid"],
    ["a[href^='/genre/'], a[href^='/browse/'], a[href='/concerts']", "browse category tiles are coloured on purpose"],
  ];
  const seen = new Set();
  const out = [];
  const mainWidth = document.querySelector("#main-view")?.getBoundingClientRect().width ?? innerWidth;
  // Spotify's surface colours as resolved at the top level (inside the glass some are redefined).
  const SURFACES = new Set();
  const probe = document.createElement("div");
  document.body.appendChild(probe);
  for (const v of ["--background-base", "--background-highlight", "--background-press", "--background-elevated-base", "--background-elevated-highlight", "--background-tinted-base", "--spice-main", "--spice-main-elevated", "--spice-highlight", "--spice-card"]) {
    probe.style.backgroundColor = `var(${v})`;
    const c = getComputedStyle(probe).backgroundColor;
    if (!c.startsWith("rgba")) SURFACES.add(c); // opaque colours only
  }
  probe.remove();
  const name = (e) =>
    e.tagName.toLowerCase() +
    (e.id ? `#${e.id}` : "") +
    (e.dataset?.testid ? `[data-testid=${e.dataset.testid}]` : "") +
    (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\s+/).slice(0, 3).join(".") : "");
  const path = (e) => {
    const p = [];
    for (let n = e; n && n !== document.body && p.length < 5; n = n.parentElement) p.unshift(name(n));
    return p.join(" > ");
  };
  const alpha = (c) => (c.startsWith("rgba") ? parseFloat(c.split(",")[3]) : c === "transparent" ? 0 : 1);
  for (const scopeSel of SCOPES) {
    for (const scope of document.querySelectorAll(scopeSel)) {
      const sr = scope.getBoundingClientRect();
      for (const el of [scope, ...scope.querySelectorAll("*")]) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (IGNORE.some((s) => el.closest(s))) continue;
        if (/^(IMG|CANVAS|VIDEO|svg|path|BUTTON|INPUT)$/i.test(el.tagName)) continue;
        const r = el.getBoundingClientRect();
        // Only what can be seen: inside the window and inside its panel (rows scrolled under the player bar are not).
        if (r.bottom <= Math.max(0, sr.top) || r.top >= Math.min(innerHeight, sr.bottom) || r.right <= 0 || r.left >= innerWidth) continue;
        if (r.width < 100 || r.height < 28) {
          // Small boxes: only flag a solid fill in one of Spotify's surface colours. Those are cut-outs that
          // fake transparency against a solid card (Settings zoom steps) and show as boxes on glass.
          // Round shapes (radio circles, avatars) are controls, not cut-outs.
          if (r.width < 20 || r.height < 20) continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === "hidden" || parseFloat(cs.borderTopLeftRadius) >= Math.min(r.width, r.height) / 2) continue;
          if (alpha(cs.backgroundColor) >= 0.85 && SURFACES.has(cs.backgroundColor))
            out.push({ where: path(el), what: `small cut-out ${cs.backgroundColor}`, box: `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`, scope: scopeSel, allowed: DESIGNED.find(([s]) => el.closest(s))?.[1] });
          continue;
        }
        for (const pseudo of [null, "::before", "::after"]) {
          const cs = getComputedStyle(el, pseudo);
          if (pseudo && (cs.content === "none" || cs.display === "none")) continue;
          // A pseudo-element has its own size (e.g. a 1px divider line), not its parent's.
          if (pseudo && (parseFloat(cs.width) < 100 || parseFloat(cs.height) < 28)) continue;
          if (cs.visibility === "hidden" || cs.display === "none" || parseFloat(cs.opacity) < 0.05) continue;
          // Ignore surfaces fully hidden by an ancestor's opacity.
          let o = 1;
          for (let n = el; n && o > 0.05; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity);
          if (o <= 0.05) continue;
          const bg = cs.backgroundColor;
          const img = cs.backgroundImage;
          // A picture covering most of the box hides the fill (e.g. a card's placeholder colour under its art).
          const covered = [...el.querySelectorAll("img, canvas, video")].some((m) => {
            const b = m.getBoundingClientRect();
            return b.width * b.height >= 0.8 * r.width * r.height;
          });
          const hasPicture = img.includes("url(") || covered;
          const kinds = [];
          // Opacity counts: a colour layer faded to 0.55 is a tint, not a solid surface.
          const effective = alpha(bg) * o * (pseudo ? parseFloat(cs.opacity) : 1);
          // A fill faded out by a gradient mask is a wash, not a slab. Judge the mask actually applied,
          // never a class name: a class can be there while the rule behind it no longer matches.
          let faded = false;
          for (let n = el; n && !faded; n = n.parentElement) faded = /gradient/.test(getComputedStyle(n).maskImage || getComputedStyle(n).webkitMaskImage || "");
          if (effective >= 0.85 && !hasPicture && !faded) kinds.push(`solid ${bg}`);
          // A translucent wash across the page still shows a hard line where it ends, if nothing fades it.
          else if (effective >= 0.25 && !hasPicture && !faded && img === "none" && r.width >= 0.8 * mainWidth && r.bottom < innerHeight)
            kinds.push(`hard-edged band ${bg} at ${Math.round(effective * 100)}% ending at y=${Math.round(r.bottom)}`);
          // A gradient that ends fully transparent is a fade; one that ends in a colour leaves an edge.
          // The first gradient's body, up to its matching parenthesis (colours contain parentheses too).
          let first = "";
          const start = img.indexOf("gradient(");
          if (start >= 0) {
            let depth = 0;
            for (let i = start + "gradient".length; i < img.length; i++) {
              if (img[i] === "(") depth++;
              else if (img[i] === ")" && --depth === 0) {
                first = img.slice(start, i);
                break;
              }
            }
          }
          const lastStop = [...first.matchAll(/rgba?\([^)]*\)|transparent/g)].pop()?.[0] ?? "";
          const fadesOut = lastStop === "transparent" || alpha(lastStop) === 0;
          if (img !== "none" && !img.includes("url(") && /gradient/.test(img) && !fadesOut && !faded && !/rgba\(255, 255, 255, 0\.0?9\)/.test(img))
            kinds.push(`gradient ${img.slice(0, 90)}`);
          const designed = DESIGNED.find(([s]) => el.closest(s));
          for (const k of kinds)
            out.push({
              where: path(el) + (pseudo ?? ""),
              what: k,
              box: `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`,
              scope: scopeSel,
              allowed: designed?.[1],
            });
        }
      }
    }
  }
  return out;
}

function countSelectors(sels) {
  const res = {};
  for (const [k, v] of Object.entries(sels)) {
    try {
      res[k] = document.querySelectorAll(v.replace(/::[a-z-]+/g, "")).length;
    } catch (e) {
      res[k] = `invalid: ${e.message}`;
    }
  }
  return res;
}

// True when the top-most element at the centre of `sel` is inside it, i.e. nothing covers it.
function onTop(sel) {
  const el = [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0);
  if (!el) return { ok: false, why: `${sel} not found` };
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return { ok: !!hit && el.contains(hit), why: hit ? `top element is ${hit.tagName.toLowerCase()}.${String(hit.className).split(" ")[0]}` : "nothing at centre" };
}

// ---------- Cases ----------
// Each case: id, what it covers, steps (open the surface), expect (selectors that must match here),
// check (extra assertions, return [{ok, name, why}]), cleanup.
const firstHref = (prefix) => run((p) => document.querySelector(`a[href^="${p}"]`)?.getAttribute("href") ?? null, prefix);
const ctx = {};
// A case with nothing to open must fail: navigating nowhere would test the previous page and pass.
const open = (value, path) => {
  if (!value) throw new Error("nothing to open for this case");
  return go(path ?? value);
};

const CASES = [
  {
    id: "health",
    what: "Theme loaded; nothing raised above Spotify's dialogs (dialogs were once covered by the app)",
    steps: async () => {
      await go("/");
      await sleep(1500);
      Object.assign(ctx, await run(() => ({
        album: Spicetify.Player.data?.item?.album?.uri ?? null,
        artist: Spicetify.Player.data?.item?.artists?.[0]?.uri ?? null,
        user: Spicetify.Platform?.username ?? null,
        version: Spicetify.Platform?.version ?? null,
      })));
      ctx.playlist = await firstHref("/playlist/");
    },
    check: async () => {
      const r = await run(() => {
        const main = getComputedStyle(document.querySelector("#main"));
        const bd = document.querySelector(".glass-backdrop");
        return {
          glass: document.documentElement.classList.contains("glass"),
          mainZ: main.zIndex,
          backdropZ: bd ? getComputedStyle(bd).zIndex : "missing",
          art: !!document.querySelector(".glass-backdrop__layer.is-visible"),
          track: !!document.querySelector("[data-testid='now-playing-bar'] a[href^='/album/']"),
          backdropSetting: document.documentElement.dataset.glassBackdrop,
        };
      });
      return [
        // Right after (re)loading with a paused track Spicetify.Player.data can be empty; the art used to stay
        // missing until the next song change.
        {
          name: "album-art backdrop showing (track loaded, backdrop setting on)",
          ok: !r.track || r.backdropSetting === "off" || r.art,
          why: `track ${r.track}, setting ${r.backdropSetting}, art layer visible ${r.art}`,
        },
        { name: "theme.js ran (html.glass)", ok: r.glass },
        { name: "#main keeps Spotify's z-index 0", ok: r.mainZ === "0", why: `z-index ${r.mainZ}` },
        { name: "backdrop is below the app (z-index -1)", ok: r.backdropZ === "-1", why: `z-index ${r.backdropZ}` },
      ];
    },
    expect: ["main-view", "library", "now-playing", "right-sidebar", "global-nav", "search-input", "backdrop"],
  },
  { id: "home", what: "Home feed, shortcut tiles, shelves, cards", steps: () => go("/"), wait: "[data-encore-id='card']", expect: ["card"] },
  {
    id: "home-hover",
    what: "Home colour wash, which only takes a colour while a shortcut tile is hovered",
    steps: async () => {
      await hoverSel("#main-view [data-testid='home-page'] a[href^='/playlist/'], #main-view [data-testid='home-page'] a[href^='/album/']");
      await sleep(1500);
    },
    expect: ["colour-washes"],
  },
  {
    id: "playlist",
    what: "Playlist header colour band, action bar, track rows, sticky header",
    steps: async () => go(ctx.playlist ?? "/collection/tracks"),
    wait: "#main-view [role='grid'] [role='row'][aria-rowindex]",
    expect: ["track-row", "track-header", "page-bodies", "entity-band"],
  },
  {
    id: "playlist-scrolled",
    what: "Pinned track-list header and top bar while scrolled",
    steps: async () => {
      await run(() => {
        document.querySelector("#main-view [data-overlayscrollbars-viewport]")?.scrollTo(0, 900);
      });
      await sleep(800);
    },
    check: async () => {
      const r = await run(() => {
        const h = document.querySelector(".main-trackList-trackListHeader");
        const v = document.querySelector("#main-view");
        const vp = document.querySelector("#main-view [data-overlayscrollbars-viewport]");
        return {
          ok: !!document.querySelector(".glass-stuck"),
          why: `header top ${Math.round(h?.getBoundingClientRect().top)}, view top ${Math.round(v?.getBoundingClientRect().top)}, scrolled ${vp?.scrollTop}, selector var "${getComputedStyle(document.documentElement).getPropertyValue("--glass-sel-track-header").trim()}"`,
        };
      });
      return [{ name: "pinned track-list header marked .glass-stuck", ...r }];
    },
    expect: ["top-bar-bg"],
  },
  { id: "liked", what: "Liked Songs", steps: () => go("/collection/tracks"), wait: "#main-view [role='grid'] [role='row'][aria-rowindex]", expect: ["track-row"] },
  { id: "album", what: "Album page", steps: async () => open(ctx.album, `/album/${ctx.album?.split(":").pop()}`), wait: "[data-testid='entity-header']", expect: ["track-row"] },
  {
    id: "artist",
    what: "Artist page: photo header, overscroll colour layer, popular tracks, discography",
    steps: async () => open(ctx.artist, `/artist/${ctx.artist?.split(":").pop()}`),
    wait: "[data-testid='entity-header'], .before-scroll-node [style*='background-image']",
    expect: [],
  },
  {
    id: "artist-scrolled",
    what: "Artist page scrolled: photo leaves with the page, no solid slab",
    steps: async () => {
      await run(() => document.querySelector("#main-view [data-overlayscrollbars-viewport]")?.scrollTo(0, 700));
      await sleep(800);
    },
  },
  { id: "search", what: "Search / browse categories", steps: () => go("/search"), wait: "#main-view a[href^='/genre/'], #main-view [data-encore-id='card']" },
  {
    id: "search-results",
    what: "Search results: top result, songs, chips",
    steps: async () => {
      await go("/search/dune");
      await waitFor("#main-view [role='row'], #main-view [data-encore-id='card']");
      ctx.show = await firstHref("/show/");
      ctx.episode = await firstHref("/episode/");
      if (!ctx.show || !ctx.episode) {
        await go("/search/dune/podcastAndEpisodes");
        await waitFor("#main-view a[href^='/show/']");
        await waitFor("#main-view a[href^='/episode/']");
        ctx.show ??= await firstHref("/show/");
        ctx.episode ??= await firstHref("/episode/");
      }
    },
  },
  { id: "show", what: "Podcast show page", steps: async () => open(ctx.show), wait: "[data-testid='entity-header'], #main-view h1" },
  { id: "episode", what: "Podcast episode page", steps: async () => open(ctx.episode), wait: "#main-view [data-testid='episode'], #main-view [data-testid='play-button']" },
  { id: "profile", what: "User profile page", steps: async () => open(ctx.user, `/user/${ctx.user}`), wait: "#main-view h1" },
  { id: "preferences", what: "Settings page", steps: () => go("/preferences"), wait: "#main-view h1, #main-view [role='switch']" },
  {
    id: "preferences-zoom",
    what: "Settings → zoom level picker (steps were painted as cut-out boxes)",
    steps: async () => {
      await run(() => document.querySelector(".x-settings-zoomContainer")?.scrollIntoView({ block: "center" }));
      await sleep(600);
    },
    expect: ["zoom-step"],
  },
  {
    id: "preferences-end",
    what: "Settings, rest of the page",
    steps: async () => {
      await run(() => {
        const vp = document.querySelector("#main-view [data-overlayscrollbars-viewport]");
        vp?.scrollTo(0, vp.scrollHeight);
      });
      await sleep(800);
    },
  },
  { id: "content-feed", what: "What's New / notifications feed", steps: () => go("/content-feed"), wait: "#main-view h1" },
  { id: "history", what: "Recently played (opens in the right panel)", steps: () => go("/history"), wait: "#main-view h1" },
  { id: "lyrics", what: "Lyrics page", steps: () => go("/lyrics"), wait: "#main-view" },
  {
    id: "npv",
    what: "Now-playing panel (right sidebar): cover, cards",
    steps: async () => {
      await go("/");
      const open = await exists("#Desktop_PanelContainer_Id .main-nowPlayingView-section");
      if (!open) await clickSel("[data-testid='cover-art-button']").catch(() => {});
      await sleep(1000);
    },
    expect: ["npv-root", "npv-section"],
  },
  {
    id: "npv-scrolled",
    what: "Now-playing panel scrolled to credits / queue cards",
    steps: async () => {
      await run(() => {
        const s = [...document.querySelectorAll("#Desktop_PanelContainer_Id *")].find((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY));
        s?.scrollTo(0, 800);
      });
      await sleep(600);
    },
  },
  {
    id: "queue",
    what: "Queue panel",
    steps: async () => {
      await clickSel("[data-testid='control-button-queue']");
      await sleep(1000);
    },
    cleanup: async () => clickSel("[data-testid='control-button-queue']").catch(() => {}),
  },
  {
    id: "devices",
    what: "Connect to a device panel/popover",
    steps: async () => {
      await clickSel("[data-testid='control-button-connect'], [aria-label='Connect to a device']");
      await sleep(1000);
    },
    cleanup: async () => {
      await escape();
      await clickSel("[data-testid='control-button-connect'], [aria-label='Connect to a device']").catch(() => {});
    },
  },
  {
    id: "friends",
    what: "Friend Activity panel",
    steps: async () => {
      await clickSel("#global-nav-bar [aria-label='Listening activity'], [aria-label='Friend Activity']");
      await sleep(1000);
    },
    cleanup: async () => clickSel("#global-nav-bar [aria-label='Listening activity'], [aria-label='Friend Activity']").catch(() => {}),
  },
  {
    id: "context-menu",
    what: "Right-click menu on a card",
    steps: async () => {
      await go("/");
      await waitFor("[data-encore-id='card']");
      await sleep(800);
      // Right after a navigation the first right-click is sometimes swallowed; try again once.
      for (let i = 0; i < 2 && !(await exists("#context-menu")); i++) {
        await clickSel("#main-view [data-encore-id='card']", "right");
        await sleep(700);
      }
    },
    expect: ["context-menu"],
    check: async () => [{ name: "one layer of glass", ...(await run(singleGlass)) }, { name: "menu is on top", ...(await run(onTop, "#context-menu")) }],
  },
  {
    id: "submenu",
    what: "Submenu (Add to playlist) with its search field",
    steps: async () => {
      await hoverSel("#context-menu [role='menuitem'][aria-haspopup='menu']");
      await sleep(900);
    },
    expect: ["submenu"],
    check: async () => [
      { name: "one layer of glass", ...(await run(singleGlass)) },
      { name: "submenu is on top", ...(await run(onTop, "[data-encore-id='popover'][data-trigger='ContextMenuSubmenu']")) },
      {
        name: "submenu is the parent's glass, slightly darker",
        ...(await run(() => {
          const style = (s) => getComputedStyle(document.querySelector(s));
          const sub = style("[data-encore-id='popover'][data-trigger='ContextMenuSubmenu']");
          const menu = style("#context-menu");
          const alpha = (c) => (c.startsWith("rgba") ? parseFloat(c.split(",")[3]) : 1);
          const d = alpha(sub.backgroundColor) - alpha(menu.backgroundColor);
          return {
            ok: d > 0 && d <= 0.1 && sub.backdropFilter === menu.backdropFilter && sub.backdropFilter !== "none" && sub.filter === "none",
            why: `fill ${alpha(menu.backgroundColor)} -> ${alpha(sub.backgroundColor)}, blur ${menu.backdropFilter} / ${sub.backdropFilter}, filter ${sub.filter}`,
          };
        })),
      },
    ],
    cleanup: escape,
  },
  {
    id: "track-menu",
    what: "Track row '...' menu",
    steps: async () => {
      await go("/collection/tracks");
      // Scoped to the main view: the library is also a grid with numbered rows.
      await waitFor("#main-view [role='grid'] [role='row'][aria-rowindex='2']");
      await hoverSel("#main-view [role='grid'] [role='row'][aria-rowindex='2']");
      await clickSel("#main-view [role='grid'] [role='row'][aria-rowindex='2'] button[aria-label^='More options']");
      await sleep(600);
    },
    check: async () => [{ name: "one layer of glass", ...(await run(singleGlass)) }],
    cleanup: escape,
  },
  {
    id: "profile-menu",
    what: "Account menu (avatar)",
    steps: async () => {
      await clickSel("#global-nav-bar [data-testid='user-widget-link'], #global-nav-bar button[data-testid='user-widget-link'], #global-nav-bar button:has(figure)");
      await sleep(600);
    },
    check: async () => [{ name: "one layer of glass", ...(await run(singleGlass)) }],
    cleanup: escape,
  },
  {
    id: "library-open",
    what: "Library opened to its list (from the collapsed rail)",
    steps: async () => {
      await setLibrary("open");
      await sleep(800);
    },
  },
  {
    id: "library-sort",
    what: "Library sort / view dropdown",
    steps: async () => {
      await setLibrary("open");
      await clickSel("#Desktop_LeftSidebar_Id button[aria-label^='Recents'], #Desktop_LeftSidebar_Id [data-testid='sort-button']");
      await sleep(600);
    },
    check: async () => [{ name: "one layer of glass", ...(await run(singleGlass)) }],
    cleanup: escape,
  },
  {
    id: "library-expanded",
    what: "Expanded library lying over the main view: the page under it must not show through",
    steps: async () => {
      await setLibrary("expanded");
      await sleep(1000);
    },
    check: async () => {
      const r = await run(() => {
        const v = document.querySelector("#main-view");
        return { inert: v.hasAttribute("inert"), opacity: getComputedStyle(v).opacity };
      });
      return [{ name: "covered main view is hidden", ok: !r.inert || r.opacity === "0", why: `inert ${r.inert}, opacity ${r.opacity}` }];
    },
    cleanup: () => setLibrary("open"),
  },
  {
    id: "tooltip",
    what: "Tooltip on a player control",
    steps: async () => {
      // Off any control first, so a tooltip has to mount; then record every state its container goes through.
      await mouse("mouseMoved", 700, 500);
      await sleep(800);
      await run(() => {
        window.__glassTips = [];
        const sample = () => {
          for (const c of document.querySelectorAll("#context-menu")) {
            const cs = getComputedStyle(c);
            const kind = !c.firstElementChild ? "empty" : c.querySelector(":scope > .main-contextMenu-tippy") ? "tooltip" : "other";
            const drawn = parseFloat(cs.borderTopWidth) > 0 || cs.boxShadow !== "none" || cs.backgroundImage !== "none" || (cs.backdropFilter || "none") !== "none";
            window.__glassTips.push(kind + (drawn ? " drawn" : " bare"));
          }
        };
        const o = new MutationObserver(sample);
        o.observe(document.body, { childList: true, subtree: true });
        setTimeout(() => o.disconnect(), 6000);
      });
      await hoverSel("[data-testid='control-button-skip-forward']");
      await sleep(1500);
    },
    check: async () => {
      const seen = await run(() => [...new Set(window.__glassTips)]);
      return [
        { name: "a tooltip was seen", ok: seen.some((s) => s.startsWith("tooltip")), why: seen.join(", ") },
        { name: "its container draws nothing of its own (no dot, no frame around the tooltip)", ok: !seen.includes("empty drawn") && !seen.includes("tooltip drawn"), why: seen.join(", ") },
      ];
    },
  },
  {
    id: "volume",
    what: "Volume slider and extra controls in the now-playing bar",
    steps: async () => {
      await hoverSel("[data-testid='volume-bar']");
      await sleep(500);
    },
  },
  {
    id: "modal",
    what: "Dialog (Edit details) must be on top and glass",
    steps: async () => {
      await go(ctx.playlist ?? "/");
      await waitFor("[data-testid='entity-header']");
      await clickSel("[data-testid='entity-header'] h1, [data-testid='entity-header'] [data-testid='entityTitle']");
      // No fallback through the playlist's menu: it holds Delete and Remove from profile, and a test must
      // never click a menu item it has not identified. If the title cannot be clicked, the case fails.
      await sleep(900);
    },
    expect: ["modal"],
    check: async () => [{ name: "dialog is on top of the app", ...(await run(onTop, ".GenericModal__overlay > [role='dialog']")) }],
    cleanup: escape,
  },
  // The keyboard shortcuts dialog uses the same GenericModal as "modal" above, but Spotify's hotkey handler
  // ignores keys sent over the debug port, so it is a manual check (docs/test-cases.md).
  {
    id: "glass-settings",
    what: "Glass settings popover",
    steps: async () => {
      await clickSel("[aria-label='Glass settings']");
      await sleep(600);
    },
    check: async () => [{ name: "settings popover is on top", ...(await run(onTop, ".glass-popover")) }],
    cleanup: escape,
  },
  {
    id: "fullscreen",
    what: "Full-screen now playing",
    steps: async () => {
      await clickSel("[data-testid='fullscreen-mode-button'], [aria-label='Full screen'], [aria-label='Enter Full screen']");
      await sleep(1500);
    },
    cleanup: async () => {
      await escape();
      await sleep(800);
    },
  },
];

// ---------- Run ----------
// Spotify serves its app files through its own handler, so request interception never sees them; blocking
// does work. --dev blocks the installed user.css and theme.js and injects the built ones into each page load.
// Reloading (Spotify restores the installed theme) runs at the end and on Ctrl+C.
async function waitForApp() {
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    const ready = await run(() => !!(window.Spicetify?.Platform?.History && document.querySelector("#main-view") && document.documentElement.classList.contains("glass"))).catch(() => false);
    if (ready) return sleep(3000);
  }
  throw new Error("Spotify did not finish loading the theme after the reload.");
}
async function restoreInstalled() {
  await send("Network.setBlockedURLs", { urls: [] }).catch(() => {});
  if (devScript) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: devScript }).catch(() => {});
  await send("Page.reload", { ignoreCache: true }).catch(() => {});
}
let devScript = null;
if (opt("dev")) {
  const css = readFileSync("dist/Glass/user.css", "utf8");
  const js = readFileSync("dist/Glass/theme.js", "utf8");
  await send("Page.enable"); // addScriptToEvaluateOnNewDocument is ignored without it in Spotify's runtime
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: ["*xpui.app.spotify.com/user.css*", "*xpui.app.spotify.com/extensions/theme.js*"] });
  // theme.js waits for Spicetify on its own; the stylesheet goes in once <head> exists.
  const source = `(() => {
    const css = ${JSON.stringify(css)};
    const add = () => { const s = document.createElement("style"); s.id = "glass-dev-css"; s.textContent = css; document.head.appendChild(s); };
    if (document.head) add(); else document.addEventListener("DOMContentLoaded", add, { once: true });
  })();
  ${js}`;
  devScript = (await send("Page.addScriptToEvaluateOnNewDocument", { source })).identifier;
  process.on("SIGINT", async () => {
    await restoreInstalled();
    process.exit(130);
  });
  await send("Page.reload", { ignoreCache: true });
  try {
    await waitForApp();
  } catch (e) {
    await restoreInstalled();
    throw e;
  }
}
if (opt("css")) {
  const css = readFileSync("dist/Glass/user.css", "utf8");
  await run((css) => {
    document.querySelectorAll("link[rel=stylesheet]").forEach((l) => {
      if (/user\.css/.test(l.href)) l.disabled = true;
    });
    let s = document.getElementById("glass-audit-css");
    if (!s) document.head.appendChild(Object.assign((s = document.createElement("style")), { id: "glass-audit-css" }));
    s.textContent = css;
  }, css);
}
await send("Page.bringToFront").catch(() => {});
const frames = await run(() =>
  Promise.race([new Promise((r) => requestAnimationFrame(() => r(true))), new Promise((r) => setTimeout(() => r(false), 2000))]),
);
if (!frames) {
  console.error("Spotify is not rendering (window minimised or covered). Restart it with the flags at the top of this file.");
  if (opt("dev")) await restoreInstalled();
  process.exit(2);
}

// The run must not change what is playing. It refuses to start while something plays (a track change would be
// ambiguous), and fails the case during which the track or the paused state changed.
const playback = () =>
  run(async () => {
    const s = await window.Spicetify.Platform.PlayerAPI.getState();
    return { uri: s?.item?.uri ?? null, paused: s?.isPaused ?? true };
  });
// Test at the default settings: Frost "high" makes menus nearly opaque by the user's own choice. Inline on
// :root only; the saved settings are not touched, and the final reload restores them.
await run(() => {
  document.documentElement.style.setProperty("--glass-opacity-scale", "1");
  document.documentElement.style.setProperty("--glass-blur-scale", "1");
});
// Start only once Spotify can load pages: right after a reload it may not be able to yet.
await send("Network.enable");
await go("/");
if (!(await waitFor("#main-view [data-encore-id='card']", 45000))) {
  console.error("Spotify does not load Home. Failed requests: " + failureList());
  if (opt("dev")) await restoreInstalled();
  process.exit(2);
}
await sleep(3000);
let before = await playback();
if (!before.paused) {
  console.error("Spotify is playing. Pause it first: the audit checks that it does not change playback.");
  if (opt("dev")) await restoreInstalled();
  process.exit(2);
}
const initialLibrary = await libraryState();
const results = [];
for (const c of CASES) {
  if (ONLY.length && !ONLY.includes(c.id)) continue;
  const res = { id: c.id, what: c.what, errors: [], missing: [], artifacts: [], checks: [] };
  try {
    await c.steps?.();
    if (c.wait && !(await waitFor(c.wait))) res.errors.push(`page did not show ${c.wait}`);
    await sleep(700);
    // Spotify's error page, or an empty view, has no surfaces to flag and would pass everything.
    for (let i = 0; i < 24 && (await run(() => (document.querySelector("#main-view main")?.innerText.trim().length ?? 0) < 15 && !document.querySelector("#main-view[inert]"))); i++) await sleep(250);
    const broken = await run(() => {
      const text = document.querySelector("#main-view main")?.innerText.trim() ?? "";
      if (/Something went wrong/.test(text)) return "Spotify shows its error page";
      return text.length < 15 && !document.querySelector("#main-view[inert]") ? "the main view is empty" : null;
    });
    if (broken) res.errors.push(broken + ": nothing was checked");
    const counts = await run(countSelectors, SELECTORS);
    res.missing = (c.expect ?? []).filter((k) => counts[k] === 0 || typeof counts[k] === "string").map((k) => `${k} (${SELECTORS[k]}): ${counts[k]}`);
    res.counts = counts;
    res.artifacts = await run(scanArtifacts);
    if (c.check) res.checks = await c.check();
    const png = await screenshot(c.id);
    res.artifacts.push(...(await run(findSeams, { png, layers: SEAM_LAYERS, threshold: SEAM_THRESHOLD })));
  } catch (e) {
    res.errors.push(e.message);
    await screenshot(c.id).catch(() => {});
  }
  try {
    await c.cleanup?.();
  } catch {
    /* best effort */
  }
  const after = await playback().catch(() => before);
  if (after.uri !== before.uri || after.paused !== before.paused) res.errors.push("this case changed playback (track or paused state)");
  before = after;
  res.allowed = res.artifacts.filter((a) => a.allowed);
  res.artifacts = res.artifacts.filter((a) => !a.allowed);
  res.ok = !res.errors.length && !res.missing.length && !res.artifacts.length && res.checks.every((x) => x.ok);
  results.push(res);
  console.log(`${res.ok ? "PASS" : "FAIL"}  ${c.id}${res.ok ? "" : `  (${[res.errors.length && `${res.errors.length} error`, res.missing.length && `${res.missing.length} missing selector`, res.artifacts.length && `${res.artifacts.length} artifact`, res.checks.filter((x) => !x.ok).length && "check failed"].filter(Boolean).join(", ")})`}`);
}

const md = [`# Glass audit ${new Date().toISOString()}`, "", `Spotify ${ctx.version ?? "?"}`, ""];
for (const r of results) {
  md.push(`## ${r.ok ? "PASS" : "FAIL"} ${r.id}: ${r.what}`, "", `![${r.id}](${r.id}.png)`, "");
  for (const e of r.errors) md.push(`- error: ${e}`);
  for (const m of r.missing) md.push(`- selector matches nothing: ${m}`);
  for (const ch of r.checks) md.push(`- ${ch.ok ? "ok" : "FAILED"}: ${ch.name}${ch.why ? ` (${ch.why})` : ""}`);
  for (const a of r.artifacts) md.push(`- artifact: \`${a.where}\` ${a.what} at ${a.box}`);
  for (const a of r.allowed ?? []) md.push(`- allowed (${a.allowed}): \`${a.where}\``);
  md.push("");
}
writeFileSync(`${OUT}/report.md`, md.join("\n"));
writeFileSync(`${OUT}/report.json`, JSON.stringify({ ctx, results }, null, 1));
console.log(`\nReport: ${OUT}/report.md`);
console.log("failed requests: " + failureList());
await escape();
await setLibrary(initialLibrary);
if (opt("dev")) await restoreInstalled();
else await send("Page.reload").catch(() => {}); // drops the default settings applied above
ws.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
