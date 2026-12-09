// 新しい入口の会話の面の形（docs/plan/web-ui-home.md §4.6 の N1a-4）: 開いている会話 1 つ分の「描く物の表」を作る純粋な関数だけ。画面の物・時計に触らない（今は呼ぶ側が now で渡す）。
// 字の決まりは今の画面と同じ: 終わり方の文は chat.js の OUTCOME_LABEL・endText、場所の字は shell.js の placeText、札は shell.js の cardIds・cardParts・handRefs（右腕の会話に限らず付ける）
import { hand, handChannel } from "./n-calc.js";
import { parseBlocks, refIds } from "./n-text.js";
import { dayText, stamp } from "./n-time.js";

/** 終わり方の文（src/app/progress.ts の progressEndText と同じ。chat.js の OUTCOME_LABEL の写し） */
const OUTCOME_LABEL = Object.freeze({ done: "完了", max_turns: "手順の上限で止まりました", aborted: "中断しました", failed: "止まりました" });
/** 知らない終わり方の文（chat.js の endText と同じ） */
const OTHER_LABEL = "終わりました";
/** 止まった印を付ける終わり方 */
const STOP = Object.freeze(["max_turns", "failed"]);
/** 話題の状態の語（chat.js の STATE_LABEL の写し） */
const STATE_LABEL = Object.freeze({ active: "進行中", waiting: "待ち", done: "完了" });
/** 右腕の頭の文 */
const HAND_TEXT = "右腕。ほかの話題の様子を、ここでまとめて伝えます。";
/** 会話の頭の 1 行目の区切り */
const SEP = " · ";

const str = (value) => (typeof value === "string" ? value : "");
const listOf = (data, key) => (data && typeof data === "object" && Array.isArray(data[key]) ? data[key] : []);

/** 場所の字（shell.js の placeText と同じ決まり） */
export function placeText(topic) {
  const t = topic && typeof topic === "object" ? topic : {};
  const dir = t.place && typeof t.place === "object" && t.place.dir ? t.place.dir : null;
  if (t.group === "other") return "ほかの場所" + (t.cwdLabel ? "（" + t.cwdLabel + "）" : "");
  if (t.group === "general") return dir ? "General" : "なし";
  return dir ? String(dir) : "なし";
}

/** 一覧で引けた物（話題か右腕）。{ entry, topic: 話題の一覧の物か } か null */
function lookup(topics, channelId) {
  const key = "ch:" + channelId;
  const t = listOf(topics, "topics").find((x) => x && typeof x === "object" && x.id === key);
  if (t) return { entry: t, topic: true };
  const h = listOf(topics, "rightHands").find((x) => x && typeof x === "object" && x.id === key);
  return h ? { entry: h, topic: false } : null;
}

/** 話題の状態の語（shell.js の cardParts と同じ。どれでもなければ null） */
function stateText(t) {
  if (t.mark === "turn") return "あなたの番";
  if (t.mark === "running") return "作業中";
  return typeof t.state === "string" && Object.hasOwn(STATE_LABEL, t.state) ? STATE_LABEL[t.state] : null;
}

/** 時間の字（ui.js の elapsed と同じ） */
function elapsed(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return Math.floor(sec / 60) + " 分 " + (sec % 60) + " 秒";
}

/**
 * 終わり方の 1 行（{ tone, text, steps }）。outcome が無い・done で手順 0 なら null。
 * 知らない outcome は今の画面と同じ「終わりました」（印なし）で、手順も出す（サーバーが終わり方を足しても、手順ごと黙って消えない）
 */
function endOf(turn) {
  const outcome = turn.outcome;
  if (outcome === undefined || outcome === null) return null;
  const steps = Array.isArray(turn.steps) ? turn.steps.filter((s) => typeof s === "string") : [];
  if (outcome === "done" && steps.length === 0) return null;
  const label = typeof outcome === "string" && Object.hasOwn(OUTCOME_LABEL, outcome) ? OUTCOME_LABEL[outcome] : OTHER_LABEL;
  const text = typeof turn.durationMs === "number" && typeof turn.toolCalls === "number" ? label + "（" + elapsed(turn.durationMs) + "・ツール " + turn.toolCalls + " 回）" : label;
  return { tone: STOP.includes(outcome) ? "stop" : "plain", text, steps };
}

/** 本文の札（出た順・同じ番号は 1 つ・先頭 5 つのうち、一覧で引けた物だけ。meta は 場所・状態 を「・」で） */
function refsOf(text, topics) {
  const refs = [];
  for (const id of refIds(text)) {
    const found = lookup(topics, id);
    if (!found) continue;
    const e = found.entry;
    const meta = [found.topic ? placeText(e) : null, stateText(e)].filter(Boolean).join("・");
    refs.push({ id, title: str(e.title), meta });
  }
  return refs;
}

