// 新しい入口のタスクの面の形（docs/plan/web-ui-home.md §4.6 の N4a）: タスクとリマインドの「描く物の表」を作る純粋な関数だけ。画面の物・時計に触らない（今は呼ぶ側が now で渡す）。
// 分け方は n-calc.js の tasksTab（期限切れ・今日・そのあと・完了・リマインド。§3.3）。字の決まりは今の画面と同じ: 期限の日は views.js の dayLabel、
// リマインドは c-deck.js の reminderItems・reminderOps（繰り返しだけ［飛ばす］・いつも［止める］・どちらかが応答待ちなら 2 つとも押せない）・views.js の oneLine、
// 止める前の確かめの文は views.js の stopReminderAsk、失敗の文は views.js の failed（404・409 は「古くなっています」）
import { tasksTab } from "./n-calc.js";
import { stamp } from "./n-time.js";

/** 完了の節に出す数（閉じた時刻の新しい順。戻すための近い物だけ） */
export const DONE_SHOWN = 10;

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
  else if (when === "today") due = "今日";
  else if (filled(t.due)) due = "期限 " + dueDay(t.due);
  return {
    key: e.key,
    title,
    due,
    over: when === "over",
    done,
    busy: pending[e.key] === true,
    name: "「" + title + "」を" + (done ? "戻す" : "完了にする"),
  };
}

/** リマインドの行。ask はこのリマインドを止める前の確かめを出しているか */
function reminderRow(e, pending, ask, zone, now) {
  const r = e.src && typeof e.src === "object" ? e.src : {};
  const text = oneLine(str(r.text));
  const repeats = filled(r.rule);
  const when = repeats ? (filled(r.ruleText) ? r.ruleText : r.rule) : "1 回だけ";
  const next = filled(r.nextAt) ? stamp(r.nextAt, now, zone) : "";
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
  };
}

/**
 * タスクのタブの描く物の表。tasks・doneTasks・reminders・today はデータ層の同じ名前の物（null はまだ読めていない）、zone は表示のタイムゾーン、now は今の時刻、
 * pending はデータ層の押している間の印（"task:<id>"・"rem:<id>"）、ask は止める前の確かめを出しているリマインドの鍵（無ければ null）、note は失敗の 1 行か null。
 * 同じ入力には同じ出力で、入力を書き換えない。count は期限切れと今日（§6.2 の 7。下のタブの数）
 */
export function tasksView({ tasks, doneTasks, reminders, today, zone, now, pending, ask, note }) {
  const tab = tasksTab({ tasks, doneTasks, reminders, today });
  const p = pending && typeof pending === "object" ? pending : {};
  const open = Array.isArray(tasks);
  const rows = (list, when) => list.map((e) => taskRow(e, when, p, zone, now));
  const groups = open
    ? [
        { key: "over", label: "期限切れ", rows: rows(tab.overdue, "over") },
        { key: "today", label: "今日", rows: rows(tab.today, "today") },
        { key: "later", label: "そのあと", rows: rows(tab.later, "later") },
      ].filter((g) => g.rows.length > 0)
    : [];
  return {
    state: tab.ready ? "ready" : "wait",
    count: tab.count,
    note: filled(note) ? note : null,
    // 開いているタスクを読めていない間は、節も「残っていません」も出さない
    open,
    groups,
    done: rows(tab.done.slice(0, DONE_SHOWN), "done"),
    reminders: Array.isArray(reminders) ? tab.reminders.map((e) => reminderRow(e, p, ask, zone, now)) : null,
  };
}
