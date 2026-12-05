// Album-art backdrop: two layers crossfade whenever the track changes.
//
// Each layer is a tiny canvas (blur, saturation and brightness are applied while drawing) that CSS
// stretches to the full window. A CSS `filter: blur()` on a window-sized layer is rendered in GPU
// tiles and leaves visible horizontal seams; smooth upscaling of a small image does not.

import { trackPanels } from "./vibrancy";

const IMAGE_PREFIX = "spotify:image:";
const CDN = "https://i.scdn.co/image/";
const W = 64;
const H = 36;

function toUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  return raw.startsWith(IMAGE_PREFIX) ? CDN + raw.slice(IMAGE_PREFIX.length) : raw;
}

// Spicetify.Player.data can stay empty for a while after Spotify (re)loads with a paused track, which left
// only the gradient until the next song change. The player API has the same item, so fall back to it.
async function artUrl(): Promise<string | null> {
  const meta = window.Spicetify?.Player?.data?.item?.metadata;
  const fromData = toUrl(meta?.image_xlarge_url ?? meta?.image_large_url ?? meta?.image_url);
  if (fromData) return fromData;
  try {
    const item = (await window.Spicetify?.Platform?.PlayerAPI?.getState?.())?.item;
    const m = item?.metadata;
    const images: { url: string; label?: string }[] = item?.images ?? [];
    return toUrl(m?.image_xlarge_url ?? m?.image_large_url ?? images.find((i) => i.label === "xlarge" || i.label === "large")?.url ?? images[0]?.url);
  } catch {
    return null;
  }
}

function paint(canvas: HTMLCanvasElement, img: HTMLImageElement): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const light = document.documentElement.dataset.glassScheme === "light";
  ctx.clearRect(0, 0, W, H);
  ctx.filter = light ? "blur(3px) saturate(1.5) brightness(1.1)" : "blur(3px) saturate(1.7) brightness(0.8)";
  // Cover-fit the square art into the wide canvas, overscanning so the blur has no transparent edge.
  const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight) * 1.3;
  const w = img.naturalWidth * scale;
  const h = img.naturalHeight * scale;
  ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);

  // Legibility tint, drawn here rather than as a second full-window CSS layer: stacking two large
  // gradient layers leaves a hard horizontal seam in Chromium.
  ctx.filter = "none";
  const [r, g, b] = light ? [255, 255, 255] : tintRgb();
  const [top, bottom] = light ? [0.35, 0.6] : [0.2, 0.42];
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${top})`);
  grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, ${bottom})`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
}

// Accent colour of the cover, for the sticky bars and the player bar (--glass-accent-rgb). The average of a
// cover is usually a muddy grey, so pixels count by how vivid they are, then the hue is kept and the tone set
// to one that the scheme's text reads on: deep for dark schemes, pale for light ones.
const ACCENT_SIZE = 24;

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

function accentOf(img: HTMLImageElement): { surface: Rgb; fg: Rgb } | null {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = ACCENT_SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, ACCENT_SIZE, ACCENT_SIZE);
  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, ACCENT_SIZE, ACCENT_SIZE).data;
  } catch {
    return null; // a cross-origin image without CORS cannot be read; keep the scheme colour
  }
  let r = 0;
  let g = 0;
  let b = 0;
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    // Vivid, mid-tone pixels decide the colour; near-black, near-white and grey ones barely count.
    const weight = s * s * (1 - Math.abs(l - 0.5) * 2) + 0.002;
    r += data[i] * weight;
    g += data[i + 1] * weight;
    b += data[i + 2] * weight;
    total += weight;
  }
  const [h, s] = rgbToHsl(r / total, g / total, b / total);
  // Greyscale covers keep the scheme's colours rather than taking an arbitrary hue.
  if (s < 0.08) return null;
  const light = document.documentElement.dataset.glassScheme === "light";
  return {
    // Surface tint: deep (or pale) enough for the scheme's text to read on it.
    surface: hslToRgb(h, Math.min(Math.max(s, 0.35), 0.6), light ? 0.9 : 0.16),
    // Foreground accent (icons, checkmarks, fills, primary buttons): bright on dark, deep on light.
    fg: hslToRgb(h, Math.min(Math.max(s, 0.55), 0.85), light ? 0.4 : 0.72),
  };
}

