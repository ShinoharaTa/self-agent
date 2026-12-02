// 新しい入口の話題のタブの面の形（docs/plan/web-ui-home.md §4.6 の N2a）: 話題の一覧（GET /api/topics）から「描く物の表」を作る純粋な関数だけ。画面の物・時計に触らない（今の時刻は呼ぶ側が now で渡す）。
// 並びは 右腕の行 → 入口の会話（#tasks・足した人格の入口。§2.4 の 12）→ 待機（上から WAIT_MAX 件。未読が先。絞っている間は出さない）→ 場所ごとの群（サーバーの群の順。群の足元に済み。
// 開いている話題の無いプロジェクトは「ほかのプロジェクト」に畳み、畳んだ最初の群の位置に置く。今の画面の listModel と同じ）。
// 決まりは今の画面と同じ: 絞り込みは c-list.js の filterWords・topicHits（題・場所・人格の名前に語を全部含む。右腕の行は題「右腕」で見る）、印は rowMark（あなたの番 > 作業中 > 未読）、
// 状態の語は c-list.js の TURN_LABEL・STOPPED_LABEL、済みは群ごとに 1 つだけ開いて ?done= で読む（新しい DONE_MAX 件まで）、「ほかのプロジェクト」の開閉は今の画面と同じ鍵で覚える。
// 右腕の札の作業中は handRowModel と同じく実行中のターンで見る（running）
import { isUnread, rowMark } from "./n-calc.js";
import { takeHref } from "./n-route.js";
import { hm, stamp } from "./n-time.js";

/** 待機に出す数（案 D の見本と同じ） */
export const WAIT_MAX = 5;
/** ?done= で読める済みの数（src/app/topics.ts の TOPICS_DONE_MAX。c-list.js の DONE_MAX と同じ） */
export const DONE_MAX = 50;
/** 「ほかのプロジェクト」の開閉を覚える鍵（今の画面の topics.js の OTHERS_KEY と同じ。値 "1" で開） */
export const OTHERS_KEY = "self-agent-web:v3-others";
/** 右腕がまだ無いときの文（c-list.js の HAND_NONE と同じ） */
export const HAND_NONE = "右腕はまだありません。Discord で /setup を実行すると、ここで頼めます。";
/** 絞って当たる物が無いとき・Claude Code の一覧が読めないときの文（c-list.js と同じ） */
export const NO_HIT = "当たる話題がありません";
export const CC_UNREADABLE = "Claude Code の一覧を読めません。作業中の話題が欠けて見えることがあります";

/** あなたの番の種類の語（c-list.js の TURN_LABEL と同じ。表に無い種類は「あなたの番」だけ） */
const TURN_WORD = Object.freeze({ permission: "許可", question: "質問", waiting: "判断待ち", confirm: "確認", max_turns: "上限で停止", failed: "失敗" });
/** 止まった話題の語（c-list.js の STOPPED_LABEL と同じ。表に無い終わり方は「停止」） */
const STOPPED_WORD = Object.freeze({ max_turns: "上限で停止", failed: "失敗", aborted: "中断" });
/** 止まって番になった種類（印を止まった色にする） */
const STOP_KINDS = Object.freeze(["max_turns", "failed"]);
const SEP = " · ";
/** 利用枠待ちの語（docs/plan/rate-limit-retry.md §4.6。#483 の PR-3b） */
const LIMIT_WORD = "利用枠待ち";

const str = (value) => (typeof value === "string" ? value : "");
const filled = (value) => typeof value === "string" && value !== "";
const listOf = (data, key) => (data && typeof data === "object" && Array.isArray(data[key]) ? data[key].filter((x) => x !== null && typeof x === "object") : []);

/** 絞り込みの語（小文字・空白で区切る。c-list.js の filterWords と同じ） */
export function filterWords(q) {
  return String(q || "")
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w !== "");
}

/** 題・場所の名前・人格の名前に、語を全部含むか（c-list.js の topicHits と同じ） */
export function topicHits(topic, place, words) {
  const text = [str(topic.title), str(place), str(topic.persona)].join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
}

