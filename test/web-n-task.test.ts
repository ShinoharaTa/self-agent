import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, flush, shellOf } from "./helpers/n-env.ts";
import { expand, find, textOf, type El, type Tree } from "./helpers/vnode.ts";

// 新しい入口のタスクのタブ（docs/plan/web-ui-home.md §4.6 の N4a）: 面の形（src/web/static/n-task.js の tasksView）・面（n-tasks.js の Tasks）・配線（n-run.js）。
// 面の形は純粋な関数なので入力の表を渡して返る表を見る。面は要素の木にして見る。配線は本物のデータ層と偽の通信の上で動かし、出た要求と描いた props を見る。ID・題は作り物
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const { tasksView, taskNote, dueDay, placeOf, doneText, skipText, stopText, DONE_SHOWN, DONE_MORE, RESULT_MS } = (await load("n-task.js")) as {
  tasksView(input: Obj): Obj;
  taskNote(err: unknown): string | null;
  dueDay(date: unknown): string;
  placeOf(view: unknown, key: string): Obj | null;
  doneText(title: string): string;
  skipText(next: unknown, zone: string): string;
  stopText(text: string): string;
  DONE_SHOWN: number;
  DONE_MORE: number;
  RESULT_MS: number;
};
const { Tasks } = (await load("n-tasks.js")) as { Tasks(props: Obj): unknown };
const { createApp } = (await load("n-run.js")) as { createApp(env: Obj): Obj };

const ZONE = "Asia/Tokyo";
/** 2026-11-29 12:00（JST） */
const NOW = Date.parse("2026-11-29T03:00:00.000Z");
const TODAY = "2026-11-29";

const TASKS = [
  { id: 1, title: "自転車に空気を入れる", due: null, status: "open", completedAt: null, remind: null },
  { id: 2, title: "図書館の本を返す", due: "2026-11-20", status: "open", completedAt: null, remind: null },
  { id: 3, title: "年賀状の住所録", due: "2026-12-10", status: "open", completedAt: null, remind: null },
  { id: 4, title: "ゴミ袋を買う", due: TODAY, status: "open", completedAt: null, remind: null },
  { id: 5, title: "保険の書類", due: "2026-11-25", status: "open", completedAt: null, remind: null },
];
const DONE = [{ id: 9, title: "歯医者の予約", due: null, status: "done", completedAt: "2026-11-28T01:00:00.000Z", remind: null }];
const REMINDERS = [
  { id: 21, kind: "notify", text: "ゴミの分別表を\n冷蔵庫に貼る", rule: null, ruleText: null, nextAt: "2026-11-30T00:00:00.000Z", channelName: null },
  { id: 20, kind: "notify", text: "朝の薬を飲む", rule: "daily 09:00", ruleText: "毎日 9:00", nextAt: "2026-11-29T05:00:00.000Z", channelName: "#inbox" },
  { id: 22, kind: "prompt", text: "週の予定をまとめる", rule: "weekly mon 09:00", ruleText: "", nextAt: null, channelName: "" },
];

const view = (o: Obj = {}): Obj => tasksView({ tasks: TASKS, doneTasks: DONE, reminders: REMINDERS, today: TODAY, zone: ZONE, now: NOW, pending: {}, ask: null, msg: null, ...o });

