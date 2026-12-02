import { test } from "node:test";
import assert from "node:assert/strict";
import { FAILURE_REPLY } from "../src/app/handler.ts";
import { expand, find, textOf, type El } from "./helpers/vnode.ts";

// 新しい入口の「動いている」の純粋な関数（src/web/static/n-live.js）と、会話の面に出る形（n-conv.js の尾・頭の行・一覧）。docs/plan/web-ui-home.md §4.6 の N1c。
// 関数は入力の表を渡して返る物を見る。部品は要素の木にして見る（ID・本文は作り物）
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const { QUEUED_TEXT, RESENDABLE_TEXT, clockText, runElapsed, nowText, runOf, liveView, tailView, pruneStopping, stopNote, contNote, resendNote } = await load("n-live.js");
const { Conv } = (await load("n-conv.js")) as { Conv(props: Obj): unknown };

const run = (channelId: string, o: Obj = {}): Obj => ({ channelId, turnSeq: 3, toolCalls: 5, elapsedMs: 65_000, label: "Bash npm test", steps: ["Read a.ts", "Bash npm test"], abortable: true, ...o });
const topics = (o: Obj = {}): Obj => ({
  topics: [
    { id: "ch:5", title: "月ごとの集計", queued: false },
    { id: "ch:7", title: "庭の水やり", queued: true },
    { id: "ch:8", title: "画像の圧縮", queued: true },
  ],
  rightHands: [{ id: "ch:100", title: "右腕" }],
  ...o,
});
const agent = (id: number, outcome: string | null): Obj => ({ id, kind: "agent", text: "ここまで", outcome });

test("n-live: 経過の字は m:ss（1 時間を超えたら h:mm:ss）。変な値は 0:00", () => {
  assert.equal(clockText(0), "0:00");
  assert.equal(clockText(5_999), "0:05");
  assert.equal(clockText(65_000), "1:05");
  assert.equal(clockText(3_725_000), "1:02:05");
  for (const v of [undefined, null, -5, Number.NaN, "60000"]) assert.equal(clockText(v), "0:00", String(v));
});

test("n-live: 経過は受け取った後の時間を足し、時計が戻っても減らさない", () => {
  assert.equal(runElapsed({ elapsedMs: 10_000 }, 1000, 4000), 13_000);
  assert.equal(runElapsed({ elapsedMs: 10_000 }, 4000, 1000), 10_000);
  assert.equal(runElapsed({}, 0, 0), 0);
  assert.equal(runElapsed(null, 0, 2000), 2000);
});

test("n-live: いま は 許可待ち → 直近の手順 → 最後の手順 → 考えています", () => {
  assert.equal(nowText(run("5", { waitingPermission: { toolName: "Bash", displayName: "npm install" } })), "許可を待っています: npm install");
  assert.equal(nowText(run("5", { waitingPermission: { toolName: "mcp__x__y" } })), "許可を待っています: mcp__x__y");
  assert.equal(nowText(run("5", { waitingPermission: { toolName: "AskUserQuestion" } })), "質問の答えを待っています");
  assert.equal(nowText(run("5")), "Bash npm test");
  assert.equal(nowText(run("5", { label: undefined })), "Bash npm test");
  assert.equal(nowText(run("5", { label: "", steps: ["Read a.ts", 3] })), "Read a.ts");
  assert.equal(nowText(run("5", { label: undefined, steps: [] })), "考えています");
  assert.equal(nowText(null), "考えています");
});

test("n-live: runOf はその会話のターン（形の変な物は飛ばし、同じ会話は先の 1 つ）", () => {
  const list = [null, { channelId: 5 }, run("5", { turnSeq: 1 }), run("5", { turnSeq: 2 }), run("7")];
  assert.equal(runOf(list, "5").turnSeq, 1);
  assert.equal(runOf(list, "7").channelId, "7");
  assert.equal(runOf(list, "9"), null);
  assert.equal(runOf(undefined, "5"), null);
});