type Rgb = [number, number, number];

// Spotify's own accent colours (checkmarks, big play buttons, toggles, active links) come from Spicetify's
// button variables, so overriding them on :root recolours all of those with the cover.
const ACCENT_VARS = ["--glass-accent-rgb", "--glass-accent-fg-rgb", "--spice-button", "--spice-button-active", "--spice-rgb-button", "--spice-rgb-button-active"];

function setAccent(accent: { surface: Rgb; fg: Rgb } | null): void {
  const root = document.documentElement.style;
  if (!accent) {
    for (const v of ACCENT_VARS) root.removeProperty(v);
    return;
  }
  const fg = accent.fg.join(", ");
  const fgHex = "#" + accent.fg.map((c) => c.toString(16).padStart(2, "0")).join("");
  root.setProperty("--glass-accent-rgb", accent.surface.join(", "));
  root.setProperty("--glass-accent-fg-rgb", fg);
  root.setProperty("--spice-button", fgHex);
  root.setProperty("--spice-button-active", fgHex);
  root.setProperty("--spice-rgb-button", fg);
  root.setProperty("--spice-rgb-button-active", fg);
}

function tintRgb(): [number, number, number] {
  const hex = getComputedStyle(document.documentElement).getPropertyValue("--spice-main").trim().replace("#", "");
  const n = parseInt(hex, 16);
  return hex.length === 6 ? [(n >> 16) & 255, (n >> 8) & 255, n & 255] : [18, 20, 31];
}

export function initBackdrop(): void {
  if (document.querySelector(".glass-backdrop")) return;

  const root = document.createElement("div");
  root.className = "glass-backdrop";
  const makeLayers = (parent: HTMLElement) =>
    [0, 1].map(() => {
      const el = document.createElement("canvas");
      el.className = "glass-backdrop__layer";
      el.width = W;
      el.height = H;
      parent.appendChild(el);
      return el;
    });
  const layers = makeLayers(root);
  // Saturated copy of the layers, shown only inside the glass panels (see vibrancy.ts).
  const vibrant = document.createElement("div");
  vibrant.className = "glass-backdrop__vibrant";
  const vibrantLayers = makeLayers(vibrant);
  root.appendChild(vibrant);
  document.body.prepend(root);
  trackPanels(vibrant);

  let active = 0;
  let current: string | null = null;

  function show(url: string | null): void {
    if (url === current) return;
    current = url;
    const next = layers[1 - active];
    const prev = layers[active];
    const nextCopy = vibrantLayers[1 - active];
    const prevCopy = vibrantLayers[active];
    if (!url) {
      prev.classList.remove("is-visible");
      prevCopy.classList.remove("is-visible");
      setAccent(null);
      return;
    }
    // Load first so the crossfade never shows an empty layer.
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (current !== url) return;
      paint(next, img);
      nextCopy.getContext("2d")?.drawImage(next, 0, 0);
      setAccent(accentOf(img));
      next.classList.add("is-visible");
      nextCopy.classList.add("is-visible");
      prev.classList.remove("is-visible");
      prevCopy.classList.remove("is-visible");
      active = 1 - active;
    };
    img.src = url;
  }

  const refresh = () => {
    void artUrl().then(show);
    // html.glass-playing: the play/pause icon takes the accent only while something plays.
    document.documentElement.classList.toggle("glass-playing", !!window.Spicetify?.Player?.isPlaying?.());
  };
  window.Spicetify?.Player?.addEventListener("songchange", refresh);
  window.Spicetify?.Player?.addEventListener("onplaypause", refresh);

  // Player data is often not ready when the theme loads and no songchange follows, so retry briefly.
  let tries = 0;
  const timer = setInterval(() => {
    refresh();
    if (current || ++tries > 40) clearInterval(timer);
  }, 500);
  refresh();
}
