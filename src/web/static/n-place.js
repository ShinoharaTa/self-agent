// 新しい入口の `⋯` の一覧の行と「場所を替える」の形（docs/plan/web-ui-home.md §2.1・§3.1・§4.6 の N2c）: 話題の一覧から「描く物の表」を作る純粋な関数と字だけ。画面の物に触らない。
// 決まりと字は今の画面（shell.js）と同じ: 留める行は pinRow（ch: の話題で完了でない時。上限の時は留めていない話題の行を押せず「ピン留めは N つまで」）と setPin の失敗の字、
// 場所を替える行は openTopMenu（movable が true でなければ押せず、その理由の字）、場所の候補は startPlaces（General と プロジェクト。今の場所は押せない）、
// 確かめの字は confirmPlace、受け付けた字と失敗の字は submitPlace・PLACE_ERRORS。右腕の会話には 留める・場所を替える を出さない（1 段の先頭に右腕がいつも居る。§3.1）
import { targetLine } from "./n-op.js";
import { SET_UP, startPlaces } from "./n-start.js";

/** 一覧の終わりの 2 行（この話題・設定） */
const TAIL = Object.freeze([Object.freeze({ key: "topic", label: "この話題" }), Object.freeze({ key: "look", label: "設定" })]);
/** 場所を変えられなかった時の字（shell.js の PLACE_ERRORS と同じ） */
const PLACE_ERRORS = Object.freeze({
  busy: "担当が作業中です。終わってから変えてください",
  closing: "閉じる途中です。終わってから変えてください",
  moving: "場所を変えています。終わるまで待ってください",
  closed: "完了した話題は場所を変えられません",
  persona: "足した人格の話題は場所を変えられません",
  cc_disabled: "場所を変えるには Claude Code の連携が要ります",
  unify_not_ready: SET_UP,
  invalid_project: "その場所は使えません",
  bad_request: "その場所は使えません",
  same_place: "もうその場所です",
  not_found: "この話題は場所を変えられません",
});

const str = (value) => (typeof value === "string" ? value : "");

/** 一覧の中のその会話の話題の行（無ければ null） */
export function topicOf(topics, id) {
  const list = topics && typeof topics === "object" && Array.isArray(topics.topics) ? topics.topics : [];
  return list.find((t) => t !== null && typeof t === "object" && t.id === "ch:" + id) || null;
}

/** 留められる数（0 = ピン留めの口が無い。topics.js の pinMax と同じ） */
export function pinMax(topics) {
  return topics && Number.isInteger(topics.pinMax) && topics.pinMax >= 1 ? topics.pinMax : 0;
}

/** 留めている話題（チャンネルの番号） */
const pinsOf = (topics) => (topics && Array.isArray(topics.pins) ? topics.pins.filter((p) => typeof p === "string") : []);

/** 上限の字（shell.js の pinLimitText と同じ） */
export const pinLimitText = (max) => "ピン留めは " + max + " つまで";

/** 今の場所の字（shell.js の placeText と同じ） */
export function placeText(t) {
  if (t.group === "other") return "ほかの場所" + (t.cwdLabel ? "（" + t.cwdLabel + "）" : "");
  if (t.group === "general") return t.place && t.place.dir ? "General" : "なし";
  return t.place && t.place.dir ? t.place.dir : "なし";
}

/** 今の場所の key（startPlaces の id と比べる。場所なし・ほかの場所は null。shell.js の placeKey と同じ） */
export function placeKey(t) {
  if (t.group === "other") return null;
  if (t.group === "general") return t.place && t.place.dir ? "general" : null;
  return str(t.group) || null;
}

/**
 * `⋯` の一覧の行。id は会話のチャンネル、hand は右腕の会話か、pending はデータ層の押した印。
 * 返す: [{ key: "pin" | "place" | "topic" | "look", label, off?, why? }]（留める・場所を替えるは在る時だけ。押せない行は off と理由の字）
 */