/** 本文の <#番号> を「題」に（引けなければ元の字。shell.js の namedText と同じ） */
const namedText = (text, names) => text.replace(/<#([1-9]\d*)>/g, (all, id) => (Object.hasOwn(names, id) ? "「" + names[id] + "」" : all));

/** 1 行（知らない kind・本文も終わり方も無い返事は null） */
function rowOf(turn, topics, names, zone, now) {
  if (!turn || typeof turn !== "object") return null;
  const key = turn.id;
  const text = str(turn.text);
  if (turn.kind === "owner") return { key, kind: "me", text };
  if (turn.kind === "agent") {
    const end = endOf(turn);
    if (text === "" && end === null) return null;
    return { key, kind: "ai", blocks: text === "" ? [] : parseBlocks(text), end, refs: refsOf(text, topics) };
  }
  if (turn.kind === "notice") return { key, kind: "note", text: namedText(text, names), time: stamp(turn.at, now, zone), block: text.includes("\n"), refs: refsOf(text, topics) };
  if (turn.kind === "divider") return { key, kind: "cut", text };
  return null;
}

/** 送っている最中の文の仮の行（鍵は "s:" + 送った鍵。送れなかった物・形の変な物は描かない） */
function pendingRows(sends) {
  if (!Array.isArray(sends)) return [];
  return sends
    .filter((s) => s && typeof s === "object" && s.state === "sending" && (typeof s.key === "string" || typeof s.key === "number") && typeof s.text === "string")
    .map((s) => ({ key: "s:" + s.key, kind: "me", text: s.text, pending: true }));
}

/**
 * 開いている会話 1 つ分の描く物の表。id は会話のチャンネル（null = まだ決まらない・開ける会話が無い）、turns はデータ層の turns[id]、
 * topics は話題の一覧、zone は表示のタイムゾーン、now は今の時刻（同じ日かを見るだけ）。同じ入力には同じ出力で、入力を書き換えない。
 * §4.6 の N1a-5: olderBusy は前の行を読み足している最中（真なら older が "busy"）。chan はチャンネルの種類（channel.kind。無ければ null）。
 * 下端の近さ・見た行には依らない（「↓ 新しい返事」の below は配線 n-run.js が描くたびに足す。既読や scroll で行の形を作り直さない。§4.6 の N1b-1）。
 * §4.6 の N1b-2: sends はデータ層の sends[id]（送っている最中の文）。読めた会話だけ、state が sending の物を全部の行の後ろに仮の行（pending）で足す（failed は描かない）
 */
export function talkView({ id, turns, topics, zone, now, olderBusy, sends }) {
  const channel = typeof id === "string" && id !== "" ? id : null;
  const handId = handChannel(topics);
  const isHand = channel !== null && channel === handId;
  const loaded = !!topics && typeof topics === "object" && Array.isArray(topics.topics);
  const t = turns && typeof turns === "object" ? turns : null;
  // 開ける会話が無い（一覧は読めたが右腕も無い）は、消えた話題と同じ面（ボタンなし）
  const state = channel === null ? (loaded ? "missing" : "wait") : !t || !t.loaded ? "wait" : t.missing ? "missing" : "ready";
  const names = {};
  for (const e of [...listOf(topics, "topics"), ...listOf(topics, "rightHands")]) {
    if (e && typeof e === "object" && typeof e.id === "string" && e.id.startsWith("ch:") && typeof e.title === "string" && e.title !== "" && !Object.hasOwn(names, e.id.slice(3))) names[e.id.slice(3)] = e.title;
  }
  const found = channel === null ? null : lookup(topics, channel);
  const ch = t && t.channel && typeof t.channel === "object" ? t.channel : null;
  const title = state === "missing" ? "会話" : (found && str(found.entry.title)) || (ch && (str(ch.title) || str(ch.name))) || "会話";
  const chan = ch && typeof ch.kind === "string" ? ch.kind : null;
  const view = { id: channel, state, title, hand: isHand, canHand: state === "missing" && handId !== null && !isHand, intro: null, older: "none", rows: [], names, empty: false, chan };
  if (state !== "ready") return view;
  const rows = listOf(t, "turns").map((turn) => rowOf(turn, topics, names, zone, now)).filter((row) => row !== null);
  rows.push(...pendingRows(sends));
  view.rows = rows;
  view.empty = rows.length === 0;
  view.older = t.hasMore === true ? (olderBusy === true ? "busy" : "more") : "none";
  if (t.hasMore !== false) return view;
  if (isHand) {
    const h = hand(topics);
    view.intro = { kind: "hand", name: (h && str(h.title)) || "右腕", text: HAND_TEXT };
    return view;
  }
  const first = listOf(t, "turns").find((turn) => turn && typeof turn === "object" && turn.kind !== "divider");
  const topic = found && found.topic ? found.entry : null;
  // 頭の行では、場所の無い話題（場所の字が「なし」）は場所を出さない（札の下の字は今の画面と同じ「なし」のまま）
  const place = topic ? placeText(topic) : "";
  // 人格の名前が無ければ、場所の担当の表示名（#451 の PR-4。無ければ今のまま）
  const who = topic && typeof topic.persona === "string" ? topic.persona : topic && typeof topic.assignee === "string" ? topic.assignee : "";
  const parts = [who, place === "なし" ? "" : place, first ? dayText(first.at, zone) : ""].filter((s) => s !== "");
  view.intro = { kind: "topic", meta: parts.length > 0 ? parts.join(SEP) : null, title };
  return view;
}
