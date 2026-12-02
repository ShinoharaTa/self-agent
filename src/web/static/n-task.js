// 新しい入口のタスクの面の形（docs/plan/web-ui-home.md §4.6 の N4a）: タスクとリマインドの「描く物の表」を作る純粋な関数だけ。画面の物・時計に触らない（今は呼ぶ側が now で渡す）。
// 分け方は n-calc.js の tasksTab（期限切れ・今日・そのあと・完了・リマインド。§3.3）。字の決まりは今の画面と同じ: 期限の日は views.js の dayLabel、
// リマインドは c-deck.js の reminderItems・reminderOps（繰り返しだけ［飛ばす］・いつも［止める］・どちらかが応答待ちなら 2 つとも押せない）・views.js の oneLine、
// 止める前の確かめの文は views.js の stopReminderAsk、失敗の文は views.js の failed（404・409 は「古くなっています」）、
// 操作の結果の文は views.js の completeTask・skipReminder・stopReminder のトーストと同じ。結果と失敗は押した行の中（その行の下）に 1 行で出す。
// 押した行が一覧から消えた時（完了した・止めた・読み直したら無かった）は、押した節の元の位置に、その 1 行だけの行（ghost）を置く
import { tasksTab } from "./n-calc.js";
import { stamp, zoned } from "./n-time.js";

/** 完了の節に始めに出す数と、［もっと見る］で足す数（閉じた時刻の新しい順。読むのはサーバーの上限 200 件まで） */
export const DONE_SHOWN = 10;
export const DONE_MORE = 50;
/** 結果の 1 行が消えるまで（ms。今の画面のトーストの TOAST_MS と同じ。失敗の 1 行は消さない = 今の画面の失敗のトーストと同じ） */
export const RESULT_MS = 4000;

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SEP = " · ";

const str = (value) => (typeof value === "string" ? value : "");
const filled = (value) => typeof value === "string" && value !== "";

/** 期限の日（YYYY-MM-DD → "12/10(水)"。暦の日付なのでタイムゾーンで動かさない。読めなければ元の字） */
export function dueDay(date) {
  const m = DATE_RE.exec(str(date));
  if (!m) return str(date);
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number(m[2]) + "/" + Number(m[3]) + "(" + WEEKDAYS[day.getUTCDay()] + ")";
}

/** 改行を空白に（views.js の oneLine と同じ） */
const oneLine = (text) => String(text).replace(/\s*[\r\n]+\s*/g, " ");

/** 今の画面の dateTime と同じ "12/1(月) 9:00"（読めなければ "-"） */
function dateTime(at, zone) {
  const z = zoned(at, zone);
  return z ? z.month + "/" + z.day + "(" + WEEKDAYS[z.weekday] + ") " + z.hour + ":" + String(z.minute).padStart(2, "0") : "-";
}

/** 結果の文（今の画面のトーストと同じ） */
export const doneText = (title) => "「" + str(title) + "」を完了にしました";
export const skipText = (next, zone) => "次の回を飛ばしました。次は " + (filled(next) ? dateTime(next, zone) : "-") + " です";
export const stopText = (text) => "「" + oneLine(str(text)) + "」を止めました";

/**
 * 鍵の行が今どの節の何番目に在るか（{ where: "over"・"today"・"later"・"done"・"rem", index, title }。無ければ null）。view は tasksView の結果。
 * 結果と失敗の 1 行を、押した節の元の位置に置くために、押した時に配線が呼ぶ
 */
export function placeOf(view, key) {
  if (!view || typeof view !== "object") return null;
  const sections = [...(Array.isArray(view.groups) ? view.groups.map((g) => [g.key, g.rows]) : []), ["done", view.done], ["rem", view.reminders]];
  for (const [where, rows] of sections) {
    const list = Array.isArray(rows) ? rows : [];
    const index = list.findIndex((r) => r.key === key && r.ghost !== true);
    if (index >= 0) return { where, index, title: list[index].title !== undefined ? list[index].title : list[index].text };
  }
  return null;
}

/** 書く操作が通らなかった時の 1 行（401 はつなぎ直しの面が出るので null） */
export function taskNote(err) {
  const status = err && typeof err === "object" ? err.status : undefined;
  if (status === 401) return null;
  if (status === 404 || status === 409) return "この操作は古くなっています。";
  return "操作に失敗しました。もう一度試してください。";
}