test("n-task: 期限切れ・今日・そのあと に分け、数は期限切れと今日", () => {
  const v = view();
  assert.equal(v.state, "ready");
  assert.equal(v.count, 3);
  assert.equal(v.open, true);
  assert.deepEqual(v.groups.map((g: Obj) => [g.key, g.label, g.rows.map((r: Obj) => r.key)]), [
    ["over", "期限切れ", ["task:2", "task:5"]],
    ["today", "今日", ["task:4"]],
    ["later", "そのあと", ["task:3", "task:1"]],
  ]);
  const [over, today, later] = v.groups as Obj[];
  assert.deepEqual(over?.rows[0], { key: "task:2", title: "図書館の本を返す", due: "期限切れ · 期限 11/20(金)", over: true, done: false, busy: false, name: "「図書館の本を返す」を完了にする", msg: null });
  // 今日の節の行は、節の頭と重ねて「今日」と出さない
  assert.equal(today?.rows[0].due, "");
  assert.deepEqual(later?.rows.map((r: Obj) => r.due), ["期限 12/10(木)", ""]);
  // 完了は戻す。時刻は表示のタイムゾーン
  assert.deepEqual(v.done, [{ key: "task:9", title: "歯医者の予約", due: "完了 11/28(土) 10:00", over: false, done: true, busy: false, name: "「歯医者の予約」を戻す", msg: null }]);
  assert.equal(v.more, false);
  // 日付がまだ読めていなければ、期限切れも今日も無い（数は 0）
  const noDay = view({ today: null });
  assert.equal(noDay.count, 0);
  assert.deepEqual(noDay.groups.map((g: Obj) => g.key), ["later"]);
});

test("n-task: リマインドは次の時刻の順で、繰り返しだけ［飛ばす］", () => {
  const v = view();
  assert.deepEqual(v.reminders.map((r: Obj) => [r.key, r.when, r.text, r.next, r.skip]), [
    ["rem:20", "毎日 9:00", "朝の薬を飲む", "次は 11/29(日) 14:00 · #inbox", true],
    ["rem:21", "1 回だけ", "ゴミの分別表を 冷蔵庫に貼る", "次は 11/30(月) 9:00", false],
    // 依頼の印・ruleText が空なら rule のまま・次の時刻が無ければ出さない
    ["rem:22", "依頼 · weekly mon 09:00", "週の予定をまとめる", "", true],
  ]);
  assert.equal(v.reminders[0].skipName, "「朝の薬を飲む」の次を飛ばす");
  assert.equal(v.reminders[0].stopName, "「朝の薬を飲む」を止める");
  // 押している間・確かめ
  const busy = view({ pending: { "rem:20": true, "task:4": true }, ask: "rem:21" });
  assert.deepEqual(busy.reminders.map((r: Obj) => [r.busy, r.ask]), [[true, false], [false, true], [false, false]]);
  assert.equal(busy.groups[1].rows[0].busy, true);
});

test("n-task: 読めていない・空・失敗の 1 行・完了は新しい方から決まった数まで", () => {
  assert.equal(view({ tasks: null, reminders: null }).state, "wait");
  const partial = view({ tasks: null });
  assert.deepEqual([partial.state, partial.open, partial.groups], ["ready", false, []]);
  assert.equal(view({ reminders: null }).reminders, null);
  const empty = view({ tasks: [], doneTasks: [], reminders: [] });
  assert.deepEqual([empty.open, empty.groups, empty.done, empty.reminders, empty.count], [true, [], [], [], 0]);
  const many = Array.from({ length: DONE_SHOWN + 3 }, (_, i) => ({ ...DONE[0], id: 100 + i }));
  assert.deepEqual(view({ doneTasks: many }).done.map((r: Obj) => r.key), many.slice(0, DONE_SHOWN).map((t) => `task:${t.id}`));
  assert.equal(view({ doneTasks: many }).more, true);
  // ［もっと見る］の後（shown）。DONE_SHOWN より少ない・数でない値は DONE_SHOWN
  const more = view({ doneTasks: many, shown: DONE_SHOWN + DONE_MORE });
  assert.deepEqual([more.done.length, more.more], [DONE_SHOWN + 3, false]);
  assert.equal(view({ doneTasks: many, shown: 2 }).done.length, DONE_SHOWN);
  assert.equal(view({ doneTasks: many, shown: "x" }).done.length, DONE_SHOWN);
  // 入力を書き換えない
  const input = JSON.stringify([TASKS, DONE, REMINDERS]);
  view();
  assert.equal(JSON.stringify([TASKS, DONE, REMINDERS]), input);
  // 期限の日・失敗の文
  assert.equal(dueDay("2026-12-01"), "12/1(火)");
  assert.equal(dueDay("x"), "x");
  assert.equal(taskNote({ status: 404 }), "この操作は古くなっています。");
  assert.equal(taskNote({ status: 409 }), "この操作は古くなっています。");
  assert.equal(taskNote({ status: 500 }), "操作に失敗しました。もう一度試してください。");
  assert.equal(taskNote({ status: 0 }), "操作に失敗しました。もう一度試してください。");
  assert.equal(taskNote({ status: 401 }), null);
});