/** 利用枠待ちのやり直す予定の時刻（/api/topics の limited.until。無ければ null） */
export function limitedUntil(entry) {
  const l = entry && typeof entry === "object" && entry.limited && typeof entry.limited === "object" ? entry.limited : null;
  return l !== null && filled(l.until) ? l.until : null;
}

/** 「利用枠待ち · 15:00 ごろ」（時刻が読めなければ「利用枠待ち」だけ） */
export function limitText(until, zone) {
  const t = hm(until, zone);
  return t === "" ? LIMIT_WORD : LIMIT_WORD + SEP + t + " ごろ";
}

/** ch: の話題のチャンネル（ほかは null） */
const channelOf = (id) => (typeof id === "string" && id.startsWith("ch:") && id.length > 3 ? id.slice(3) : null);

/**
 * 行の印と状態の語。印は "turn"（番）・"stop"（上限・失敗で止まった番）・"run"・"queued"・"limit"（利用枠待ち。#483）・"unread"・"done"・"idle"。
 * 語は あなたの番 > 作業中 > 順番待ち > 利用枠待ち > 止まった の 1 つ（無ければ null。今の画面の rowModel と同じ順）。zone は利用枠待ちの時刻の字のため
 */
export function stateOf(topic, seen, zone) {
  const mark = rowMark(topic, (channelId, last) => isUnread(channelId, last, seen));
  const kind = topic.turn && typeof topic.turn === "object" ? topic.turn.kind : null;
  if (mark === "turn") return { mark: STOP_KINDS.includes(kind) ? "stop" : "turn", word: "あなたの番" + (Object.hasOwn(TURN_WORD, kind) ? SEP + TURN_WORD[kind] : "") };
  if (mark === "running") return { mark: "run", word: "動いている" };
  // 済みも、最後の返事を読んでいなければ未読の印（今の画面の rowMark と同じ）
  if (topic.state === "done") return { mark: mark === "unread" ? "unread" : "done", word: null };
  if (topic.queued === true) return { mark: "queued", word: "順番待ち" };
  // 利用枠待ち（サーバーが止まったにも番にもしない。未読でも印は利用枠待ち）
  const until = limitedUntil(topic);
  if (until !== null) return { mark: "limit", word: limitText(until, zone) };
  if (topic.stopped === true) return { mark: mark === "unread" ? "unread" : "idle", word: Object.hasOwn(STOPPED_WORD, topic.ended) ? STOPPED_WORD[topic.ended] : "停止" };
  return { mark: mark === "unread" ? "unread" : "idle", word: null };
}

/**
 * 話題の 1 行。place は場所の名前を添える時の名前（群の中の行は null）。
 * 返す: { key, id（ch: の行はチャンネル、ほかは null）, href（cc: の行の取り込みの道。n-route.js の takeHref。ほかは null）, title, mark, sub, unread, done, pin, hand, current }
 */
function topicRow(t, place, ctx) {
  const s = stateOf(t, ctx.seen, ctx.zone);
  const channelId = channelOf(t.id);
  // 状態の語が無い時だけ、最後に動いた時刻（今の画面と同じ。履歴の無い行は出さない）
  const time = s.word === null && filled(t.activityAt) ? stamp(t.activityAt, ctx.now, ctx.zone) : "";
  const tag = t.origin === "cc" ? "端末" : filled(t.persona) ? t.persona : "";
  return {
    key: str(t.id),
    id: channelId,
    href: channelId === null && typeof t.id === "string" && t.id.startsWith("cc:") ? takeHref(t.id.slice(3)) : null,
    title: str(t.title),
    mark: s.mark,
    sub: [place === null ? "" : place, s.word === null ? time : s.word, tag].filter((x) => x !== "").join(SEP),
    unread: s.mark === "unread",
    done: t.state === "done",
    pin: channelId !== null && ctx.pins.includes(channelId),
    hand: t.byRightHand === true,
    current: channelId !== null && channelId === ctx.current,
  };
}

