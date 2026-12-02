// 新しい入口の「話題を始める」の形（docs/plan/web-ui-home.md §4.6 の N2b）。純粋で、画面の物・時計・保存に触らない。引数が変でも投げない。
// 場所の候補・場所ごとの 1 行・失敗の字は今の画面（shell.js の startPlaces・startHint・startFailure）と同じ。題名の欄は無い（題は最初の一言から付く）。
// モデルは GET /api/models の順（docs/plan/web-ui-v3.md §5.3）。選ばない間は場所の既定を選んだ形で見せ、body に model を送らない（docs/plan/models.md の PR-3）
import { MESSAGE_MAX, draftCount } from "./n-send.js";

/** 場所の既定（今の画面と同じ。話題のタブの頭と #/new から開いた時） */
export const START_GENERAL = "general";
/** 送れる字数（会話に送る字数と同じ） */
export const START_MAX = MESSAGE_MAX;

export const SET_UP = "設定が済んでいません。端末で npm run unify-setup -- --print の行を実行して再起動してください";
export const START_EMPTY = "最初の一言を入れてください";
/** 始められなかった時の字（応答の error ごと。今の画面と同じ。too_long・empty は欄に付ける） */
const ERRORS = Object.freeze({
  invalid_project: "そのプロジェクトは使えません",
  invalid_model: "そのモデルは使えません",
  cc_disabled: "プロジェクトで始めるには Claude Code の連携が要ります",
  unify_not_ready: SET_UP,
  not_set_up: "先に Discord で /setup を実行してください",
  bot_disconnected: "Discord につながっていません。少し待ってからもう一度試してください",
  stopping: "再起動中です。終わったら始めてください",
});
const OFFLINE = "サーバーにつながりません";
const OTHER = "始められませんでした。もう一度試してください";
/** 最初の一言が送れなかった時に、その会話の知らせに出す字（今の画面のトーストと同じ中身） */
export const START_TURN_FAILED = "最初の一言は送れなかったので、入力欄に戻しました";
/** 場所の既定に付ける添え字 */
export const PLACE_DEFAULT = "この場所の既定";

const str = (value) => (typeof value === "string" ? value : "");
const GENERAL = Object.freeze({ id: START_GENERAL, label: "General" });

/** 場所の候補（General を先頭に、プロジェクトをサーバーの順のまま）。一覧をまだ読めていなければ General だけ */
export function startPlaces(topics) {
  const groups = topics && Array.isArray(topics.groups) ? topics.groups.filter((g) => g && typeof g === "object" && typeof g.key === "string") : [];
  const general = groups.filter((g) => g.kind === "general").slice(0, 1);
  const projects = groups.filter((g) => g.kind === "project");
  const places = general.concat(projects).map((g) => ({ id: g.key, label: str(g.name) || g.key }));
  return general.length > 0 ? places : [GENERAL, ...places];
}

/** 場所ごとの 1 行。状態（/api/status の cc）がまだ無ければ連携が有効な時と同じ字 */
export function startHint(place, status, places) {
  const cc = status && typeof status === "object" && status.cc && typeof status.cc === "object" ? status.cc : null;
  if (place === START_GENERAL) {
    if (cc && (cc.enabled !== true || cc.unifyReady === false)) return "Discord にチャンネルができます。Claude Code の連携が使えないので、場所なしの話題として始めます。";
    return "Discord にチャンネルができます。";
  }
  if (cc && cc.enabled !== true) return "プロジェクトで始めるには Claude Code の連携が要ります。";
  if (cc && cc.unifyReady === false) return SET_UP;
  const hit = Array.isArray(places) ? places.find((p) => p.id === place) : undefined;
  return "Discord にチャンネルができます。" + (hit ? hit.label : str(place).replace(/^p:/, "")) + " の中で作業します。";
}

/** GET /api/models の応答を確かめた形（だめなら null = モデルの段を出さない） */
export function modelsOf(data) {
  if (!data || typeof data !== "object" || !Array.isArray(data.models)) return null;
  const models = data.models.filter((m) => m && typeof m === "object" && typeof m.key === "string" && m.key !== "" && typeof m.label === "string");
  if (models.length === 0) return null;
  const places = data.places && typeof data.places === "object" && !Array.isArray(data.places) ? data.places : {};
  return { models: models.map((m) => ({ key: m.key, label: m.label })), defaultLabel: str(data.defaultLabel), places };
}

/** その場所の既定のモデルの key（場所の既定 → 全体の既定の字に当たる行。どれも一覧に無ければ null） */
export function placeModel(models, place) {
  if (!models) return null;
  const set = models.places[place];
  if (typeof set === "string" && models.models.some((m) => m.key === set)) return set;
  const hit = models.models.find((m) => m.label === models.defaultLabel);
  return hit ? hit.key : null;
}

/** 落ちた約束の値（{ status, code, data }）の字と、印を付ける欄（"text" か null）。401 はつなぎ直しの面が出るので null */
export function startFailure(err) {
  const e = err && typeof err === "object" ? err : {};
  if (e.status === 401) return null;
  if (e.code === "too_long") return { text: "最初の一言は " + START_MAX.toLocaleString("en-US") + " 字までです", field: "text" };
  if (e.code === "empty") return { text: START_EMPTY, field: "text" };
  if (typeof e.code === "string" && Object.hasOwn(ERRORS, e.code)) return { text: ERRORS[e.code], field: null };
  if (e.status === 0) return { text: OFFLINE, field: null };
  return { text: OTHER, field: null };
}

/**
 * 送る本文（空なら null と START_EMPTY）。form = { place, text, model }（model は選んだ key か null）。
 * 選んだモデルが場所の既定と同じ・一覧に無い時は model を送らない（場所の既定のまま）
 */
export function startBody(form, models) {
  const f = form && typeof form === "object" ? form : {};
  const text = str(f.text).trim();
  if (text === "") return null;
  const place = str(f.place) || START_GENERAL;
  const body = { place, text };
  const picked = typeof f.model === "string" && models && models.models.some((m) => m.key === f.model) ? f.model : null;
  if (picked !== null && picked !== placeModel(models, place)) body.model = picked;
  return body;
}

/**
 * 画面の形。topics・status は状態の物、models は modelsOf の結果（null ならモデルの段を出さない）、form = { place, text, initial, model, error, field }（initial は開いた時の一言）、busy は送っている最中か。
 * 場所が候補に無ければ General。モデルは選んでいなければ場所の既定を選んだ形
 */
export function startView({ topics, status, models, form, busy }) {
  const f = form && typeof form === "object" ? form : {};
  const places = startPlaces(topics);
  const place = places.some((p) => p.id === f.place) ? f.place : START_GENERAL;
  const def = placeModel(models, place);
  const model = models ? (typeof f.model === "string" && models.models.some((m) => m.key === f.model) ? f.model : def) : null;
  return {
    places,
    place,
    hint: startHint(place, status, places),
    models: models ? models.models.map((m) => ({ id: m.key, label: m.label, note: m.key === def ? PLACE_DEFAULT : "" })) : null,
    model,
    initial: str(f.initial),
    count: draftCount(f.text),
    error: typeof f.error === "string" && f.error !== "" ? f.error : null,
    field: f.field === "text" ? "text" : null,
    busy: busy === true,
  };
}