/** タスクの行。when は "over"・"today"・"later"・"done" */
function taskRow(e, when, pending, zone, now) {
  const t = e.src && typeof e.src === "object" ? e.src : {};
  const title = str(t.title);
  const done = when === "done";
  let due = "";
  if (done) due = filled(t.completedAt) ? "完了 " + stamp(t.completedAt, now, zone) : "";
  else if (when === "over") due = "期限切れ" + SEP + "期限 " + dueDay(t.due);
  // 今日の節の行は、節の頭が「今日」なので期限の字を出さない
  else if (when === "today") due = "";
  else if (filled(t.due)) due = "期限 " + dueDay(t.due);
  return {
    key: e.key,
    title,
    due,
    over: when === "over",
    done,
    busy: pending[e.key] === true,
    name: "「" + title + "」を" + (done ? "戻す" : "完了にする"),
    msg: null,
  };
}

/** リマインドの行。ask はこのリマインドを止める前の確かめを出しているか */
function reminderRow(e, pending, ask, zone) {
  const r = e.src && typeof e.src === "object" ? e.src : {};
  const text = oneLine(str(r.text));
  const repeats = filled(r.rule);
  const when = repeats ? (filled(r.ruleText) ? r.ruleText : r.rule) : "1 回だけ";
  // 次の時刻は今の画面の一覧と同じ dateTime（飛ばした後の文と同じ形）
  const next = filled(r.nextAt) ? dateTime(r.nextAt, zone) : "";
  return {
    key: e.key,
    text,
    when: r.kind === "prompt" ? "依頼" + SEP + when : when,
    next: [next === "" ? "" : "次は " + next, str(r.channelName)].filter((s) => s !== "").join(SEP),
    skip: repeats,
    busy: pending[e.key] === true,
    ask: ask === e.key,
    skipName: "「" + text + "」の次を飛ばす",
    stopName: "「" + text + "」を止める",
    msg: null,
  };
}

/**
 * タスクのタブの描く物の表。tasks・doneTasks・reminders・today はデータ層の同じ名前の物（null はまだ読めていない）、zone は表示のタイムゾーン、now は今の時刻、
 * pending はデータ層の押している間の印（"task:<id>"・"rem:<id>"）、ask は止める前の確かめを出しているリマインドの鍵（無ければ null）、
 * msg は押した行の 1 行（{ key, where, index, title, kind: "ok"・"err", text, undo: 完了の結果で［戻す］を付けるか } か null）、shown は完了の節に出す数（無ければ DONE_SHOWN）。
 * 行の msg は { kind, text, undo } か null。押した行が where の節に無ければ、元の index（節の長さで止める）に ghost の行 { key, ghost: true, title, msg } を置く。
 * 同じ入力には同じ出力で、入力を書き換えない。count は期限切れと今日（§6.2 の 7。下のタブの数）。done の more は［もっと見る］を出すか
 */
export function tasksView({ tasks, doneTasks, reminders, today, zone, now, pending, ask, msg, shown }) {
  const tab = tasksTab({ tasks, doneTasks, reminders, today });
  const p = pending && typeof pending === "object" ? pending : {};
  const open = Array.isArray(tasks);
  const rows = (list, when) => list.map((e) => taskRow(e, when, p, zone, now));
  const m = msg && typeof msg === "object" && filled(msg.key) && filled(msg.text) ? msg : null;
  /** その節の行に、押した行の 1 行を付ける（行が無ければ ghost を元の位置に） */
  const withMsg = (where, list) => {
    if (m === null || m.where !== where) return list;
    const line = { kind: m.kind === "err" ? "err" : "ok", text: m.text, undo: m.undo === true };
    const at = list.findIndex((r) => r.key === m.key);
    if (at >= 0) return list.map((r, i) => (i === at ? { ...r, msg: line } : r));
    const index = Number.isInteger(m.index) && m.index >= 0 ? Math.min(m.index, list.length) : list.length;
    return [...list.slice(0, index), { key: m.key, ghost: true, title: str(m.title), msg: line }, ...list.slice(index)];
  };
  const limit = Number.isInteger(shown) && shown >= DONE_SHOWN ? shown : DONE_SHOWN;
  const groups = open
    ? [
        { key: "over", label: "期限切れ", rows: withMsg("over", rows(tab.overdue, "over")) },
        { key: "today", label: "今日", rows: withMsg("today", rows(tab.today, "today")) },
        { key: "later", label: "そのあと", rows: withMsg("later", rows(tab.later, "later")) },
      ].filter((g) => g.rows.length > 0)
    : [];
  return {
    state: tab.ready ? "ready" : "wait",
    count: tab.count,
    // 開いているタスクを読めていない間は、節も「残っていません」も出さない
    open,
    groups,
    done: withMsg("done", rows(tab.done.slice(0, limit), "done")),
    more: tab.done.length > limit,
    reminders: Array.isArray(reminders) ? withMsg("rem", tab.reminders.map((e) => reminderRow(e, p, ask, zone))) : null,
  };
}
