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
  assert.deepEqual(r, { run: { now: "Bash npm test", elapsed: "1:07", steps: 5, stop: { busy: false } }, wait: null, cont: null, limit: null });
  // 止められないターン（セッションでない）は［止める］が無い
  assert.equal(tailView({ ...base, id: "5", turns: { turns: [] }, running: [run("5", { abortable: false })] }).run.stop, null);
  // 順番待ち（動いている間は出さない）
  assert.deepEqual(tailView({ ...base, id: "7", turns: { turns: [] }, running: [] }), { run: null, wait: QUEUED_TEXT, cont: null, limit: null });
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

// ===== 右の柱の札（§4.6 の N6b。n-live.js の livesView・cardLine・runIds と n-lives.js の Lives） =====
const { livesView, cardLine, runIds, CARD_LINES } = await load("n-live.js");
const { Lives, CARDS_EMPTY } = (await load("n-lives.js")) as { Lives(props: Obj): unknown; CARDS_EMPTY: string };
const turn = (id: number, kind: string, text: string): Obj => ({ id, kind, text });

test("n-live: cardLine はコードの段を（コード）、<#番号> を「題」（引けなければ消す）、印の字を外して改行を空白にする", () => {
  const names = new Map([["7", "庭の水やり"]]);
  assert.equal(cardLine("**直しました**\n\n```ts\nconst a = 1;\n```\n> 次は <#7> と <#9>", names), "直しました （コード） 次は 「庭の水やり」 と");
  assert.equal(cardLine("`npm test` が # 通った", names), "npm test が  通った");
  // 閉じていないコードの段も（コード）。字でない物は空
  assert.equal(cardLine("見ます\n```\nnpm", names), "見ます （コード）");
  for (const v of [undefined, null, 5]) assert.equal(cardLine(v, names), "");
});

test("n-live: livesView は動いている会話ごとの札（直近 3 行・いま · 経過・［止める］）と順番待ちの行。読めていない会話は行なし", () => {
  assert.equal(CARD_LINES, 3);
  const turns = {
    "5": { loaded: true, missing: false, turns: [turn(1, "owner", "1 つ目"), turn(2, "notice", "知らせ"), turn(3, "agent", "2 つ目"), turn(4, "owner", ""), turn(5, "agent", "3 つ目"), turn(6, "divider", "")] },
  };
  const sends = { "5": [{ key: 9, text: "送っている", state: "sending" }, { key: 10, text: "落ちた", state: "failed" }] };
  const v = livesView({ running: [run("5"), run("7", { abortable: false }), run("5")], topics: topics(), turns, sends, at: 1000, now: 3000, stopping: new Map([["5", 3]]) });
  assert.deepEqual([v.run, v.wait], [2, 1]);
  assert.deepEqual(v.cards[0], {
    id: "5",
    title: "月ごとの集計",
    lines: [{ key: "3", me: false, text: "2 つ目" }, { key: "5", me: false, text: "3 つ目" }, { key: "s:9", me: true, text: "送っている" }],
    now: "Bash npm test",
    elapsed: "1:07",
    stop: { busy: true },
  });
  // 一覧で動いている 7 は順番待ちに出さない。止められないターンは stop が null
  assert.deepEqual([v.cards[1].id, v.cards[1].lines, v.cards[1].stop], ["7", [], null]);
  assert.deepEqual(v.waits, [{ id: "8", title: "画像の圧縮", limit: null }]);
  // 何も無い・変な値
  assert.deepEqual(livesView({}), { run: 0, wait: 0, cards: [], waits: [] });
  assert.deepEqual(runIds([run("5"), run("7"), run("5"), { channelId: "" }, null]), ["5", "7"]);
});

