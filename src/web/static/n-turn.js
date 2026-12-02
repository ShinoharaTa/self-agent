// 新しい入口のあなたの番のタブの面の形（docs/plan/web-ui-home.md §4.6 の N3a・§3.3）: 番のカードと「返事が来ている」の行の「描く物の表」を作る純粋な関数だけ。画面の物・時計に触らない（今の時刻は呼ぶ側が now で渡す）。
// 分け方は n-calc.js の turnTab（番は turnIds の順で、右腕の番も含む。右腕の行は置かない = §6.1 の問い 4 の a。返事が来ている話題はカードの下 = 問い 5 の a）。
// 字の決まりは今の画面と同じ: 種類の語は c-list.js の TURN_LABEL、場所は群の名前（c-deck.js の groupName）、待ち始めは views.js の ago、返事の時刻は時刻の字（n-time.js の stamp）。
// 開く先は ch: の話題はその会話（id）、cc: の話題は今の殻の道（href。n-route.js の oldHref）
import { turnTab } from "./n-calc.js";
import { oldHref } from "./n-route.js";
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

/** 開く先（ch: はチャンネルの id、cc: は今の殻の道。ほかは両方 null） */
function target(id) {
  if (filled(id) && id.startsWith("ch:") && id.length > 3) return { id: id.slice(3), href: null };
  if (filled(id) && id.startsWith("cc:") && id.length > 3) return { id: null, href: oldHref("#/cc/" + encodeURIComponent(id.slice(3))) };
  return { id: null, href: null };
}

/** 番のカード */
function cardOf(e, topics, now, i) {
  const src = e.src && typeof e.src === "object" ? e.src : {};
  const turn = src.turn && typeof src.turn === "object" ? src.turn : {};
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
 * 返す: { state: "wait"・"ready", count（下のタブの数 = 番の数）, cards, replies }。同じ入力には同じ出力で、入力を書き換えない
 */
export function turnView({ topics, seen, zone, now }) {
  const tab = turnTab({ topics: topics && typeof topics === "object" ? topics : null, seen });
  if (!tab.ready) return { state: "wait", count: 0, cards: [], replies: [] };
  return {
    state: "ready",
    count: tab.count,
    cards: tab.turns.map((e, i) => cardOf(e, topics, now, i)),
    replies: tab.replies.map((e) => replyOf(e, topics, zone, now)),
  };
}