/** 右腕の行（右腕が無ければ { none: true, note }）。番 > 作業中（実行中のターンが在る）> 利用枠待ち > 未読 > いつでも話せる */
export function handRow(data, ctx) {
  const h = listOf(data, "rightHands")[0];
  if (!h || !filled(h.id)) return { none: true, note: HAND_NONE };
  const channelId = channelOf(h.id);
  const kind = h.turn && typeof h.turn === "object" ? h.turn.kind : null;
  const running = !h.turn && channelId !== null && ctx.running.includes(channelId);
  const until = !h.turn && !running ? limitedUntil(h) : null;
  const unread = !h.turn && !running && until === null && channelId !== null && isUnread(channelId, h.last, ctx.seen);
  const mark = h.turn ? (STOP_KINDS.includes(kind) ? "stop" : "turn") : running ? "run" : until !== null ? "limit" : unread ? "unread" : "idle";
  const word = h.turn
    ? "あなたの番" + (Object.hasOwn(TURN_WORD, kind) ? SEP + TURN_WORD[kind] : "")
    : running
      ? "動いている"
      : until !== null
        ? limitText(until, ctx.zone)
        : unread
          ? "未読の返事"
          : "いつでも話せる";
  return { none: false, id: channelId, mark, sub: word, unread, current: channelId !== null && channelId === ctx.current };
}

/** 新しい順（時刻の無い物は最後。同じ時刻は元の順） */
function newest(a, b) {
  const x = filled(a.activityAt) ? Date.parse(a.activityAt) : NaN;
  const y = filled(b.activityAt) ? Date.parse(b.activityAt) : NaN;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return Number.isFinite(x) ? -1 : Number.isFinite(y) ? 1 : 0;
  return y - x;
}

/**
 * 話題のタブの描く物の表。topics・seen はデータ層の同じ名前の物（topics が null ならまだ読めていない）、done はデータ層の topicsDone（今の topics を読んだ ?done= の群。無ければ null）、
 * open は済みを開いている群の key（無ければ null）、q は探す字、others は「ほかのプロジェクト」を開いているか、current は会話のタブで最後に開いていた会話、
 * running はデータ層の実行中のターン（右腕の札の作業中。無ければ見ない）、zone・now は時刻の字のため。
 * 返す: { state: "wait"|"ready", q, filtering, note, hand（右腕の行。絞って当たらなければ null）, doors（入口の会話）, waiting（待機）, groups, others（無ければ null）, othersAt, hits }。
 * 群は { key, name, empty（話題も済みも無い群で「話題なし」を出すか）, rows, done（済みが無ければ null。{ key, count, open, loading, rows, more }）}、
 * others は { label, open, forced, groups }（畳んだ群は行を持たない）、othersAt は others を groups の何番目の前に置くか（畳んだ最初の群の位置）。
 * 同じ入力には同じ出力で、入力を書き換えない
 */