test("n-live: 頭の行は 動いている・待ちがどちらも 0 なら null。数は会話ごと、待ちは実行中のターンの無い queued だけ", () => {
  assert.equal(liveView({ running: [], topics: topics({ topics: [] }), at: 0, now: 0, stopping: new Map(), open: false }), null);
  assert.equal(liveView({ running: undefined, topics: null, at: 0, now: 0 }), null);
  // 7 は動いているので待ちに数えない
  const v = liveView({ running: [run("5"), run("5"), run("7", { abortable: false })], topics: topics(), at: 1000, now: 3000, stopping: new Map([["5", 3]]), open: true });
  assert.deepEqual([v.run, v.wait, v.open], [2, 1, true]);
  assert.deepEqual(v.rows, [
    { id: "5", kind: "run", title: "月ごとの集計", now: "Bash npm test", elapsed: "1:07", steps: 5, stop: { busy: true } },
    { id: "7", kind: "run", title: "庭の水やり", now: "Bash npm test", elapsed: "1:07", steps: 5, stop: null },
    { id: "8", kind: "wait", title: "画像の圧縮", now: "順番待ち", elapsed: null, steps: null, stop: null },
  ]);
  // 一覧に無い会話の題は「会話」、右腕も引ける
  const w = liveView({ running: [run("100"), run("42")], topics: topics({ topics: [] }), at: 0, now: 0, stopping: new Map(), open: false });
  assert.deepEqual(w.rows.map((r: Obj) => r.title), ["右腕", "会話"]);
  assert.deepEqual([w.run, w.wait, w.open], [2, 0, false]);
});

test("n-live: 会話の尾は 動いている行・順番待ちの文・［続ける］で、どれも無ければ null", () => {
  const base = { chan: "session", topics: topics(), at: 0, now: 2000, stopping: new Map(), continued: new Set(), continuing: new Set() };
  // 動いている
  const r = tailView({ ...base, id: "5", turns: { turns: [agent(1, null)] }, running: [run("5")] });
  assert.deepEqual(r, { run: { now: "Bash npm test", elapsed: "1:07", steps: 5, stop: { busy: false } }, wait: null, cont: null });
  // 止められないターン（セッションでない）は［止める］が無い
  assert.equal(tailView({ ...base, id: "5", turns: { turns: [] }, running: [run("5", { abortable: false })] }).run.stop, null);
  // 順番待ち（動いている間は出さない）
  assert.deepEqual(tailView({ ...base, id: "7", turns: { turns: [] }, running: [] }), { run: null, wait: QUEUED_TEXT, cont: null });
  assert.equal(tailView({ ...base, id: "7", turns: { turns: [] }, running: [run("7")] }).wait, null);
  assert.equal(QUEUED_TEXT, "順番待ち。前の話題が終わると始まります。");
  // 何も無い
  assert.equal(tailView({ ...base, id: "5", turns: { turns: [agent(1, "done")] }, running: [] }), null);
  assert.equal(tailView({ ...base, id: null, turns: null, running: [run("5")] }), null);
});

test("n-live: ［続ける］は 最後の行が手順の上限で止まった返事・セッション・実行中でない・まだ受け付けていない時だけ（今の画面の continuable）", () => {
  const base = { id: "5", chan: "session", topics: topics(), at: 0, now: 0, stopping: new Map(), continued: new Set(), continuing: new Set(), running: [] };
  const turns = { turns: [agent(1, "done"), agent(2, "max_turns")] };
  assert.deepEqual(tailView({ ...base, turns }).cont, { key: 2, busy: false, kind: "cont" });
  assert.deepEqual(tailView({ ...base, turns, continuing: new Set(["5"]) }).cont, { key: 2, busy: true, kind: "cont" });
  assert.equal(tailView({ ...base, turns, continued: new Set([2]) }), null);
  assert.equal(tailView({ ...base, turns, chan: "inbox" }), null);
  assert.equal(tailView({ ...base, turns: { turns: [agent(2, "max_turns"), { id: 3, kind: "notice", text: "x" }] } }), null);
  assert.equal(tailView({ ...base, turns: { turns: [agent(2, "aborted")] } }), null);
  assert.equal(tailView({ ...base, turns: { turns: [agent(2, "done")] } }), null);
  const busy = tailView({ ...base, turns, running: [run("5")] });
  assert.equal(busy.cont, null);
  assert.notEqual(busy.run, null);
});

test("n-live: ［もう一度送る］は 最後の行が失敗で止まった返事・セッション・実行中でない・まだ受け付けていない時だけ（#622）", () => {
  const base = { id: "5", chan: "session", topics: topics(), at: 0, now: 0, stopping: new Map(), continued: new Set(), continuing: new Set(), running: [] };
  const failed = { ...agent(2, "failed"), text: RESENDABLE_TEXT };
  const turns = { turns: [agent(1, "done"), failed] };
  // サーバーの失敗の返事と同じ字
  assert.equal(RESENDABLE_TEXT, FAILURE_REPLY);
  assert.deepEqual(tailView({ ...base, turns }).cont, { key: 2, busy: false, kind: "resend" });
  // 失敗の返事でない字の失敗（プロジェクトのセッションを動かせない等）はサーバーが送り直さないので出さない
  assert.equal(tailView({ ...base, turns: { turns: [agent(2, "failed")] } }), null);
  // 利用枠の上限で自動にしない・諦めた返事（失敗の返事の後に理由。#483）でも出す
  const gaveUp = { ...agent(2, "failed"), text: `${RESENDABLE_TEXT}（自動ではやり直しません: 3 回やり直しても上限でした）` };
  assert.deepEqual(tailView({ ...base, turns: { turns: [gaveUp] } }).cont, { key: 2, busy: false, kind: "resend" });
  assert.deepEqual(tailView({ ...base, turns, continuing: new Set(["5"]) }).cont, { key: 2, busy: true, kind: "resend" });
  assert.equal(tailView({ ...base, turns, continued: new Set([2]) }), null);
  assert.equal(tailView({ ...base, turns, chan: "inbox" }), null);
  assert.equal(tailView({ ...base, turns: { turns: [failed, { id: 3, kind: "owner", text: "x" }] } }), null);
  assert.equal(tailView({ ...base, turns, running: [run("5")] }).cont, null);
});