const tree = (v: Obj | null, calls: string[] = []): Tree[] =>
  expand(Tasks({ view: v, on: new Proxy({}, { get: (_t, name: string) => (...args: unknown[]) => calls.push([name, ...args].join(" ")) }) }));
const press = (e: El | undefined): void => {
  assert.ok(e !== undefined, "押す物が無い");
  (e.props.onClick as () => void)();
};

test("n-task: 押した行の 1 行は、その行の中か、消えた行の元の位置（ghost）", () => {
  // 行が在る（飛ばした・通らなかった）: その行の msg
  const skip = view({ msg: { key: "rem:20", where: "rem", index: 0, title: "朝の薬を飲む", kind: "ok", text: "次の回を飛ばしました。次は 11/30(月) 9:00 です" } });
  assert.deepEqual(skip.reminders[0].msg, { kind: "ok", text: "次の回を飛ばしました。次は 11/30(月) 9:00 です", undo: false });
  assert.equal(skip.reminders.length, 3);
  // 完了して開いている節から消えた: 元の節の元の位置に ghost（［戻す］付き）。完了の節の同じ鍵の行には付けない
  const done = view({ tasks: TASKS.filter((t) => t.id !== 2), msg: { key: "task:2", where: "over", index: 0, title: "図書館の本を返す", kind: "ok", text: doneText("図書館の本を返す"), undo: true } });
  assert.deepEqual(done.groups[0].rows.map((r: Obj) => [r.key, r.ghost === true]), [["task:2", true], ["task:5", false]]);
  assert.deepEqual(done.groups[0].rows[0], { key: "task:2", ghost: true, title: "図書館の本を返す", msg: { kind: "ok", text: "「図書館の本を返す」を完了にしました", undo: true } });
  // 節の行が全部消えても、ghost が在れば節は残る。位置は節の長さで止める
  const only = view({ tasks: TASKS.filter((t) => t.id !== 4), msg: { key: "task:4", where: "today", index: 5, title: "ゴミ袋を買う", kind: "err", text: "この操作は古くなっています。" } });
  assert.deepEqual(only.groups.map((g: Obj) => [g.key, g.rows.length]), [["over", 2], ["today", 1], ["later", 2]]);
  assert.equal(only.groups[1].rows[0].msg.kind, "err");
  // 止めた: リマインドの元の位置
  const stop = view({ reminders: REMINDERS.filter((r) => r.id !== 21), msg: { key: "rem:21", where: "rem", index: 1, title: "x", kind: "ok", text: stopText("ゴミの分別表を\n冷蔵庫に貼る") } });
  assert.deepEqual(stop.reminders.map((r: Obj) => r.key), ["rem:20", "rem:21", "rem:22"]);
  assert.equal(stop.reminders[1].msg.text, "「ゴミの分別表を 冷蔵庫に貼る」を止めました");
  // 字が無い・鍵が無い msg は無いのと同じ
  assert.deepEqual(view({ msg: { key: "rem:20", where: "rem", text: "" } }).reminders.map((r: Obj) => r.msg), [null, null, null]);
  // 位置を引く
  assert.deepEqual(placeOf(view(), "task:4"), { where: "today", index: 0, title: "ゴミ袋を買う" });
  assert.deepEqual(placeOf(view(), "task:9"), { where: "done", index: 0, title: "歯医者の予約" });
  assert.deepEqual(placeOf(view(), "rem:21"), { where: "rem", index: 1, title: "ゴミの分別表を 冷蔵庫に貼る" });
  assert.equal(placeOf(view(), "task:77"), null);
  assert.equal(placeOf(null, "task:4"), null);
  // 文（今の画面のトーストと同じ）
  assert.equal(skipText("2026-11-30T00:00:00.000Z", ZONE), "次の回を飛ばしました。次は 11/30(月) 9:00 です");
  assert.equal(skipText(null, ZONE), "次の回を飛ばしました。次は - です");
  assert.equal(RESULT_MS, 4000);
});