test("n-lives: 札は 印・題・［止める］・直近の行（自分は「あなた: 」）・いま · 経過・1 行・入力欄。題と順番待ちの行は on.open、打つ・鍵・送るは会話の id 付き。form が null なら欄なし", () => {
  const got: string[] = [];
  const lon = {
    open: (id: string) => got.push(`open ${id}`),
    stop: (id: string) => got.push(`stop ${id}`),
    input: (id: string, text: string) => got.push(`input ${id} ${text}`),
    send: (id: string) => got.push(`send ${id}`),
    key: (id: string, k: Obj) => (got.push(`key ${id} ${k.key}`), true),
  };
  const form = { kind: "input", id: "7", label: "庭の水やり に送る", placeholder: "この話題に送る", hint: "send", gate: "empty", title: "本文を入れると送れます", count: null, note: "送れませんでした。もう一度試してください" };
  const view = {
    run: 2,
    wait: 1,
    cards: [
      { id: "5", title: "月ごとの集計", lines: [{ key: "1", me: true, text: "グラフも" }, { key: "2", me: false, text: "描きます" }], now: "Bash npm test", elapsed: "1:05", stop: { busy: false }, form: null },
      { id: "7", title: "庭の水やり", lines: [], now: "考えています", elapsed: "0:03", stop: { busy: true }, form },
    ],
    waits: [{ id: "8", title: "画像の圧縮" }],
  };
  const t = expand(Lives({ view, on: lon }));
  assert.equal(textOf(find(t, "n-lv-h")[0] as El), "動いている2· 待ち 1");
  const cards = find(t, "n-lv-card");
  assert.equal(cards.length, 2);
  assert.deepEqual(find(cards[0] as El, "n-lv-l").map((p) => textOf(p)), ["あなた: グラフも", "描きます"]);
  assert.equal(textOf(find(cards[0] as El, "n-lv-now")[0] as El), "Bash npm test· 1:05");
  assert.equal(find(cards[0] as El, "n-lv-ta").length, 0);
  assert.equal(find(cards[1] as El, "n-lv-log").length, 0);
  // 止めている最中は「止めています」で押せない
  const stops = find(t, "n-live-stop");
  assert.deepEqual(stops.map((b) => [textOf(b), b.props.disabled]), [["止める", false], ["止めています", true]]);
  // 欄: id は n-lv-ta-<id>（会話の入力欄の id と別）、label が欄を指す。押せない［送る］は aria-disabled と title
  const ta = find(cards[1] as El, "n-lv-ta")[0] as El;
  assert.equal(ta.props.id, "n-lv-ta-7");
  assert.equal(find(cards[1] as El, "n-vh")[0]?.props.for, "n-lv-ta-7");
  assert.equal(ta.props.placeholder, "この話題に送る");
  const send = find(cards[1] as El, "n-lv-send")[0] as El;
  assert.deepEqual([send.props["aria-disabled"], send.props.title], ["true", "本文を入れると送れます"]);
  assert.equal(textOf(find(cards[1] as El, "n-lv-note")[0] as El), "送れませんでした。もう一度試してください");
  (ta.props.onInput as (e: unknown) => void)({ currentTarget: { value: "あ" } });
  let prevented = false;
  (ta.props.onKeyDown as (e: unknown) => void)({ key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, isComposing: false, keyCode: 13, preventDefault: () => (prevented = true) });
  press(send);
  press(find(cards[0] as El, "n-lv-t")[0]);
  press(stops[0]);
  press(find(t, "n-lv-wait")[0]);
  assert.deepEqual(got, ["input 7 あ", "key 7 Enter", "send 7", "open 5", "stop 5", "open 8"]);
  assert.equal(prevented, true);
  // 札も順番待ちも無い時は 1 文。view が null なら描かない
  const empty = expand(Lives({ view: { run: 0, wait: 0, cards: [], waits: [] }, on: lon }));
  assert.equal(textOf(find(empty, "n-lv-empty")[0] as El), CARDS_EMPTY);
  assert.equal(Lives({ view: null, on: lon }), null);
});

// ===== 利用枠待ち（#483 の PR-3b。docs/plan/rate-limit-retry.md §4.6） =====
const { limitTail, noretryNote } = await load("n-live.js");
const UNTIL = "2026-12-02T06:00:00.000Z";
const ZONE = "Asia/Tokyo";

test("n-live: 会話の尾の利用枠待ちは 一覧の limited が在り・cc でなく・実行中でなく・受け付けていない時だけ。送っている間は busy", () => {
  const tp = topics({ topics: [{ id: "ch:5", title: "月ごとの集計", queued: false, limited: { until: UNTIL } }], rightHands: [{ id: "ch:100", title: "右腕", limited: { until: UNTIL } }] });
  const base = { chan: "session", topics: tp, at: 0, now: 0, stopping: new Map(), continued: new Set(), continuing: new Set(), zone: ZONE, turns: { turns: [agent(1, "failed")] }, running: [] };
  assert.deepEqual(tailView({ ...base, id: "5" }), { run: null, wait: null, cont: null, limit: { key: "5|" + UNTIL, text: "利用枠の上限で止まりました。15:00 ごろ自動でやり直します", busy: false } });
  // 右腕（#inbox）も同じ
  assert.equal(tailView({ ...base, id: "100", chan: "inbox" }).limit.key, "100|" + UNTIL);
  assert.equal(tailView({ ...base, id: "5", noretrying: new Set(["5"]) }).limit.busy, true);
  // 受け付けた・動いている・Claude Code のチャンネル・limited が無い は出さない
  assert.equal(tailView({ ...base, id: "5", dropped: new Set(["5|" + UNTIL]) }), null);
  assert.equal(tailView({ ...base, id: "5", running: [run("5")] }).limit, null);
  assert.equal(tailView({ ...base, id: "5", chan: "cc" }), null);
  assert.equal(tailView({ ...base, id: "5", topics: topics() }), null);
  // 時刻が読めなければ時刻を除く
  assert.equal(limitTail("x", ZONE), "利用枠の上限で止まりました。自動でやり直します");
});