test("n-live: 止めている印は、そのターンが消えた・別のターンになった会話から外す（替わらなければ同じ物）", () => {
  const m = new Map([["5", 3], ["7", 1]]);
  assert.equal(pruneStopping(m, [run("5"), run("7", { turnSeq: 1 })]), m);
  assert.deepEqual([...pruneStopping(m, [run("5")])], [["5", 3]]);
  assert.deepEqual([...pruneStopping(m, [run("5", { turnSeq: 4 }), run("7", { turnSeq: 1 })])], [["7", 1]]);
  const empty = new Map();
  assert.equal(pruneStopping(empty, []), empty);
});

test("n-live: 通らなかった時の字（401 は null・409 は古い・つながらない・ほか）", () => {
  assert.equal(stopNote({ status: 401 }), null);
  assert.equal(stopNote({ status: 409, code: "stale" }), "この操作は古くなっています");
  assert.equal(stopNote({ status: 404, code: "not_found" }), "この操作は古くなっています");
  assert.equal(stopNote({ status: 0, code: null }), "止められませんでした。サーバーにつながりません");
  assert.equal(stopNote({ status: 500 }), "止められませんでした。もう一度試してください");
  assert.equal(stopNote(undefined), "止められませんでした。もう一度試してください");
  assert.equal(contNote({ status: 409, code: "running" }), "実行中のターンがあります");
  assert.equal(contNote({ status: 409, code: "stale" }), "この操作は古くなっています");
  assert.equal(contNote({ status: 0 }), "続けられませんでした。サーバーにつながりません");
  assert.equal(contNote({ status: 401 }), null);
  assert.equal(resendNote({ status: 409, code: "running" }), "実行中のターンがあります");
  assert.equal(resendNote({ status: 409, code: "not_failed" }), "この返事は送り直せません");
  // 口がまだ無い（V2a の前のサーバー）
  assert.equal(resendNote({ status: 404, code: "not_found" }), "この操作は古くなっています");
  assert.equal(resendNote({ status: 0 }), "送り直せませんでした。サーバーにつながりません");
  assert.equal(resendNote({ status: 500 }), "送り直せませんでした。もう一度試してください");
  assert.equal(resendNote({ status: 401 }), null);
});

// ===== 会話の面（n-conv.js） =====
const ready = (o: Obj = {}): Obj => ({ id: "5", state: "ready", title: "月ごとの集計", hand: false, intro: null, older: "none", rows: [], names: {}, empty: false, chan: "session", below: false, compose: null, live: null, tail: null, ...o });
const calls: string[] = [];
const on = { live: () => calls.push("live"), goLive: (id: string) => calls.push(`goLive ${id}`), stop: (id: string) => calls.push(`stop ${id}`), cont: (id: string) => calls.push(`cont ${id}`) };
const tree = (view: Obj) => expand(Conv({ view, on }));
const press = (el: El | undefined): void => {
  assert.ok(el !== undefined, "押す物が無い");
  (el.props.onClick as () => void)();
};

test("n-conv: 尾の「動いている」行は 印・いま · 経過 · 手順 n・［止める］。止めている間は disabled で「止めています」", () => {
  calls.length = 0;
  const t = tree(ready({ tail: { run: { now: "Bash npm test", elapsed: "1:05", steps: 5, stop: { busy: false } }, wait: null, cont: null } }));
  const line = find(t, "n-live-line")[0];
  assert.ok(line !== undefined);
  assert.equal(line.props.role, "group");
  assert.equal(textOf(line), "Bash npm test· 1:05 · 手順 5止める");
  assert.equal(find(line, "n-live-mk")[0]?.props["aria-hidden"], "true");
  // 1 秒ごとに字が替わるので aria-live を付けない
  assert.equal(JSON.stringify(t).includes("aria-live"), false);
  const stop = find(line, "n-live-stop")[0];
  assert.equal(stop?.props.disabled, false);
  press(stop);
  assert.deepEqual(calls, ["stop 5"]);
  const busy = find(tree(ready({ tail: { run: { now: "x", elapsed: "0:01", steps: 0, stop: { busy: true } }, wait: null, cont: null } })), "n-live-stop")[0];
  assert.deepEqual([busy?.props.disabled, textOf(busy as El)], [true, "止めています"]);
  // 止められないターンは［止める］が無い
  assert.equal(find(tree(ready({ tail: { run: { now: "x", elapsed: "0:01", steps: 0, stop: null }, wait: null, cont: null } })), "n-live-stop").length, 0);
});

