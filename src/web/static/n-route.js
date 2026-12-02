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
/** 話題を始めるに渡すプロジェクトの名前（群の key の p: の後ろ。app/topics.ts の TOPIC_GROUP_PATTERN と同じ） */
const PROJECT = /^[A-Za-z0-9_-]{1,64}$/;
/** 取り込みの端末のセッションの id（cc/agents.ts の isUuid と同じ形。ほかの字は今の殻へ） */
const SESSION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 今の殻（古い画面）の入口。新しい入口から古い画面へ送る道は、どれもここから組む（入れ替え S の後は /static/v3.html） */
export const OLD_SHELL = "/static/v3.html";

/** 認証を通る入口（401 の［開き直す］の送り先。`/static/*` は認証なしで配られるので、今の殻ではなく `/` へ。入れ替え S の後はこの入口自身） */
export const ENTRY = "/";

/** 古い画面のその hash へ送る道（hash は "#/..." か空。空なら入口だけ） */
export const oldHref = (hash) => OLD_SHELL + (typeof hash === "string" ? hash : "");

/** 押して入る画面の題 */
export const PUSH_TITLE = Object.freeze({ new: "話題を始める", look: "設定", place: "場所を替える", take: "取り込み", topic: "この話題" });
/** 会話ごとの押して入る画面（#/ch/<id>/<名前>） */
const TALK_PUSHES = ["place", "topic"];

const LEGACY = Object.freeze({ kind: "legacy" });
const tab = (name, id) => ({ kind: "tab", tab: name, id });
const push = (name, id) => ({ kind: "push", name, id });

/**
 * 話題を始めるの場所（群の key。"general" か "p:<名前>"）。id は場所の key で、hash は今の殻の hashOf と同じく最初の : を / にした形（#/new/general・#/new/p/<名前>）。
 * 形の違う値は null
 */
function newPlace(id) {
  if (id === "general") return "general";
  return typeof id === "string" && id.startsWith("p:") && PROJECT.test(id.slice(2)) ? id : null;
}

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
  // 話題を始める（場所つき。群の見出しの［+］）
  if (parts[1] === "new") {
    if (parts.length === 3 && parts[2] === "general") return push("new", "general");
    if (parts.length === 4 && parts[2] === "p" && PROJECT.test(parts[3])) return push("new", "p:" + parts[3]);
    return LEGACY;
  }
  // 取り込み（§4.6 の N2d。今の殻の cc: の行と同じ #/cc/<セッションの id>）
  if (parts[1] === "cc") return parts.length === 3 && SESSION.test(parts[2]) ? push("take", parts[2]) : LEGACY;
  if (parts[1] !== "ch" || !ID.test(parts[2])) return LEGACY;
  if (parts.length === 3) return tab("talk", parts[2]);
  if (parts.length === 4 && TALK_PUSHES.includes(parts[3])) return push(parts[3], parts[2]);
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
    if (route.name === "new" && newPlace(route.id) !== null) return "#/new/" + route.id.replace(":", "/");
    if (TALK_PUSHES.includes(route.name) && typeof route.id === "string" && ID.test(route.id)) return "#/ch/" + route.id + "/" + route.name;
    if (route.name === "take" && typeof route.id === "string" && SESSION.test(route.id)) return "#/cc/" + route.id;
  }
  return "";
}

/** 端末のセッション（一覧の cc: の行の id の後ろ）の行き先: 形の合う id はこの入口の取り込み、ほかは今の殻の同じ道 */
export const takeHref = (sessionId) => hashOf(push("take", sessionId)) || oldHref("#/cc/" + encodeURIComponent(String(sessionId)));

/**
 * 画面の下に在るタブの経路。タブならそれ自身。押して入る画面なら、入る前のタブ（under。正しいタブの経路の時だけ）。
 * under が無い（直に開いた）時は、会話ごとの画面（場所を替える・この話題）ならその会話、取り込みは話題のタブ（入口の行が在るタブ）、ほかは会話（id 無し）
 */
export function baseOf(route, under) {
  if (isTab(route)) return route;
  if (isTab(under)) return under;
  if (route && route.kind === "push" && TALK_PUSHES.includes(route.name) && typeof route.id === "string" && ID.test(route.id)) return tab("talk", route.id);
  if (route && route.kind === "push" && route.name === "take") return tab("topics", null);
  return tab("talk", null);
}
