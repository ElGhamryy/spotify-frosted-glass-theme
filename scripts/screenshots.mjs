// Captures the README screenshots from a running Spotify while music plays, with personal data masked.
//
// Start Spotify with a local debug port (see docs/test-cases.md) and pause it, then:
//   npm run screenshots
// Output: docs/images/*.webp at 1920x1080. Look at every image before committing it.
//
// It plays the albums below (audibly, at the current volume; the plays count in the user's history), chosen
// because each cover makes a different backdrop.
//
// Privacy, applied only while capturing: the display name and username are replaced with "Listener", the
// account button is removed, the library is filtered to Albums, blocks about the user's own listening or
// location are hidden, and only public pages are used. A capture is refused while a name is still visible.
// Afterwards the track, position, paused state, library, window metrics and page are put back and checked.

import { mkdirSync, writeFileSync } from "node:fs";

const OUT = "docs/images";
mkdirSync(OUT, { recursive: true });
const targets = await (await fetch("http://127.0.0.1:9222/json/list")).json();
const page = targets.find((t) => t.type === "page" && t.url.includes("xpui"));
if (!page) throw new Error("Spotify is not running with --remote-debugging-port=9222.");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let seq = 0;
const waiting = new Map();
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  waiting.get(msg.id)?.(msg);
  waiting.delete(msg.id);
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    const t = setTimeout(() => reject(new Error(`${method} timed out`)), 20000);
    waiting.set(id, (msg) => (clearTimeout(t), msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function run(fn, arg) {
  const r = await send("Runtime.evaluate", { expression: `(${fn})(${JSON.stringify(arg ?? null)})`, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}
async function until(what, fn, arg, ms = 20000) {
  for (let t = 0; t < ms; t += 300) {
    const v = await run(fn, arg).catch(() => null);
    if (v) return v;
    await sleep(300);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const go = (path) => run((p) => window.Spicetify.Platform.History.push(p), path);
const mouse = (type, x, y, button = "none", clickCount = 0) => send("Input.dispatchMouseEvent", { type, x, y, button, clickCount });
async function click(c, button = "left") {
  await mouse("mouseMoved", c.x, c.y);
  await mouse("mousePressed", c.x, c.y, button, 1);
  await mouse("mouseReleased", c.x, c.y, button, 1);
}
// Centre of an element that really is the top one there, waiting for it to appear.
const centre = (sel) =>
  until(sel, (sel) => {
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      if (r.width && x > 0 && y > 0 && x < innerWidth && y < innerHeight && el.contains(document.elementFromPoint(x, y))) return { x, y };
    }
    return null;
  }, sel, 8000);
async function escape() {
  for (let i = 0; i < 2; i++) {
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(150);
  }
}
const appReady = () => until("Spotify to load", () => !!(window.Spicetify?.Platform?.PlayerAPI && window.Spicetify.Platform.History && document.querySelector("#main-view [data-overlayscrollbars-viewport]")), null, 40000).then(() => sleep(2500));

// ---- Playback ----
const player = () =>
  run(async () => {
    const api = window.Spicetify.Platform.PlayerAPI;
    const s = await api.getState();
    const q = await api.getQueue?.();
    return { uri: s?.item?.uri ?? null, album: s?.item?.album?.uri ?? null, context: s?.context?.uri ?? null, paused: s?.isPaused ?? true, position: s?.positionAsOfTimestamp ?? 0, queued: q?.queued?.length ?? 0 };
  });
// Plays an album and waits until it is really the one playing and its art is on screen.
async function playAlbum(uri, glass = true) {
  await run((uri) => window.Spicetify.Platform.PlayerAPI.play({ uri }, {}, { skipTo: { index: 1 } }), uri); // the second track: an opening track can be licensed from another release, with other art
  await until(`album to play`, async (uri) => {
    const s = await window.Spicetify.Platform.PlayerAPI.getState();
    return !s.isPaused && !s.isBuffering && s.context?.uri === uri;
  }, uri);
  if (glass) await until("album-art backdrop", () => !!document.querySelector(".glass-backdrop__layer.is-visible"));
  await sleep(4000); // crossfade done, progress bar under way
}

// ---- Privacy ----
const who = await until("the user's name (needed to mask it)", async () => {
  const me = await window.Spicetify?.Platform?.UserAPI?.getUser?.();
  const user = window.Spicetify?.Platform?.username ?? me?.username;
  return me?.displayName && user ? { name: me.displayName, user } : null;
});
const WORDS = [who.name, who.user];
const HIDE = ["You Liked", "On tour", "Next in queue", "Concerts near you"]; // own listening, or location
async function mask() {
  const left = await run(({ words, hide }) => {
    // Default settings in the images (inline only; the saved ones are not touched).
    for (const v of ["--glass-opacity-scale", "--glass-blur-scale"]) document.documentElement.style.setProperty(v, "1");
    if (!document.getElementById("glass-shot-mask"))
      document.head.appendChild(Object.assign(document.createElement("style"), { id: "glass-shot-mask", textContent: "[data-testid='user-widget-link'] { display: none !important; }" }));
    for (const h of document.querySelectorAll("#main-view h2, #main-view h3, #Desktop_PanelContainer_Id h2, #Desktop_PanelContainer_Id h3"))
      if (hide.includes(h.textContent.trim())) (h.closest(".main-nowPlayingView-section") ?? h.parentElement).style.visibility = "hidden";
    const hit = (t) => words.some((w) => t.toLowerCase().includes(w.toLowerCase()));
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (hit(n.nodeValue)) n.nodeValue = "Listener";
    return document.body.innerText.split("\n").filter(hit).length;
  }, { words: WORDS, hide: HIDE });
  if (left) throw new Error(`personal text still visible on ${left} line(s); not capturing`);
}
async function shot(name, { park = true } = {}) {
  if (park) await mouse("mouseMoved", 1500, 1030), await sleep(900);
  const p = await player();
  if (p.paused) throw new Error(`${name}: playback stopped; not capturing`);
  await mask();
  const r = await send("Page.captureScreenshot", { format: "webp", quality: 92 });
  await mask(); // nothing personal appeared while capturing
  writeFileSync(`${OUT}/${name}.webp`, Buffer.from(r.data, "base64"));
  console.log(`${OUT}/${name}.webp`);
}

// ---- Library ----
// Filter chips. While one is on, Spotify hides the others; clicking the active one turns it off.
const CHIP = (label) => `#Desktop_LeftSidebar_Id [data-encore-id='chip'][aria-label="${label}"]`;
const ACTIVE_CHIP = "#Desktop_LeftSidebar_Id [data-encore-id='chip'][aria-checked='true']";
const libraryOpen = () => run(() => !document.querySelector("#Desktop_LeftSidebar_Id button[aria-label='Open Your Library']"));
const press = (l) => run((l) => document.querySelector(`#Desktop_LeftSidebar_Id button[aria-label="${l}"]`)?.click(), l).then(() => sleep(1200));
// The active filter's label (e.g. "Playlists"), or null when none is on.
const activeFilter = () => run((s) => document.querySelector(s)?.getAttribute("aria-label") ?? null, ACTIVE_CHIP);
async function library({ open, filter }) {
  if (!(await libraryOpen())) await press("Open Your Library");
  const now = await activeFilter();
  if (now !== filter) {
    if (now) await click(await centre(CHIP(now))), await sleep(1200);
    if (filter) await click(await centre(CHIP(filter))), await sleep(1200);
  }
  if ((await activeFilter()) !== filter) throw new Error("the library filter did not switch");
  if (!open) await press("Collapse Your Library");
}

const ALBUMS = {
  dune: "spotify:album:56k8ay5oE5apR61WIeE4wQ", // Dune (Original Motion Picture Soundtrack), 2021
  cyberpunk: "spotify:album:0j3Idieeln2mEJKdhfCzPb", // Cyberpunk: Edgerunners
  silo: "spotify:album:7fS2m6JD2Z3lqsq8AZMipw", // SILO: Season 2
  hades: "spotify:album:57mGfvVFvAuGhzS1RlNzvm", // Hades II
};

// ---- Capture ----
const start = await player();
const startOpen = await libraryOpen();
// The filter can only be read with the library open.
const readFilter = async () => {
  const wasOpen = await libraryOpen();
  if (!wasOpen) await press("Open Your Library");
  const on = await activeFilter();
  if (!wasOpen) await press("Collapse Your Library");
  return on;
};
const startFilter = await readFilter();
if (!start.paused) throw new Error("Pause Spotify first.");
if (start.queued) throw new Error(`${start.queued} manually queued song(s) would be lost; not starting.`);
// Opens the album's page and waits for its header and for every picture on screen to have loaded.
async function openAlbum(uri) {
  await go("/album/" + uri.split(":").pop());
  await until("the album page", (id) => window.Spicetify.Platform.History.location.pathname.endsWith(id) && !!document.querySelector("[data-testid='album-page'] [data-testid='entity-header'] h1"), uri.split(":").pop());
  await until("every picture to load", () => [...document.images].every((i) => {
    const r = i.getBoundingClientRect();
    return r.width < 8 || r.bottom < 0 || r.top > innerHeight || (i.complete && i.naturalWidth > 0);
  }), null, 15000);
  await sleep(800);
}
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7).split(",");
const want = (n) => !only || only.includes(n);
let failure = null;
try {
  await send("Emulation.setDeviceMetricsOverride", { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await library({ open: false, filter: "Albums" });
  if (want("before")) {
    // The same page with Glass blocked, then on. colors.css stays: Spotify's own colours go through it.
    await send("Network.enable");
    await send("Network.setBlockedURLs", { urls: ["*xpui.app.spotify.com/user.css*", "*xpui.app.spotify.com/extensions/theme.js*"] });
    await send("Page.reload", { ignoreCache: true });
    await sleep(3000);
    await appReady();
    await playAlbum(ALBUMS.dune, false);
    await openAlbum(ALBUMS.dune);
    await shot("before");
    await send("Network.setBlockedURLs", { urls: [] });
    await send("Page.reload", { ignoreCache: true });
    await sleep(3000);
    await appReady();
  }
  for (const [name, uri] of Object.entries(ALBUMS))
    if (want(name)) {
      await playAlbum(uri);
      await openAlbum(uri);
      await shot(name);
    }
  if (want("menus")) {
    await playAlbum(ALBUMS.hades);
    await openAlbum(ALBUMS.hades);
    const row = await until("a track row", () => {
      const r = document.querySelector("#main-view [role='grid'] [role='row'][aria-rowindex='3']")?.getBoundingClientRect();
      return r && r.bottom < innerHeight - 100 ? { x: r.x + r.width * 0.45, y: r.y + r.height / 2 } : null;
    });
    await click(row, "right");
    // Only hovers (never clicks) an item it has identified: Share, whose entries are generic. "Add to playlist"
    // would list the user's playlists.
    const share = await until("the Share item", () => {
      const e = [...document.querySelectorAll("#context-menu [role='menuitem']")].find((i) => /^Share/.test(i.textContent.trim()));
      const r = e?.getBoundingClientRect();
      return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    });
    await mouse("mouseMoved", share.x, share.y);
    await until("the Share submenu", () => !!document.querySelector("[data-trigger='ContextMenuSubmenu'] [role='menuitem']"));
    await sleep(600);
    await shot("menus", { park: false });
    await escape();
  }
} catch (e) {
  failure = e;
} finally {
  const step = (what, p) => p.catch((e) => console.error(`RESTORE FAILED (${what}): ${e.message}`));
  await step("unblock", send("Network.setBlockedURLs", { urls: [] }));
  await step("menus", escape());
  await step("track", (async () => {
    if (!start.uri) return;
    await run(({ uri, context }) => window.Spicetify.Platform.PlayerAPI.play({ uri: context ?? uri }, {}, { skipTo: { uri } }), start);
    await until("the original track", async (uri) => (await window.Spicetify.Platform.PlayerAPI.getState())?.item?.uri === uri, start.uri);
    await run(() => window.Spicetify.Platform.PlayerAPI.pause());
    await run((ms) => window.Spicetify.Platform.PlayerAPI.seekTo(ms), start.position);
  })());
  await step("pause", run(() => window.Spicetify.Platform.PlayerAPI.pause()));
  await step("library", library({ open: startOpen, filter: startFilter }));
  await sleep(3000); // Spotify saves the filter a moment later; a reload too soon brings it back
  await step("metrics", send("Emulation.clearDeviceMetricsOverride"));
  await step("page", go("/"));
  await step("reload", send("Page.reload", { ignoreCache: true })); // drops the mask
  await sleep(3000);
  await step("load", appReady());
  if ((await readFilter()) !== startFilter) await step("library filter", library({ open: startOpen, filter: startFilter }));
  await sleep(2000);
  const end = await player();
  const endFilter = await readFilter();
  console.log(`restored: track ${end.uri === start.uri}, context ${end.context === start.context}, paused ${end.paused}, library ${(await libraryOpen()) === startOpen}, filter ${endFilter === startFilter}, position ${Math.abs(end.position - start.position) < 1500}`);
  ws.close();
}
if (failure) console.error(`FAILED: ${failure.message}`);
process.exit(failure ? 1 : 0);
