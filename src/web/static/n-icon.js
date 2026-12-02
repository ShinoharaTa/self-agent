// 新しい入口の線のアイコン（docs/plan/web-ui-home.md §4.5 の N0b）。n-icons.svg の symbol を <use> で引く。色と太さは n-base.css の .n-ic
import { html } from "./c-lib.js";

/** n-icons.svg に在る id（n-icons.svg の symbol と同じ集まり。test/web-n-shell.test.ts が揃える） */
export const ICON_NAMES = Object.freeze(["conv", "list", "next", "task", "bell", "back", "check", "send", "down", "search", "pin", "plus", "more", "out"]);

/** 大きさごとのクラス（無し = --i-m。字をつないで作らない） */
const SIZES = {
  m: { class: "n-ic" },
  tab: { class: "n-ic n-ic-tab" },
  back: { class: "n-ic n-ic-back" },
  s: { class: "n-ic n-ic-s" },
  xs: { class: "n-ic n-ic-xs" },
};

/** size: 無し・"tab"・"back"・"s"・"xs"（知らない字は無しと同じ）。name が表に無ければ描かない */
export function Icon({ name, size }) {
  if (!ICON_NAMES.includes(name)) return null;
  const cls = typeof size === "string" && Object.hasOwn(SIZES, size) ? SIZES[size].class : SIZES.m.class;
  return html`<svg class=${cls} aria-hidden="true" focusable="false"><use href=${"/static/n-icons.svg#" + name} /></svg>`;
}
