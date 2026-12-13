/**
 * Contrast arithmetic over the real tokens in app/globals.css, shared by the
 * suites that pin a colour decision to a number. Reading the stylesheet rather
 * than copying values means a retune of the palette moves the test with it.
 */
import fs from "node:fs";
import path from "node:path";

export const ROOT = path.resolve(__dirname, "../../..");

export function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

export type Hsl = [h: number, s: number, l: number];
export type Rgb = [number, number, number];

const CSS = read("app/globals.css");
const DARK_AT = CSS.indexOf("\n  .dark {");

export const themes = {
  light: CSS.slice(0, DARK_AT),
  dark: CSS.slice(DARK_AT),
} as const;

export type Theme = keyof typeof themes;
export const THEMES = ["light", "dark"] as const;

/** A token declared as `--name: H S% L%;` on its own line (not in a comment). */
export function token(theme: Theme, name: string): Hsl {
  const m = themes[theme].match(
    new RegExp(
      `^\\s*--${name}:\\s*(\\d+(?:\\.\\d+)?)\\s+(\\d+(?:\\.\\d+)?)%\\s+(\\d+(?:\\.\\d+)?)%;`,
      "m",
    ),
  );
  if (!m) throw new Error(`token --${name} not found in ${theme}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function toRgb([h, s, l]: Hsl): Rgb {
  const sat = s / 100;
  const light = l / 100;
  const k = (n: number) => (n + h / 30) % 12;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) =>
    light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0), f(8), f(4)];
}

export function rgbToken(theme: Theme, name: string): Rgb {
  return toRgb(token(theme, name));
}

export function luminance(c: Rgb): number {
  const lin = (v: number) =>
    v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `fg` at `alpha` opacity over `bg`, the way a `/70` colour is painted. */
export function over(fg: Rgb, bg: Rgb, alpha: number): Rgb {
  return fg.map((v, i) => v * alpha + bg[i] * (1 - alpha)) as Rgb;
}
