// 新しい入口の設定の「場所」の形（docs/plan/models.md の PR-4。#451）。純粋で、画面の物・時計・保存に触らない。引数が変でも投げない。
// 場所（General と プロジェクト。話題を始めるの候補と同じ）ごとに、担当の表示名と既定のモデル（GET・PUT /api/places/<place>/settings）。
// 既定のモデルは次に始めた話題から使う（進行中の会話は変えない）
import { START_GENERAL, startPlaces } from "./n-start.js";

/** 既定のモデルの札のうち「全体の既定」（送る時は model: null） */
export const PLACE_MODEL_NONE = "";
/** 表示名の長さ（コードポイント。store/place-settings.ts の PLACE_LABEL_MAX_LENGTH と同じ値。テストで同じことを確かめる） */
export const PLACE_LABEL_MAX = 20;
/** 保存した後の 1 行 */
export const PLACE_SAVED = "保存しました。次に始める話題から使います";
export const PLACE_LOAD_FAILED = "この場所の設定を読めませんでした";
/** 保存できなかった時の字（応答の error ごと） */
const ERRORS = Object.freeze({
  invalid_model: "そのモデルは使えません",
  label_too_long: "表示名は " + PLACE_LABEL_MAX + " 字までです",
  not_found: "その場所は使えません",
  stopping: "再起動中です。終わったら保存してください",
});
const OFFLINE = "サーバーにつながりません";
const OTHER = "保存できませんでした。もう一度試してください";

const str = (value) => (typeof value === "string" ? value : "");

/** GET・PUT の応答 → { label, model }（label は字か ""、model は key か PLACE_MODEL_NONE） */
export function placeSetOf(data) {
  const d = data && typeof data === "object" ? data : {};
  return { label: str(d.label), model: typeof d.model === "string" && d.model !== "" ? d.model : PLACE_MODEL_NONE };
}

/** 保存できなかった時の 1 行（401 はつなぎ直しの面が出るので null） */
export function placeSetFailure(err) {
  const e = err && typeof err === "object" ? err : {};
  if (e.status === 401) return null;
  if (typeof e.code === "string" && Object.hasOwn(ERRORS, e.code)) return ERRORS[e.code];
  if (e.status === 0) return OFFLINE;
  return OTHER;
}

/** 送る本文（form = { label, model }）。表示名は前後の空白を除き、空なら null。model は PLACE_MODEL_NONE なら null */
export function placeSetBody(form) {
  const f = form && typeof form === "object" ? form : {};
  const label = str(f.label).trim();
  const model = str(f.model);
  return { label: label === "" ? null : label, model: model === PLACE_MODEL_NONE ? null : model };
}

/**
 * 画面の形。topics は一覧、models は n-start.js の modelsOf の結果（null ならモデルの段を出さない）、
 * form = { place, state: "wait" | "ready" | "fail", initial, ver, model, msg: { kind: "ok" | "err", text } | null }、busy は保存している最中か。
 * 場所が候補に無ければ General。モデルの札は「全体の既定」（添え字は全体の既定の字）と一覧の順。今の値が一覧に無ければ「全体の既定」
 */
export function placeSetView({ topics, models, form, busy }) {
  const f = form && typeof form === "object" ? form : {};
  const places = startPlaces(topics);
  const place = places.some((p) => p.id === f.place) ? f.place : START_GENERAL;
  const state = f.state === "ready" || f.state === "fail" ? f.state : "wait";
  const options = models
    ? [{ id: PLACE_MODEL_NONE, label: "全体の既定", note: models.defaultLabel }, ...models.models.map((m) => ({ id: m.key, label: m.label, note: "" }))]
    : null;
  const model = options && options.some((o) => o.id === f.model) ? f.model : PLACE_MODEL_NONE;
  const msg = f.msg && typeof f.msg === "object" && typeof f.msg.text === "string" && f.msg.text !== "" ? { kind: f.msg.kind === "ok" ? "ok" : "err", text: f.msg.text } : null;
  return {
    places,
    place,
    state,
    models: options,
    model,
    initial: str(f.initial),
    ver: typeof f.ver === "number" ? f.ver : 0,
    msg,
    busy: busy === true,
  };
}