test("n-tasks: 節と行を描き、押すと口を呼ぶ", () => {
  const calls: string[] = [];
  const t = tree(view(), calls);
  assert.equal(textOf(find(t, "n-view-title")), "タスク");
  assert.deepEqual(find(t, "n-tasks-h").map(textOf), ["期限切れ2", "今日1", "そのあと2", "完了1", "リマインド"]);
  const chks = find(t, "n-task-chk");
  assert.deepEqual(chks.map((b) => [b.props.role, b.props["aria-checked"], b.props["aria-label"], b.props.disabled]).slice(0, 1), [["checkbox", "false", "「図書館の本を返す」を完了にする", false]]);
  assert.equal(find(t, "n-task-over").length, 2);
  assert.equal(find(t, "n-task-done").length, 1);
  press(chks[0]);
  press(chks.at(-1));
  // リマインド: 繰り返しの 2 つに［飛ばす］、3 つとも［止める］
  const btns = find(t, "n-rem-btn");
  assert.deepEqual(btns.map((b) => [textOf(b), b.props["aria-label"]]), [
    ["飛ばす", "「朝の薬を飲む」の次を飛ばす"],
    ["止める", "「朝の薬を飲む」を止める"],
    ["止める", "「ゴミの分別表を 冷蔵庫に貼る」を止める"],
    ["飛ばす", "「週の予定をまとめる」の次を飛ばす"],
    ["止める", "「週の予定をまとめる」を止める"],
  ]);
  press(btns[0]);
  press(btns[1]);
  assert.deepEqual(calls, ["done 2", "reopen 9", "skip 20", "ask 20"]);
  assert.deepEqual(find(t, "n-rem").map((li) => li.props["data-k"]), ["rem:20", "rem:21", "rem:22"]);
});

