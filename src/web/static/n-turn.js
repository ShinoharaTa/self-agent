// 新しい入口のあなたの番のタブの面の形（docs/plan/web-ui-home.md §4.6 の N3a・§3.3）: 番のカードと「返事が来ている」の行の「描く物の表」を作る純粋な関数だけ。画面の物・時計に触らない（今の時刻は呼ぶ側が now で渡す）。
// 分け方は n-calc.js の turnTab（番は turnIds の順で、右腕の番も含む。右腕の行は置かない = §6.1 の問い 4 の a。返事が来ている話題はカードの下 = 問い 5 の a）。
// 字の決まりは今の画面と同じ: 種類の語は c-list.js の TURN_LABEL、場所は群の名前（c-deck.js の groupName）、待ち始めは views.js の ago、返事の時刻は時刻の字（n-time.js の stamp）。
// 開く先は ch: の話題はその会話（id）、cc: の話題は取り込みの道（href。n-route.js の takeHref）
// その場で答える（§4.6 の N3b）: ch: の番の turn に答えるのに要る物（permission・closeDraft・moveProposal。V1）が在れば、会話の中のカード（n-ask.js の cardsView）と同じ形を answer に足す。
// 受け付けたカード（ask.answered に key が在る物）の番は出さず、数からも外す。通らなかった時の 1 行は note
// 失敗の番（ch: の話題。右腕は除く）には［もう一度送る］（#622。resend）。受け付けた番（ask.resent に resendKey が在る物）は出さず、数からも外す
import { cardsView } from "./n-ask.js";
import { turnTab } from "./n-calc.js";
import { takeHref } from "./n-route.js";
import { stamp } from "./n-time.js";

/** 番の種類の語（c-list.js の TURN_LABEL の写し）。表に無い種類は「あなたの番」 */
const KIND = Object.freeze({ permission: "許可", question: "質問", waiting: "判断待ち", confirm: "確認", max_turns: "上限で停止", failed: "失敗" });
const OTHER_KIND = "あなたの番";
/** 止まった印（--stop の丸）を付ける種類 */
const STOP = Object.freeze(["max_turns", "failed"]);
/** 右腕のカードの題（今の画面の turnItems と同じ） */
const HAND_TITLE = "右腕";

const str = (value) => (typeof value === "string" ? value : "");
const filled = (value) => typeof value === "string" && value !== "";

/** 今からどれだけ前か（views.js の ago と同じ字。now は ms。読めなければ ""） */
export function ago(at, now) {
  const ms = (typeof now === "number" ? now : Number.NaN) - (typeof at === "string" ? Date.parse(at) : Number.NaN);
  if (!Number.isFinite(ms)) return "";
  const min = Math.max(0, Math.floor(ms / 60000));
  if (min < 60) return min + " 分前";
  if (min < 60 * 24) return Math.floor(min / 60) + " 時間前";
  return Math.floor(min / (60 * 24)) + " 日前";
}

/** 群の名前（c-deck.js の groupName と同じ。無ければ ""） */
function groupName(topics, key) {
  const groups = topics && Array.isArray(topics.groups) ? topics.groups : [];
  const g = groups.find((x) => x && x.key === key);
  return g ? str(g.name) : "";
}

/** 開く先（ch: はチャンネルの id、cc: は取り込みの道（形の違う id は今の殻の道。n-route.js の takeHref）。ほかは両方 null） */
function target(id) {
  if (filled(id) && id.startsWith("ch:") && id.length > 3) return { id: id.slice(3), href: null };
  if (filled(id) && id.startsWith("cc:") && id.length > 3) return { id: null, href: takeHref(id.slice(3)) };
  return { id: null, href: null };
}

/**
 * 番の turn から作る、その場で答えるカード（n-ask.js の cardsView の 1 枚。強い色の印は外す）。ch: の番で中身の在る時だけ、ほかは null。
 * ask = { pending, drafts, picks, answered, confirming }（どれも無くて良い）。answered を null にすると、受け付けた物も返す
 */
export function answerOf(id, src, ask, now) {
  const t = target(id);
  const turn = src && typeof src === "object" && src.turn && typeof src.turn === "object" ? src.turn : null;
  if (t.id === null || turn === null) return null;
  const a = ask && typeof ask === "object" ? ask : {};
  const pending = a.pending && typeof a.pending === "object" ? a.pending : {};
  const channel = { kind: "session", state: str(src.state), permission: turn.permission || null, closeDraft: turn.closeDraft || null, moveProposal: turn.moveProposal || null };
  const closing = !!pending["close:" + t.id] && !(a.confirming instanceof Set && a.confirming.has(t.id));
  const picked = a.picks instanceof Map ? a.picks.get(t.id) : undefined;
  const cards = cardsView({ id: t.id, chan: "session", turns: { loaded: true, channel }, closing, pending, drafts: a.drafts, picked, answered: a.answered, now });
  if (cards.length === 0) return null;
  const { strong: _strong, ...card } = cards[0];
  return card;
}