test("n-live: 最後の返事が待つ文（時刻入り）なら尾の文は null で、n-conv は印と文を出さず［やり直さない］だけを n-live-cont の並びで置く。取り消した文・行が無い時は文を残す", async () => {
  const { limitRetryWaitingText, LIMIT_RETRY_DROPPED_TEXT } = await import("../src/app/limit-retry.ts");
  const tp = topics({ topics: [{ id: "ch:5", title: "月ごとの集計", queued: false, limited: { until: UNTIL } }] });
  const base = { id: "5", chan: "session", topics: tp, at: 0, now: 0, stopping: new Map(), continued: new Set(), continuing: new Set(), zone: ZONE, running: [] };
  const said = { ...agent(1, "failed"), text: limitRetryWaitingText(new Date(UNTIL), ZONE) };
  const quiet = tailView({ ...base, turns: { turns: [said] } });
  assert.deepEqual(quiet.limit, { key: "5|" + UNTIL, text: null, busy: false });
  assert.equal(typeof tailView({ ...base, turns: { turns: [{ ...agent(1, "failed"), text: LIMIT_RETRY_DROPPED_TEXT }] } }).limit.text, "string");
  assert.equal(typeof tailView({ ...base, turns: { turns: [] } }).limit.text, "string");
  const got: string[] = [];
  const t = expand(Conv({ view: ready({ tail: quiet }), on: { ...on, noretry: (id: string) => got.push(`noretry ${id}`) } }));
  assert.equal(find(t, "n-live-limit").length, 0);
  const btn = find(find(t, "n-live-cont")[0] as El, "n-live-stop")[0];
  assert.equal(textOf(btn as El), "やり直さない");
  press(btn);
  assert.deepEqual(got, ["noretry 5"]);
});

test("n-live: ［やり直さない］が通らなかった時の字（409 stale は古い・401 は null）", () => {
  assert.equal(noretryNote({ status: 409, code: "stale" }), "この操作は古くなっています");
  assert.equal(noretryNote({ status: 404, code: "not_found" }), "この操作は古くなっています");
  assert.equal(noretryNote({ status: 0 }), "取り消せませんでした。サーバーにつながりません");
  assert.equal(noretryNote({ status: 500 }), "取り消せませんでした。もう一度試してください");
  assert.equal(noretryNote({ status: 401 }), null);
});

test("n-conv: 尾の利用枠待ちは 印・文・［やり直さない］（on.noretry）。押している間は disabled で「取り消しています」", () => {
  const got: string[] = [];
  const lon = { ...on, noretry: (id: string) => got.push(`noretry ${id}`) };
  const text = "利用枠の上限で止まりました。15:00 ごろ自動でやり直します";
  const t = expand(Conv({ view: ready({ tail: { run: null, wait: null, cont: null, limit: { key: "5|x", text, busy: false } } }), on: lon }));
  const line = find(t, "n-live-limit")[0] as El;
  assert.equal(textOf(find(line, "n-live-lt")[0] as El), text);
  assert.equal(find(line, "n-live-mk-limit")[0]?.props["aria-hidden"], "true");
  const btn = find(line, "n-live-stop")[0];
  assert.deepEqual([textOf(btn as El), btn?.props.disabled], ["やり直さない", false]);
  press(btn);
  assert.deepEqual(got, ["noretry 5"]);
  const busy = find(expand(Conv({ view: ready({ tail: { run: null, wait: null, cont: null, limit: { key: "5|x", text, busy: true } } }), on: lon })), "n-live-stop")[0];
  assert.deepEqual([textOf(busy as El), busy?.props.disabled], ["取り消しています", true]);
});

test("n-live: livesView の待ちは 順番待ちの後ろに利用枠待ち（動いている・順番待ちの会話は除く）。n-lives は印と語を替える", () => {
  const tp = topics({
    topics: [
      { id: "ch:5", title: "月ごとの集計", queued: false, limited: { until: UNTIL } },
      { id: "ch:7", title: "庭の水やり", queued: false, limited: { until: UNTIL } },
      { id: "ch:8", title: "画像の圧縮", queued: true },
    ],
    rightHands: [{ id: "ch:100", title: "右腕", limited: { until: UNTIL } }],
  });
  const v = livesView({ running: [run("5")], topics: tp, turns: {}, sends: {}, at: 0, now: 0, stopping: new Map(), zone: ZONE });
  assert.deepEqual(v.waits, [
    { id: "8", title: "画像の圧縮", limit: null },
    { id: "7", title: "庭の水やり", limit: "利用枠待ち · 15:00 ごろ" },
    { id: "100", title: "右腕", limit: "利用枠待ち · 15:00 ごろ" },
  ]);
  assert.equal(v.wait, 3);
  const t = expand(Lives({ view: { run: 0, wait: 2, cards: [], waits: [{ id: "8", title: "画像の圧縮", limit: null }, { id: "7", title: "庭の水やり", limit: "利用枠待ち · 15:00 ごろ" }] }, on: {} }));
  const rows = find(t, "n-lv-wait");
  assert.deepEqual(rows.map((r) => textOf(find(r, "n-lv-wq")[0] as El)), ["順番待ち", "利用枠待ち · 15:00 ごろ"]);
  assert.deepEqual(rows.map((r) => find(r, "n-live-mk-limit").length), [0, 1]);
});