test("n-tasks: 止める前の確かめ・押している間・空・読み込み中・失敗の 1 行", () => {
  const calls: string[] = [];
  const t = tree(view({ ask: "rem:21" }), calls);
  const ask = find(t, "n-rem-ask");
  assert.equal(ask.length, 1);
  assert.equal(ask[0]?.props.role, "group");
  assert.equal(textOf(find(ask, "n-rem-q")), "止めますか。止めたリマインドは戻せません。");
  const [no, yes] = find(ask, "n-rem-btn");
  assert.deepEqual([textOf(no as El), textOf(yes as El)], ["やめる", "止める"]);
  assert.equal(find(ask, "n-rem-yes").length, 1);
  press(no);
  press(yes);
  assert.deepEqual(calls, ["keep", "stop 21"]);
  // 押した行の 1 行: 失敗は role=alert、結果は role=status。ghost の［戻す］は on.reopen
  const err = tree(view({ msg: { key: "rem:20", where: "rem", index: 0, kind: "err", text: "操作に失敗しました。もう一度試してください。" } }));
  const errRow = find(err, "n-rem")[0] as El;
  assert.deepEqual(find(errRow, "n-task-msg").map((e) => [e.props.role, textOf(e)]), [["alert", "操作に失敗しました。もう一度試してください。"]]);
  assert.equal(find(errRow, "n-task-err").length, 1);
  const gcalls: string[] = [];
  const gone = tree(view({ tasks: TASKS.filter((x) => x.id !== 2), msg: { key: "task:2", where: "over", index: 0, title: "図書館の本を返す", kind: "ok", text: "「図書館の本を返す」を完了にしました", undo: true } }), gcalls);
  const ghost = find(gone, "n-task-gone")[0] as El;
  assert.equal(ghost.props["data-k"], "task:2");
  assert.deepEqual(find(ghost, "n-task-msg").map((e) => [e.props.role, textOf(e)]), [["status", "「図書館の本を返す」を完了にしました"]]);
  assert.deepEqual(find(ghost, "n-task-tx"), []);
  press(find(ghost, "n-task-undo")[0]);
  assert.deepEqual(gcalls, ["reopen 2"]);
  // 期限切れの節の数は ghost を数えない
  assert.deepEqual(find(gone, "n-tasks-h").map(textOf).slice(0, 1), ["期限切れ1"]);
  // ［もっと見る］
  const mcalls: string[] = [];
  const many = Array.from({ length: DONE_SHOWN + 1 }, (_, i) => ({ ...DONE[0], id: 100 + i }));
  press(find(tree(view({ doneTasks: many }), mcalls), "n-tasks-more")[0]);
  assert.deepEqual(mcalls, ["more"]);
  assert.deepEqual(find(t, "n-tasks-more"), []);
  // 押している間は disabled（リマインドは 2 つとも）
  const busy = tree(view({ pending: { "task:2": true, "rem:20": true } }));
  assert.equal(find(busy, "n-task-chk")[0]?.props.disabled, true);
  assert.deepEqual(find(find(busy, "n-rem")[0] as El, "n-rem-btn").map((b) => b.props.disabled), [true, true]);
  // 空
  const empty = tree(view({ tasks: [], doneTasks: [], reminders: [] }));
  assert.deepEqual(find(empty, "n-tasks-msg").map(textOf), ["やる事は残っていません。", "動いているリマインドはありません。"]);
  assert.deepEqual(find(empty, "n-tasks-h").map(textOf), ["リマインド"]);
  // 読み込み中（形が無い・リマインドだけ読めていない）
  assert.equal(textOf(find(tree(null), "n-tasks-msg")), "読み込み中");
  assert.deepEqual(find(tree(view({ reminders: null })), "n-tasks-msg").map(textOf), ["読み込み中"]);
  // 手が無くても投げない
  press(find(expand(Tasks({ view: view() })), "n-task-chk")[0]);
});

// ===== 配線（n-run.js） =====

const routes = (): Obj => ({
  "/api/usage": { status: 200, body: { date: TODAY } },
  "/api/status": { status: 200, body: { stopping: false, github: { enabled: false }, timeZone: ZONE } },
  "/api/tasks": (path: string) => ({ status: 200, body: { tasks: path.includes("status=done") ? DONE : TASKS, counts: {} } }),
  "/api/reminders": { status: 200, body: { reminders: REMINDERS } },
});

function boot(hash: string) {
  const f = fakeEnv({ hash });
  for (const [path, r] of Object.entries(routes())) f.http.routes.set(path, r);
  const app = createApp(f.env);
  app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  const posts = (): string[] => f.http.calls.filter((c) => c.method === "POST").map((c) => c.path);
  return { ...f, app, last, posts };
}

test("n-run: 下のタブの数はいつも、完了とリマインドはタスクのタブの間だけ読む", async () => {
  const t = boot("");
  await flush();
  assert.deepEqual(t.last().badges, { tasks: { count: 3 } });
  assert.equal(t.last().tasks, null);
  assert.equal(t.http.gets("/api/reminders"), 0);
  assert.equal(t.http.calls.filter((c) => c.path === "/api/tasks?status=done").length, 0);
  t.last().on.tab("tasks");
  await flush();
  assert.equal(t.http.gets("/api/reminders"), 1);
  assert.equal(t.http.calls.filter((c) => c.path === "/api/tasks?status=done").length, 1);
  const v = t.last().tasks;
  assert.equal(v.state, "ready");
  assert.deepEqual(v.groups.map((g: Obj) => g.rows.length), [2, 1, 2]);
  assert.equal(v.reminders.length, 3);
  // 描いた面にタスクの面が出る
  assert.equal(find(shellOf(t.last()), "n-tasks").length, 1);
});