/** ［もう一度送る］の番の鍵（会話の id と待ち始め。同じ話題がまた失敗すれば別の鍵）。ch: の話題の失敗の番でなければ null */
export function resendKey(id, src) {
  const t = target(id);
  const turn = src && typeof src === "object" && src.turn && typeof src.turn === "object" ? src.turn : null;
  if (t.id === null || turn === null || turn.kind !== "failed") return null;
  return "again:" + t.id + ":" + str(turn.since);
}

/** 一覧の読みに在る、その場で答えるカードの key の集まり（受け付けた印を、読みから消えた物から外すのに使う。送っている最中も見ない） */
export function answerKeys(topics) {
  const t = topics && typeof topics === "object" ? topics : {};
  const list = [...(Array.isArray(t.topics) ? t.topics : []), ...(Array.isArray(t.rightHands) ? t.rightHands : [])];
  const keys = new Set();
  for (const src of list) {
    const card = src && typeof src.id === "string" ? answerOf(src.id, src, null, 0) : null;
    if (card !== null) keys.add(card.key);
  }
  return keys;
}

/** 受け付けた答えの番か（その場で答えるカードが、answered を見ずには在り、見ると消える） */
function answeredOf(e, ask, now) {
  if (!ask || !(ask.answered instanceof Set) || ask.answered.size === 0) return false;
  const all = answerOf(e.id, e.src, { ...ask, answered: null }, now);
  return all !== null && ask.answered.has(all.key);
}

/** 受け付けた［もう一度送る］の番か */
function resentOf(e, ask) {
  if (!ask || !(ask.resent instanceof Set) || ask.resent.size === 0 || e.hand === true) return false;
  const key = resendKey(e.id, e.src);
  return key !== null && ask.resent.has(key);
}

/** 番のカード */
function cardOf(e, topics, now, i, ask) {
  const src = e.src && typeof e.src === "object" ? e.src : {};
  const turn = src.turn && typeof src.turn === "object" ? src.turn : {};
  const answer = answerOf(e.id, src, ask, now);
  const notes = ask && ask.notes instanceof Map ? ask.notes : null;
  const again = e.hand === true ? null : resendKey(e.id, src);
  const pending = ask && ask.pending && typeof ask.pending === "object" ? ask.pending : {};
  const noteKey = answer !== null ? answer.key : again;
  const kind = str(turn.kind);
  const title = e.hand === true ? HAND_TITLE : filled(src.title) ? src.title : "（題名なし）";
  return {
    key: e.key,
    kind,
    word: Object.hasOwn(KIND, kind) ? KIND[kind] : OTHER_KIND,
    stop: STOP.includes(kind),
    place: e.hand === true ? "" : groupName(topics, src.group),
    time: filled(turn.since) ? ago(turn.since, now) : "",
    title,
    summary: str(turn.summary),
    ...target(e.id),
    name: "「" + title + "」を開く",
    strong: i === 0,
    answer: answer === null ? null : { ...answer, strong: i === 0 },
    // 送っている最中はデータ層の pending（resend の鍵）
    resend: again === null ? null : { key: again, busy: pending["resend:" + target(e.id).id] === true },
    note: noteKey !== null && notes !== null && typeof notes.get(noteKey) === "string" ? notes.get(noteKey) : "",
  };
}

/** 返事が来ている話題の行 */
function replyOf(e, topics, zone, now) {
  const t = e.src && typeof e.src === "object" ? e.src : {};
  const title = filled(t.title) ? t.title : "（題名なし）";
  return {
    key: e.key,
    title,
    place: groupName(topics, t.group),
    time: filled(e.at) ? stamp(e.at, now, zone) : "",
    ...target(e.id),
  };
}

/**
 * あなたの番のタブの描く物の表。topics・seen はデータ層の同じ名前の物（topics が null ならまだ読めていない）、zone は表示のタイムゾーン、now は今の時刻（ms）。
 * ask はその場で答える物の状態（{ pending（データ層の pending）, drafts（要求の id → 質問の選び）, picks（会話の id → 締めの候補の Set）, answered（受け付けたカードの key の Set）,
 * confirming（締めを送っている会話の id の Set）, resent（受け付けた［もう一度送る］の resendKey の Set）, notes（カードの key・resendKey → 通らなかった時の 1 行）}。無くて良い）。
 * 返す: { state: "wait"・"ready", count（下のタブの数 = 番の数）, cards, replies }。同じ入力には同じ出力で、入力を書き換えない
 */
export function turnView({ topics, seen, zone, now, ask }) {
  const tab = turnTab({ topics: topics && typeof topics === "object" ? topics : null, seen });
  if (!tab.ready) return { state: "wait", count: 0, cards: [], replies: [] };
  const turns = tab.turns.filter((e) => !answeredOf(e, ask, now) && !resentOf(e, ask));
  return {
    state: "ready",
    count: tab.count - (tab.turns.length - turns.length),
    cards: turns.map((e, i) => cardOf(e, topics, now, i, ask)),
    replies: tab.replies.map((e) => replyOf(e, topics, zone, now)),
  };
}
