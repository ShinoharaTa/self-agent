// 新しい入口で会話に送るための純粋な関数と字（docs/plan/web-ui-home.md §4.6 の N1b-1）。画面の物・時計・保存に触らない（保存の字は呼ぶ側が読み書きする）。引数が変でも投げない。
// 数え方・Enter の決まり・下書きの鍵と形は今の画面（chat.js・c-composer.js・shell.js の drafts）と同じ。入力欄の形は composeView が決め、部品（n-compose.js）はそれを描くだけ
import { oldHref } from "./n-route.js";

/** 送れる字数（trim の後。サーバーと同じ） */
export const MESSAGE_MAX = 1900;
/** 字数を出し始める残りの字数 */
export const COUNT_NEAR = 200;
/** 入力欄の maxlength（送れる字数より大きい。超えたら［送る］が押せない） */
export const INPUT_HARD_MAX = 4000;
/** 下書きを覚える鍵（今の画面と同じ。値は { "<会話の id>": "<字>" } の JSON） */
export const DRAFTS_KEY = "self-agent-web:drafts";

const str = (value) => (typeof value === "string" ? value : "");
/** 会話の id（1〜25 桁の数字だけ） */
const isId = (value) => typeof value === "string" && /^[0-9]{1,25}$/.test(value);

/** 字数の字（残りが COUNT_NEAR を切ってから出す。超えたら over）。出さない時は null */
export function draftCount(text) {
  const n = str(text).trim().length;
  if (MESSAGE_MAX - n >= COUNT_NEAR) return null;
  return { text: n.toLocaleString("en-US") + " / " + MESSAGE_MAX.toLocaleString("en-US"), over: n > MESSAGE_MAX };
}

/** 送れるか（送っている最中 → 空 → 超えた → 良い の順に見る）。"sending"・"empty"・"over"・"ok" */
export function sendGate(o) {
  const input = o && typeof o === "object" ? o : {};
  if (input.sending === true) return "sending";
  const n = str(input.text).trim().length;
  if (n === 0) return "empty";
  if (n > MESSAGE_MAX) return "over";
  return "ok";
}

/** Enter で送るか。変換中は送らない。Ctrl・⌘ 付きはいつも、ほかは Shift なしでタッチが主でない時だけ */
export function sendKey(k) {
  if (!k || typeof k !== "object") return false;
  return k.key === "Enter" && !k.composing && !!(k.ctrl || k.meta || (!k.shift && !k.touch));
}

/** 送れなかった文を欄に戻した字（欄に打ち足した字が在れば、その前に改行で並べる） */
export function restoreDraft(failed, current) {
  const back = str(failed);
  const now = str(current);
  return now.trim() === "" ? back : back + "\n" + now;
}

/** 送れなかった時の字（code ごと。知らない code は既定の字） */
const NOTE = Object.freeze({
  bot_disconnected: "送れませんでした。Bot が Discord につながっていません",
  echo_failed: "送れませんでした。Discord に投稿できません",
  stopping: "再起動中です。終わったら送ってください",
  too_long: "1,900 字までです",
  not_found: "この会話には送れません",
});
const NOTE_OFFLINE = "送れませんでした。サーバーにつながりません";
const NOTE_OTHER = "送れませんでした。もう一度試してください";

/** 落ちた約束の値（{ status, code, data }）の字。401 はつなぎ直しの面が出るので null */
export function sendNote(err) {
  const e = err && typeof err === "object" ? err : {};
  if (e.status === 401) return null;
  if (typeof e.code === "string" && Object.hasOwn(NOTE, e.code)) return NOTE[e.code];
  if (e.status === 0) return NOTE_OFFLINE;
  return NOTE_OTHER;
}

/** 保存の字（null 可）を読んだ下書き（会話の id → 字）。壊れた JSON・配列・object でない物は空。鍵は会話の id だけ、値は空でない字だけ */
export function readDrafts(raw) {
  const out = new Map();
  if (typeof raw !== "string") return out;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return out;
  for (const [id, text] of Object.entries(data)) if (isId(id) && typeof text === "string" && text !== "") out.set(id, text);
  return out;
}

/** 今の保存の字の、id の分だけ替えた新しい保存の字（空なら消す）。ほかの会話の分は保つ（ほかの窓の下書きを潰さない） */
export function writeDrafts(raw, id, text) {
  const drafts = readDrafts(raw);
  if (isId(id)) {
    if (typeof text === "string" && text !== "") drafts.set(id, text);
    else drafts.delete(id);
  }
  return JSON.stringify(Object.fromEntries(drafts));
}

/** 欄の placeholder（右腕・話題・ほか） */
const PLACEHOLDER = Object.freeze({ hand: "右腕に頼む", session: "この話題に送る", other: "ここに送る" });
/** ［送る］が押せない時の title（押せる時は付けない） */
const GATE_TITLE = Object.freeze({ empty: "本文を入れると送れます", over: "1,900 字までです", sending: "送っています", ok: null });

/**
 * 入力欄の形。view は会話の面の形（n-talk.js の talkView の結果か null）、draft はその会話の下書き、sending はその会話へ送っている最中か、
 * note は送れなかった時の字（無ければ null）、touch はタッチが主か。読めていない会話は null（送れない）、Claude Code のチャンネルは今の殻への 1 行（kind "old"）、
 * ほかは欄（kind "input"。送れるかはサーバーが決める）
 */
export function composeView(o) {
  const input = o && typeof o === "object" ? o : {};
  const view = input.view && typeof input.view === "object" ? input.view : null;
  if (view === null || view.state !== "ready") return null;
  if (view.chan === "cc") return { kind: "old", text: "このセッションへは、今までの画面から送れます。", link: "今までの画面で開く", href: oldHref("#/ch/" + view.id) };
  const draft = str(input.draft);
  const gate = sendGate({ text: draft, sending: input.sending === true });
  return {
    kind: "input",
    id: view.id,
    label: str(view.title) + " に送る",
    placeholder: view.hand === true ? PLACEHOLDER.hand : view.chan === "session" ? PLACEHOLDER.session : PLACEHOLDER.other,
    hint: input.touch === true ? "enter" : "send",
    gate,
    title: GATE_TITLE[gate],
    count: draftCount(draft),
    note: typeof input.note === "string" && input.note !== "" ? input.note : null,
  };
}