test("n-conv: 順番待ちの文と［続ける］（押している間は disabled）。尾が無ければ何も出さない", () => {
  calls.length = 0;
  const t = tree(ready({ tail: { run: null, wait: "順番待ち。前の話題が終わると始まります。", cont: { key: 2, busy: false } } }));
  assert.equal(textOf(find(t, "n-live-wait")[0] as El), "順番待ち。前の話題が終わると始まります。");
  const go = find(find(t, "n-live-cont")[0] as El, "n-conv-btn")[0];
  assert.deepEqual([textOf(go as El), go?.props.disabled], ["続ける", false]);
  press(go);
  assert.deepEqual(calls, ["cont 5"]);
  const busy = find(find(tree(ready({ tail: { run: null, wait: null, cont: { key: 2, busy: true } } })), "n-live-cont")[0] as El, "n-conv-btn")[0];
  assert.equal(busy?.props.disabled, true);
  assert.equal(find(tree(ready()), "n-live-tail").length, 0);
  // 失敗で止まった返事は［もう一度送る］（同じ口 cont）
  calls.length = 0;
  const again = find(find(tree(ready({ tail: { run: null, wait: null, cont: { key: 2, busy: false, kind: "resend" } } })), "n-live-cont")[0] as El, "n-conv-btn")[0];
  assert.deepEqual([textOf(again as El), again?.props.disabled], ["もう一度送る", false]);
  press(again);
  assert.deepEqual(calls, ["cont 5"]);
});

test("n-conv: 頭の「動いている N · 待ち N」は題の右。押すと on.live、開いている間は頭の下に一覧（行で on.goLive・［止める］で on.stop）", () => {
  calls.length = 0;
  const live = {
    run: 1,
    wait: 1,
    open: false,
    rows: [
      { id: "7", kind: "run", title: "庭の水やり", now: "Read a.ts", elapsed: "0:12", steps: 2, stop: { busy: false } },
      { id: "8", kind: "wait", title: "画像の圧縮", now: "順番待ち", elapsed: null, steps: null, stop: null },
    ],
  };
  const t = tree(ready({ live }));
  const head = find(t, "n-view-head")[0] as El;
  const tog = find(head, "n-live-tog")[0];
  assert.ok(tog !== undefined, "頭に行が無い");
  assert.equal(textOf(tog), "動いている 1·待ち 1");
  assert.deepEqual([tog.props["aria-expanded"], tog.props["aria-controls"]], ["false", "n-live-list"]);
  assert.equal(find(t, "n-live-list").length, 0);
  press(tog);
  // 片方が 0 ならその片方だけ
  assert.equal(textOf(find(tree(ready({ live: { ...live, run: 0 } })), "n-live-tog")[0] as El), "待ち 1");
  assert.equal(textOf(find(tree(ready({ live: { ...live, wait: 0 } })), "n-live-tog")[0] as El), "動いている 1");
  const opened = tree(ready({ live: { ...live, open: true } }));
  assert.equal(find(opened, "n-live-tog")[0]?.props["aria-expanded"], "true");
  const list = find(opened, "n-live-list")[0] as El;
  assert.equal(list.props.id, "n-live-list");
  const rows = find(list, "n-live-row");
  assert.equal(rows.length, 2);
  assert.equal(textOf(find(rows[0] as El, "n-live-go")[0] as El), "庭の水やり0:12Read a.ts手順 2");
  assert.equal(textOf(find(rows[1] as El, "n-live-go")[0] as El), "画像の圧縮順番待ち");
  assert.equal(find(rows[1] as El, "n-live-stop").length, 0);
  press(find(rows[1] as El, "n-live-go")[0]);
  press(find(rows[0] as El, "n-live-stop")[0]);
  assert.deepEqual(calls, ["live", "goLive 8", "stop 7"]);
  // 読み込み中の面にも頭の行は出る。live が null なら出さない
  assert.equal(find(expand(Conv({ view: { state: "wait", title: "会話", live }, on })), "n-live-tog").length, 1);
  assert.equal(find(tree(ready()), "n-live-tog").length, 0);
});