test("n-run: 完了・戻す・飛ばす・止める（確かめの後だけ）は今の口へ POST し、結果は押した行に 1 行", async () => {
  const t = boot("#/tasks");
  await flush();
  // 完了した後の一覧からは消える（読み直しの応答も本物と同じに）
  let open = TASKS;
  t.http.routes.set("/api/tasks", (path: string) => ({ status: 200, body: { tasks: path.includes("status=done") ? DONE : open, counts: {} } }));
  t.http.routes.set("/api/tasks/2/complete", () => {
    open = TASKS.filter((x) => x.id !== 2);
    return { status: 200, body: { task: {} } };
  });
  t.http.routes.set("/api/tasks/9/reopen", { status: 200, body: { task: {} } });
  t.http.routes.set("/api/reminders/20/skip", { status: 200, body: { skipped: "2026-11-30T00:00:00.000Z", next: "2026-12-01T00:00:00.000Z" } });
  t.http.routes.set("/api/reminders/21/cancel", { status: 200, body: { cancelled: true } });
  const on = t.last().on;
  on.taskDone("2");
  // 先に一覧から外れる
  assert.deepEqual(t.last().tasks.groups[0].rows.map((r: Obj) => r.key), ["task:5"]);
  t.page.lost = true;
  await flush();
  // 通った: 元の位置に「完了にしました」と［戻す］。焦点はその［戻す］へ
  const ghost = t.last().tasks.groups[0].rows[0];
  assert.deepEqual([ghost.key, ghost.ghost, ghost.msg], ["task:2", true, { kind: "ok", text: "「図書館の本を返す」を完了にしました", undo: true }]);
  assert.ok(t.log.includes('focusSel [data-k="task:2"] .n-task-undo lost'));
  // RESULT_MS で消える
  await t.clock.advance(RESULT_MS);
  assert.equal(t.last().tasks.groups[0].rows.some((r: Obj) => r.ghost), false);
  on.taskReopen("9");
  // 完了の節からも先に外れる（読み直すと、偽の口は同じ一覧を返す）。戻すの結果の文は出さない
  assert.deepEqual(t.last().tasks.done, []);
  await flush();
  assert.deepEqual(t.last().tasks.done.map((r: Obj) => [r.key, r.busy, r.msg]), [["task:9", false, null]]);
  // 飛ばす: その行に次の時刻。焦点はその行の［飛ばす］（失われていた時だけ）
  t.page.lost = true;
  on.remSkip("20");
  await flush();
  assert.equal(t.last().tasks.reminders.find((r: Obj) => r.key === "rem:20").msg.text, "次の回を飛ばしました。次は 12/1(火) 9:00 です");
  assert.ok(t.log.includes('focusSel [data-k="rem:20"] .n-rem-btn lost'));
  assert.equal(t.page.lost, false);
  // 次の操作で消える
  on.remAsk("21");
  assert.equal(t.last().tasks.reminders.some((r: Obj) => r.msg), false);
  // 確かめを出さずに止めるは送らない
  on.remKeep();
  on.remStop("21");
  assert.deepEqual(t.posts(), ["/api/tasks/2/complete", "/api/tasks/9/reopen", "/api/reminders/20/skip"]);
  on.remAsk("21");
  assert.equal(t.last().tasks.reminders.find((r: Obj) => r.key === "rem:21").ask, true);
  assert.ok(t.log.includes("focusSel .n-rem-ask .n-rem-btn"));
  on.remKeep();
  assert.equal(t.last().tasks.reminders.some((r: Obj) => r.ask), false);
  assert.ok(t.log.includes('focusSel [data-k="rem:21"] .n-rem-stop'));
  on.remAsk("21");
  on.remStop("21");
  await flush();
  assert.deepEqual(t.posts(), ["/api/tasks/2/complete", "/api/tasks/9/reopen", "/api/reminders/20/skip", "/api/reminders/21/cancel"]);
  // 偽の口は同じ一覧を返すので行は残り、その行に「止めました」。焦点は次の行（rem:22）のボタンへ
  const rems = t.last().tasks.reminders;
  assert.equal(rems.some((r: Obj) => r.ask), false);
  assert.equal(rems.find((r: Obj) => r.key === "rem:21").msg.text, "「ゴミの分別表を 冷蔵庫に貼る」を止めました");
  assert.ok(t.log.includes('focusSel [data-k="rem:22"] .n-rem-btn lost'));
  // タブを離れて戻ると消える
  t.last().on.tab("talk");
  t.last().on.tab("tasks");
  await flush();
  assert.equal(t.last().tasks.reminders.some((r: Obj) => r.msg), false);
});