export function moreItems({ id, hand, topics, pending }) {
  const t = hand === true || typeof id !== "string" ? null : topicOf(topics, id);
  if (t === null) return TAIL;
  const p = pending && typeof pending === "object" ? pending : {};
  const items = [];
  const max = pinMax(topics);
  if (max > 0 && t.state !== "done") {
    const pins = pinsOf(topics);
    const busy = !!p["pin:" + id];
    if (pins.includes(id)) items.push({ key: "pin", label: "ピン留めを外す", off: busy, why: "" });
    else {
      const full = pins.length >= max;
      items.push({ key: "pin", label: "ピン留めする", off: busy || full, why: full ? pinLimitText(max) : "" });
    }
  }
  const movable = t.movable === true;
  items.push({ key: "place", label: "場所を替える", off: !movable, why: movable ? "" : t.movable && typeof t.movable.reason === "string" ? t.movable.reason : "" });
  return [...items, ...TAIL];
}

/** 留める・外すが通らなかった時の字（shell.js の setPin と同じ。上限は応答の max か一覧の数）。401 は null */
export function pinNote(err, max) {
  const e = err && typeof err === "object" ? err : {};
  if (e.status === 401) return null;
  if (e.status === 409 && e.code === "pin_limit") return pinLimitText(e.data && typeof e.data.max === "number" ? e.data.max : max);
  if (e.status === 404) return "この話題はピン留めできません";
  if (e.status === 0) return "サーバーにつながりません";
  return "操作に失敗しました。もう一度試してください";
}

/** 場所を変えられなかった時の字（shell.js の placeFailure と同じ）。401 は null */
export function placeNote(err) {
  const e = err && typeof err === "object" ? err : {};
  if (e.status === 401) return null;
  if (typeof e.code === "string" && Object.hasOwn(PLACE_ERRORS, e.code)) return PLACE_ERRORS[e.code];
  if (e.status === 0) return "サーバーにつながりません";
  return "場所を変えられませんでした。もう一度試してください";
}

/** 受け付けた時の字（shell.js の submitPlace と同じ） */
export const placeAccepted = (name) => "場所を " + str(name) + " に変えています。要点をまとめるので少しかかります";

/**
 * 「場所を替える」の表。id は会話のチャンネル、topics は話題の一覧、pending はデータ層の押した印、ask は確かめを出している場所の key（無ければ null）、msg は 1 行（{ kind, text } か null）。
 * 返す: { state: "wait" | "missing" | "ready", title, places: [{ id, label, now, off }], off, why, ask（{ key, title, target, body, ok } か null）, msg }。
 * 変えられない話題（movable が true でない）は全部押せず、理由の字を why に。送っている最中も全部押せない
 */
export function placeView({ id, topics, pending, ask, msg }) {
  const loaded = !!topics && typeof topics === "object" && Array.isArray(topics.topics);
  const t = typeof id === "string" ? topicOf(topics, id) : null;
  if (t === null) return { state: loaded ? "missing" : "wait", title: "", places: [], off: true, why: "", ask: null, msg: null };
  const p = pending && typeof pending === "object" ? pending : {};
  const movable = t.movable === true;
  const busy = !!p["place:" + id];
  const now = placeKey(t);
  const places = startPlaces(topics).map((x) => ({ id: x.id, label: x.label, now: x.id === now, off: busy || !movable || x.id === now }));
  const target = places.find((x) => x.id === ask && !x.off) || null;
  const body = target === null
    ? ""
    : t.place && t.place.dir
      ? "場所を " + placeText(t) + " から " + target.label + " に変えます。ファイルは動かしません。会話の記録はこのまま残り、担当には要点を引き継ぎます。あとで戻せます"
      : "場所を なし から " + target.label + " に変えます。会話の記録はこのまま残り、担当には要点を引き継ぎます。場所なしには戻せません";
  return {
    state: "ready",
    title: str(t.title),
    places,
    off: busy || !movable,
    why: movable ? "" : t.movable && typeof t.movable.reason === "string" ? t.movable.reason : "",
    ask: target === null ? null : { key: target.id, title: "場所を変えますか", target: targetLine(t.title), body, ok: "変える" },
    msg: msg && typeof msg === "object" && typeof msg.text === "string" ? msg : null,
  };
}
