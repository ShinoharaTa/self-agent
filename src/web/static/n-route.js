// 新しい入口の経路（docs/plan/web-ui-home.md §2.2 の表。§4.5 の N0b）。hash の字と経路の値の行き来だけ。純粋で、画面の物に触らない。
// 経路は 3 つの形: { kind: "tab", tab, id }（下のタブ。会話だけ id を持てる）・{ kind: "push", name, id }（押して入る画面）・{ kind: "legacy" }（古い画面へ送る）。
// 表に無い字は全部 legacy（末尾の /・大文字・問い合わせの字も許さない。入れ替えの後、新しい入口が取りこぼした経路を古い画面が拾う）
import { MAIN } from "./n-calc.js";

/** 道に入れる数字の id（サーバーの道の形の一番長い物） */
const ID = /^\d{1,25}$/;
/** id を持たないタブ（会話のほか） */
const PLAIN_TABS = MAIN.filter((tab) => tab !== "talk");
/** id を持たない押して入る画面 */
const PLAIN_PUSHES = ["new", "look"];

/** 今の殻（古い画面）の入口。新しい入口から古い画面へ送る道は、どれもここから組む（入れ替え S で "/static/v3.html" に替える） */
export const OLD_SHELL = "/";

/** 古い画面のその hash へ送る道（hash は "#/..." か空。空なら入口だけ） */
export const oldHref = (hash) => OLD_SHELL + (typeof hash === "string" ? hash : "");

/** 押して入る画面の題 */
export const PUSH_TITLE = Object.freeze({ new: "話題を始める", look: "設定", place: "場所を替える" });

const LEGACY = Object.freeze({ kind: "legacy" });
const tab = (name, id) => ({ kind: "tab", tab: name, id });
const push = (name, id) => ({ kind: "push", name, id });

/** location.hash の字を経路にする（# 付きでも無しでも同じ答え。字でなければ legacy） */
export function parseRoute(hash) {
  if (typeof hash !== "string") return LEGACY;
  const h = hash.startsWith("#") ? hash.slice(1) : hash;
  if (h === "" || h === "/") return tab("talk", null);
  const parts = h.split("/");
  if (parts[0] !== "") return LEGACY;
  if (parts.length === 2) {
    if (PLAIN_TABS.includes(parts[1])) return tab(parts[1], null);
    if (PLAIN_PUSHES.includes(parts[1])) return push(parts[1], null);
    return LEGACY;
  }
  if (parts[1] !== "ch" || !ID.test(parts[2])) return LEGACY;
  if (parts.length === 3) return tab("talk", parts[2]);
  if (parts.length === 4 && parts[3] === "place") return push("place", parts[2]);
  return LEGACY;
}

/** 正しいタブの経路か（会話は id 無しか数字の id、ほかのタブは id 無し） */
function isTab(route) {
  if (!route || route.kind !== "tab") return false;
  if (route.tab === "talk") return route.id === null || (typeof route.id === "string" && ID.test(route.id));
  return PLAIN_TABS.includes(route.tab) && route.id === null;
}

/** 経路を hash の字にする（parseRoute の逆。会話で id 無しは空の字。legacy と形の違う値も空の字） */
export function hashOf(route) {
  if (isTab(route)) {
    if (route.tab !== "talk") return "#/" + route.tab;
    return route.id === null ? "" : "#/ch/" + route.id;
  }
  if (route && route.kind === "push") {
    if (PLAIN_PUSHES.includes(route.name) && route.id === null) return "#/" + route.name;
    if (route.name === "place" && typeof route.id === "string" && ID.test(route.id)) return "#/ch/" + route.id + "/place";
  }
  return "";
}

/**
 * 画面の下に在るタブの経路。タブならそれ自身。押して入る画面なら、入る前のタブ（under。正しいタブの経路の時だけ）。
 * under が無い（直に開いた）時は、場所を替える画面ならその会話、ほかは会話（id 無し）
 */
export function baseOf(route, under) {
  if (isTab(route)) return route;
  if (isTab(under)) return under;
  if (route && route.kind === "push" && route.name === "place" && typeof route.id === "string" && ID.test(route.id)) return tab("talk", route.id);
  return tab("talk", null);
}