test("n-run: 通らなかったら押した行に理由を 1 行、時間では消えず、次の操作かタブを離れると消える", async () => {
  const t = boot("#/tasks");
  await flush();
  t.http.routes.set("/api/tasks/2/complete", { status: 409, body: { error: "already_done" } });
  t.last().on.taskDone("2");
  await flush();
  // 一覧に戻った行（偽の口は同じ一覧を返す）の下に
  const row = t.last().tasks.groups[0].rows.find((r: Obj) => r.key === "task:2");
  assert.deepEqual(row.msg, { kind: "err", text: "この操作は古くなっています。", undo: false });
  assert.ok(t.log.includes('focusSel [data-k="task:2"] button lost'));
  await t.clock.advance(RESULT_MS * 2);
  assert.equal(t.last().tasks.groups[0].rows.find((r: Obj) => r.key === "task:2").msg.kind, "err");
  // 確かめを出すと消える
  t.last().on.remAsk("20");
  assert.equal(t.last().tasks.groups[0].rows.some((r: Obj) => r.msg), false);
  t.http.routes.set("/api/reminders/20/cancel", { status: 500, body: { error: "x" } });
  t.last().on.remStop("20");
  await flush();
  assert.equal(t.last().tasks.reminders.find((r: Obj) => r.key === "rem:20").msg.text, "操作に失敗しました。もう一度試してください。");
  t.last().on.tab("talk");
  t.last().on.tab("tasks");
  await flush();
  assert.equal(t.last().tasks.reminders.some((r: Obj) => r.msg), false);
});

test("n-run: 完了の節の［もっと見る］は DONE_MORE 件ずつ足し、新しく出た最初の行へ焦点。タブを離れると戻る", async () => {
  const many = Array.from({ length: DONE_SHOWN + DONE_MORE + 5 }, (_, i) => ({ ...DONE[0], id: 100 + i, title: `済み ${i}` }));
  const t = boot("#/tasks");
  t.http.routes.set("/api/tasks", (path: string) => ({ status: 200, body: { tasks: path.includes("status=done") ? many : TASKS, counts: {} } }));
  t.app.shown();
  await flush();
  t.last().on.tab("talk");
  t.last().on.tab("tasks");
  await flush();
  assert.deepEqual([t.last().tasks.done.length, t.last().tasks.more], [DONE_SHOWN, true]);
  // 描いた面の［もっと見る］から（Shell の口を通る）
  press(find(shellOf(t.last()), "n-tasks-more")[0]);
  assert.deepEqual([t.last().tasks.done.length, t.last().tasks.more], [DONE_SHOWN + DONE_MORE, true]);
  assert.ok(t.log.includes(`focusSel [data-k="task:${100 + DONE_SHOWN}"] .n-task-chk`));
  t.last().on.taskMore();
  assert.deepEqual([t.last().tasks.done.length, t.last().tasks.more], [many.length, false]);
  t.last().on.tab("talk");
  t.last().on.tab("tasks");
  assert.equal(t.last().tasks.done.length, DONE_SHOWN);
});
