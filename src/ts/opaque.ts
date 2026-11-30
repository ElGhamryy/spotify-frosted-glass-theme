// Many Spotify pages paint solid bands with hashed class names that change between releases
// (Home sections, shelf headers, shortcut tiles). Instead of chasing class names, find elements
// inside the panels whose computed background is exactly the scheme's "main" or "main-elevated"
// color and mark them, so CSS can make them transparent or glass.
//
// Scanning reads layout and styles, so it only looks at nodes that were just added (plus one full
// pass on load and after navigation), and it runs in a single frame after changes settle.

import { selector } from "./selectors";

const MIN_W = 120;
const MIN_H = 36;
const STICKY_MIN_W = 400;

function toRgb(value: string): string {
  const hex = value.trim().replace("#", "");
  if (hex.length !== 6) return "";
  const n = parseInt(hex, 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

export function initOpaque(): void {
  const SCOPES = selector("scopes");
  const SIDEBAR = selector("sidebar");
  const root = getComputedStyle(document.documentElement);
  const main = toRgb(root.getPropertyValue("--spice-main"));
  const elevated = toRgb(root.getPropertyValue("--spice-main-elevated"));
  if (!main) return;

  const pending = new Set<Element>();
  // Nodes are often inserted empty and only grow once their content streams in, so a node that was too
  // small when first seen is looked at again a little later, a few times (e.g. the artist page body,
  // What's New and Recently played items, the now-playing panel at start-up).
  const RETRY_DELAYS = [700, 1500, 3000];
  const tooSmall = new Map<HTMLElement, number>(); // node -> retries done
  const tries = new WeakMap<HTMLElement, number>();
  let fullScan = true;
  let timer = 0;
  let retryTimer = 0;

  function check(el: HTMLElement, sidebar: boolean): void {
    const r = el.getBoundingClientRect();
    if (r.width < MIN_W || r.height < MIN_H) {
      const n = tries.get(el) ?? 0;
      if (n < RETRY_DELAYS.length) tooSmall.set(el, n);
      return;
    }
    const cs = getComputedStyle(el);
    const bg = cs.backgroundColor;
    // A wide sticky band (search filter chips...) covers content scrolling under it. Spotify's surface
    // colour is transparent inside the glass (see _components.scss), so CSS tints it in as the page
    // scrolls, like the top bar.
    if (cs.position === "sticky" && r.width >= STICKY_MIN_W) {
      el.classList.add("glass-sticky");
      return;
    }
    if (bg === main) {
      el.classList.add("glass-clear");
    } else if (elevated && bg === elevated) {
      // Leave image holders (cover art, entity images) alone.
      if (/cover-art|entityImage/.test(el.className)) return;
      // In the sidebar the cards are already glass, so solid boxes inside them are cleared, not re-filled.
      if (sidebar) el.classList.add("glass-clear");
      else if (!el.querySelector("img")) el.classList.add("glass-soft");
    }
    if (cs.backgroundImage.includes(main)) el.classList.add("glass-clear-image");
  }

  function scanTree(top: Element): void {
    const scope = top.closest<HTMLElement>(SCOPES);
    if (!scope) return;
    const sidebar = scope.matches(SIDEBAR);
    if (top instanceof HTMLElement && top.matches("div, section, header, aside")) check(top, sidebar);
    for (const el of top.querySelectorAll<HTMLElement>("div, section, header, aside")) check(el, sidebar);
  }

  function retry(): void {
    retryTimer = 0;
    const batch = [...tooSmall];
    tooSmall.clear();
    for (const [el, n] of batch) {
      tries.set(el, n + 1);
      const scope = el.isConnected ? el.closest<HTMLElement>(SCOPES) : null;
      if (scope) check(el, scope.matches(SIDEBAR));
    }
    scheduleRetry();
  }

  function scheduleRetry(): void {
    if (!tooSmall.size || retryTimer) return;
    const n = Math.min(...tooSmall.values());
    retryTimer = window.setTimeout(() => requestAnimationFrame(retry), RETRY_DELAYS[n]);
  }

  function run(): void {
    timer = 0;
    if (fullScan) {
      fullScan = false;
      pending.clear();
      document.querySelectorAll(SCOPES).forEach(scanTree);
    } else {
      const batch = [...pending];
      pending.clear();
      for (const node of batch) if (node.isConnected) scanTree(node);
    }
    scheduleRetry();
  }

  // A short fixed delay, not a debounce: while a page is still streaming in, a debounce keeps
  // getting pushed back and solid bands stay visible until the page goes quiet. Batching nodes for
  // one short delay keeps the work to one pass per burst.
  const schedule = () => {
    if (timer) return;
    timer = window.setTimeout(() => requestAnimationFrame(run), 24);
  };

  new MutationObserver((mutations) => {
    let queued = false;
    for (const m of mutations) {
      for (const n of m.addedNodes) {
        if (n instanceof Element && n.closest(SCOPES)) {
          pending.add(n);
          queued = true;
        }
      }
    }
    if (queued) schedule();
  }).observe(document.body, { childList: true, subtree: true });

  // A full pass now and again once the page has settled, for anything that changed after it was added.
  // Runs at start-up too: the first page and the now-playing panel render after the theme starts.
  const fullPasses = () => {
    for (const ms of [0, 1500, 4000])
      setTimeout(() => {
        fullScan = true;
        schedule();
      }, ms);
  };
  window.Spicetify?.Platform?.History?.listen(fullPasses);
  fullPasses();
}