export function topicsView({ topics, seen, done, open, q, others, current, running, zone, now }) {
  const data = topics && typeof topics === "object" && Array.isArray(topics.topics) && Array.isArray(topics.groups) ? topics : null;
  const text = str(q);
  if (data === null) return { state: "wait", q: text, filtering: false, note: "", hand: null, doors: [], waiting: [], groups: [], others: null, othersAt: 0, hits: 0 };
  const words = filterWords(text);
  const filtering = words.length > 0;
  const ctx = { seen: seen && typeof seen === "object" ? seen : {}, now, zone, current: filled(current) ? current : null, pins: Array.isArray(data.pins) ? data.pins.filter(filled) : [],
    running: Array.isArray(running) ? running.map((r) => (r && typeof r === "object" ? r.channelId : null)).filter(filled) : [],
  };
  const all = listOf(data, "topics").filter((t) => filled(t.id));
  const groups = listOf(data, "groups").filter((g) => filled(g.key));
  const nameOf = (key) => {
    const g = groups.find((x) => x.key === key);
    return g ? str(g.name) : "";
  };
  const live = all.filter((t) => t.state !== "done");
  let hits = 0;

  // 右腕の行（絞っている間は、題「右腕」に当たる時だけ）
  const hand = !filtering || topicHits({ title: "右腕" }, "", words) ? handRow(data, ctx) : null;
  if (filtering && hand !== null) hits += 1;

  // 入口の会話（群の末尾に固定の物。場所を添える）
  const doorTopics = live.filter((t) => t.pinned === true && topicHits(t, nameOf(t.group), words));
  const doors = doorTopics.map((t) => topicRow(t, nameOf(t.group), ctx));
  hits += doors.length;

  // 待機: 印の無い（番・作業中・順番待ちでない）ch: の話題で、入口でない物。未読が先、次に新しい順。絞っている間は出さず、群に戻す
  const waitTopics = filtering
    ? []
    : live
        .filter((t) => t.pinned !== true && t.mark === null && t.queued !== true && channelOf(t.id) !== null)
        .map((t, i) => ({ t, i, unread: isUnread(channelOf(t.id), t.last, ctx.seen) }))
        .sort((a, b) => (a.unread === b.unread ? newest(a.t, b.t) || a.i - b.i : a.unread ? -1 : 1))
        .slice(0, WAIT_MAX)
        .map((x) => x.t);
  const waiting = waitTopics.map((t) => topicRow(t, nameOf(t.group), ctx));
  const taken = new Set([...doorTopics, ...waitTopics].map((t) => t.id));

  // 場所ごとの群（済みは開いた 1 つの群だけ、その群を ?done= で読んだ一覧が届いてから）
  const outGroups = [];
  const folded = [];
  let foldedHits = 0;
  let othersAt = -1;
  for (const g of groups) {
    const name = str(g.name);
    const members = live.filter((t) => t.group === g.key);
    // 畳む群（開いている話題の無いプロジェクト）は行を持たない（今の画面と同じ）
    const isFolded = g.kind === "project" && members.length === 0;
    const rows = isFolded ? [] : members.filter((t) => !taken.has(t.id) && topicHits(t, name, words)).map((t) => topicRow(t, null, ctx));
    const count = Number.isInteger(g.done) && g.done > 0 ? g.done : 0;
    let doneBlock = null;
    let doneHits = 0;
    if (count > 0) {
      const isOpen = open === g.key;
      const loading = isOpen && done !== g.key;
      const doneRows = isOpen && !loading ? all.filter((t) => t.group === g.key && t.state === "done" && topicHits(t, name, words)).map((t) => topicRow(t, null, ctx)) : [];
      doneHits = doneRows.length;
      doneBlock = { key: g.key, count, open: isOpen, loading, rows: doneRows, more: isOpen && !loading && count > DONE_MAX };
    }
    // 話題も済みも無い群は「話題なし」（今の画面の groupNote と同じ。畳んだ群には出さない）。General とプロジェクトの群は見出しに［+］（今の画面の canAdd と同じ）
    const block = { key: g.key, name, empty: !isFolded && members.length === 0 && count === 0, rows, done: doneBlock, add: g.kind === "general" || g.kind === "project" };
    if (isFolded) {
      if (othersAt < 0) othersAt = outGroups.length;
      folded.push({ block, hits: doneHits });
      foldedHits += doneHits;
      continue;
    }
    // 絞っている間は当たった群だけ（絞っていない間は、行も済みも無い群も出す）
    if (filtering && rows.length + doneHits === 0) continue;
    outGroups.push(block);
    hits += rows.length + doneHits;
  }
  const othersBlock =
    folded.length > 0 && (!filtering || foldedHits > 0)
      ? { label: "ほかのプロジェクト（" + folded.length + "）", open: filtering || others === true, forced: filtering, groups: folded.filter((f) => !filtering || f.hits > 0).map((f) => f.block) }
      : null;
  hits += othersBlock === null ? 0 : foldedHits;
  // 絞って畳みの前の群が消えても、畳みは元の群の並びの位置（残った群の数で止める）
  const at = othersAt < 0 ? outGroups.length : Math.min(othersAt, outGroups.length);

  const cc = data.cc && typeof data.cc === "object" ? data.cc : null;
  const note = cc && cc.enabled === true && cc.unreadable === true ? CC_UNREADABLE : filtering && hits === 0 ? NO_HIT : "";
  return { state: "ready", q: text, filtering, note, hand, doors, waiting, groups: outGroups, others: othersBlock, othersAt: at, hits };
}
