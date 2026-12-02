import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, flush, shellOf } from "./helpers/n-env.ts";
import { expand, find, textOf, type El, type Tree } from "./helpers/vnode.ts";

// 新しい入口の取り込み（docs/plan/web-ui-home.md §4.6 の N2d）: 経路（n-route.js）・形とつなぎ（n-take.js）・中身（n-takeover.js）・行の行き先（n-topic.js・n-turn.js）・配線（n-run.js）。
// 配線は本物のデータ層と偽の通信の上で動かし、出た要求と描いた props を見る。ID・題は作り物
type Obj = Record<string, any>;
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const R = await load("n-route.js");
const K = await load("n-take.js");
const { Take, TakeFoot } = (await load("n-takeover.js")) as { Take(props: Obj): unknown; TakeFoot(props: Obj): unknown };
const { topicsView } = (await load("n-topic.js")) as { topicsView(input: Obj): Obj };
const { turnView } = (await load("n-turn.js")) as { turnView(input: Obj): Obj };
const { createApp } = (await load("n-run.js")) as { createApp(env: Obj): Obj };

const SID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const CHECK = "/api/cc/sessions/" + SID + "/takeover";
const group = (key: string, name: string, kind: string): Obj => ({ key, kind, name, turns: 0, running: 0, open: 0, done: 0, hasTopics: false });
const ROW = { id: "cc:" + SID, origin: "cc", sessionId: SID, title: "家計簿の直し", group: "p:kakeibo", place: { dir: "kakeibo" }, mark: null, state: "open", activityAt: "2026-11-28T05:04:00.000Z", last: null };
const TOPICS = { turns: 0, turnIds: [], groups: [group("p:kakeibo", "kakeibo", "project")], topics: [ROW], rightHands: [], pins: [], pinMax: 4, cc: { enabled: true, stale: false, unreadable: false } };
const READY = { takeable: true, state: "idle", reason: null, text: null, title: "家計簿の直し", project: "kakeibo", activityAt: "2026-11-28T05:04:00.000Z", rcUrl: "https://claude.ai/code/abc", last: null };

// ===== 経路 =====

test("n-route: #/cc/<uuid> は取り込みの押して入る画面。形の違う id は legacy。下のタブは話題", () => {
  assert.deepEqual(R.parseRoute("#/cc/" + SID), { kind: "push", name: "take", id: SID });
  for (const bad of ["#/cc/abc", "#/cc/" + SID + "/x", "#/cc", "#/cc/"]) assert.deepEqual(R.parseRoute(bad), { kind: "legacy" }, bad);
  assert.equal(R.hashOf({ kind: "push", name: "take", id: SID }), "#/cc/" + SID);
  assert.equal(R.hashOf({ kind: "push", name: "take", id: "abc" }), "");
  assert.deepEqual(R.baseOf({ kind: "push", name: "take", id: SID }, null), { kind: "tab", tab: "topics", id: null });
  assert.equal(R.PUSH_TITLE.take, "取り込み");
  assert.equal(R.takeHref(SID), "#/cc/" + SID);
  assert.equal(R.takeHref("not a uuid"), R.oldHref("#/cc/not%20a%20uuid"));
});

test("n-topic・n-turn: cc: の行の行き先はこの入口の取り込み", () => {
  const v = topicsView({ topics: TOPICS, seen: {}, done: null, open: null, q: "", others: false, current: null, running: [], zone: "UTC", now: Date.parse("2026-11-28T06:00:00Z") });
  const rows = v.groups.flatMap((g: Obj) => g.rows);
  assert.equal(rows.find((r: Obj) => r.key === "cc:" + SID).href, "#/cc/" + SID);
  const turn = turnView({ topics: { ...TOPICS, turnIds: ["cc:" + SID], topics: [{ ...ROW, mark: "turn", turn: { kind: "permission" } }] }, seen: {}, zone: "UTC", now: Date.parse("2026-11-28T06:00:00Z") });
  const hrefs = JSON.stringify(turn);
  assert.match(hrefs, new RegExp("#/cc/" + SID));
  assert.doesNotMatch(hrefs, /"\/#\/cc\//);
});

// ===== 形 =====

const raw = (o: Obj = {}): Obj => ({ title: "家計簿の直し", place: "kakeibo", rowState: "idle", activity: "11/28(土) 14:04", check: READY, checking: false, failed: false, phase: "idle", error: null, ask: "", pane: true, old: "/static/v3.html#/cc/" + SID, ...o });

test("n-take: 形は今の殻の札と同じ決まり（読んでいる・取り込める・断り・読めない・進めている・結果が分からない・確かめ）", () => {
  const ready = K.takeView(raw());
  assert.deepEqual([ready.kind, ready.lead, ready.note, ready.take.disabled, ready.confirm, ready.recheck], ["ready", K.TAKE_TEXT.lead, null, false, null, false]);
  assert.equal(ready.rcUrl, "https://claude.ai/code/abc");
  assert.deepEqual(ready.when, { label: "最後の活動", text: "11/28(土) 14:04" });
  assert.equal(K.takeView(raw({ check: { ...READY, rcUrl: "https://evil.example/" } })).rcUrl, null);
  assert.equal(K.takeView(raw({ check: { ...READY, state: "ended" } })).lead, K.TAKE_TEXT.leadEnded);
  const checking = K.takeView(raw({ check: null }));
  assert.deepEqual([checking.kind, checking.note.text, checking.take.disabled], ["checking", K.TAKE_TEXT.checking, true]);
  const busy = K.takeView(raw({ check: { ...READY, takeable: false, reason: "busy", text: "実行中のターンがあります" } }));
  assert.deepEqual([busy.kind, busy.note.text, busy.take.reason, busy.recheck], ["busy", "実行中のターンがあります", "実行中のターンがあります", false]);
  const failed = K.takeView(raw({ check: null, failed: true }));
  assert.deepEqual([failed.kind, failed.note.tone, failed.note.text, failed.recheck], ["blocked", "error", K.TAKE_TEXT.checkFailed, true]);
  const err = K.takeView(raw({ error: "取り込めませんでした。" }));
  assert.deepEqual([err.note.tone, err.note.text, err.take.disabled], ["error", "取り込めませんでした。", false]);
  assert.deepEqual(K.takeView(raw({ phase: "proposing" })).take, { disabled: true, busy: true, reason: null });
  const asking = K.takeView(raw({ phase: "asking", ask: "家計簿の直し を取り込みます。" }));
  assert.deepEqual(asking.confirm, { target: "家計簿の直し", body: "家計簿の直し を取り込みます。" });
  assert.equal(asking.take.disabled, true);
  const taking = K.takeView(raw({ phase: "taking", error: "前の失敗" }));
  assert.deepEqual([taking.kind, taking.note.text, taking.take.busy, taking.confirm], ["taking", K.TAKE_TEXT.taking, true, null]);
  assert.deepEqual(taking.old, { href: "/static/v3.html#/cc/" + SID, disabled: true, reason: K.TAKE_TEXT.taking });
  assert.deepEqual(ready.old, { href: "/static/v3.html#/cc/" + SID, disabled: false, reason: null });
  assert.equal(K.takeView(raw({ pane: false })).old, null);
  const lost = K.takeView(raw({ phase: "lost" }));
  assert.deepEqual([lost.kind, lost.note.tone, lost.recheck], ["lost", "error", true]);
});

test("n-take: 行の状態は cc: の行だけ（チャンネルの行・無い時は null）", () => {
  assert.equal(K.rowStateOf(ROW), "idle");
  assert.equal(K.rowStateOf({ ...ROW, mark: "running" }), "running");
  assert.equal(K.rowStateOf({ ...ROW, mark: "turn" }), "waiting");
  assert.equal(K.rowStateOf({ ...ROW, id: "ch:5", mark: "running" }), null);
  assert.equal(K.rowStateOf(null), null);
});

test("n-take: 失敗の字は 応答の text → /setup 前 → 決めた字。場所の字は今の殻の placeText と同じ", () => {
  assert.equal(K.failureText({ status: 409, code: "busy", data: { error: "busy", text: "今は取り込めません（実行中）" } }), "今は取り込めません（実行中）");
  assert.equal(K.failureText({ status: 409, code: "not_set_up", data: { error: "not_set_up" } }), K.NOT_SET_UP_TEXT);
  assert.equal(K.failureText({ status: 0, code: null, data: null }), K.FALLBACK_TEXT);
  assert.equal(K.takePlace(ROW, null), "kakeibo");
  assert.equal(K.takePlace({ group: "general", place: { dir: "/x" } }, null), "General");
  assert.equal(K.takePlace({ group: "other", cwdLabel: "~/tmp" }, null), "ほかの場所（~/tmp）");
  assert.equal(K.takePlace(null, READY), "kakeibo");
  assert.equal(K.activityText("2026-11-28T05:04:00.000Z", "Asia/Tokyo"), "11/28(土) 14:04");
});

// ===== 中身 =====

const click = (el: El | undefined): void => (el!.props.onClick as () => void)();

test("n-takeover: 札・下の文・確かめの 1 枚・リンクを描き、押すと口を呼ぶ。下の［取り込む］は押せない間 disabled", () => {
  const calls: string[] = [];
  const on = { take: () => calls.push("take"), ok: () => calls.push("ok"), no: () => calls.push("no"), recheck: () => calls.push("recheck") };
  const ready = K.takeView(raw());
  const tree = shellOf({ route: { kind: "push", name: "take", id: SID }, base: { kind: "tab", tab: "topics", id: null }, take: ready, on: { takeGo: on.take, takeOk: on.ok, takeNo: on.no, takeRecheck: on.recheck } });
  assert.equal(textOf(find(tree, "n-view-title").at(-1) as Tree), "取り込み");
  assert.match(textOf(find(tree, "n-take")), /家計簿の直し.*場所kakeibo.*状態待機.*最後の活動11\/28/);
  const links = find(tree, "n-take-link") as El[];
  assert.deepEqual(links.map((l) => l.props.href), ["/static/v3.html#/cc/" + SID, "https://claude.ai/code/abc"]);
  const go = find(tree, "n-new-go")[0] as El;
  assert.equal(go.props.disabled, false);
  click(go);
  assert.deepEqual(calls, ["take"]);

  const asking = expand(Take({ view: K.takeView(raw({ phase: "asking", ask: "本当に?" })), on }));
  assert.match(textOf(find(asking, "n-card-strong")), /取り込みますか.*家計簿の直し.*本当に\?/);
  const btns = find(asking, "n-card-btn") as El[];
  click(btns[0]);
  click(btns[1]);
  assert.deepEqual(calls, ["take", "ok", "no"]);
  const foot = expand(TakeFoot({ view: K.takeView(raw({ phase: "asking" })), on }));
  assert.equal((find(foot, "n-new-go")[0] as El).props.disabled, true);

  const failed = expand(Take({ view: K.takeView(raw({ check: null, failed: true })), on }));
  assert.equal(textOf(find(failed, "n-new-err")), K.TAKE_TEXT.checkFailed);
  click(find(failed, "n-card-btn")[0] as El);
  assert.equal(calls.at(-1), "recheck");
  const busyLink = find(expand(Take({ view: K.takeView(raw({ phase: "taking" })), on })), "n-take-link")[0] as El;
  assert.deepEqual([busyLink.props.href, busyLink.props["aria-disabled"]], [undefined, "true"]);
  const taking = expand(TakeFoot({ view: K.takeView(raw({ phase: "taking" })), on }));
  assert.equal(textOf(find(taking, "n-new-go")), K.TAKE_TEXT.taking);
});

// ===== 配線 =====

function boot(hash: string, o: { mark?: { n: number; under?: unknown } | null; topics?: Obj; check?: Obj } = {}) {
  const f = fakeEnv({ hash, mark: o.mark ?? null });
  f.http.routes.set("/api/topics", { status: 200, body: o.topics ?? TOPICS });
  f.http.routes.set(CHECK, (_p: string, body: unknown) => (body === null ? { status: 200, body: o.check ?? READY } : { status: 201, body: { id: 5, text: "家計簿の直し を取り込みます。" } }));
  f.http.routes.set("/api/cc/takeovers/5/confirm", { status: 200, body: { ok: true, id: "ch:77", text: "取り込みました" } });
  f.http.routes.set("/api/cc/takeovers/5/cancel", { status: 200, body: { ok: true } });
  const app = createApp(f.env);
  app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  const posts = () => f.http.calls.filter((c) => c.method === "POST").map((c) => c.path);
  return { ...f, app, last, posts };
}

const UNDER = { n: 1, under: { kind: "tab", tab: "topics", id: null } };

/** 話題のタブから cc: の行（#/cc/<id> のリンク）を押した */
async function fromTopics() {
  const t = boot("#/topics");
  await flush();
  t.nav.type("#/cc/" + SID);
  t.app.routeChanged();
  await flush();
  return t;
}

test("n-run: #/cc/<id> を開くと判定を読み、［取り込む］→ 確かめ →［取り込む］で進め、出来た話題の会話に置き換えて開く", async () => {
  const t = boot("#/cc/" + SID, { mark: UNDER });
  await flush();
  assert.equal(t.http.gets(CHECK), 1);
  let v = t.last().take;
  assert.deepEqual([v.kind, v.title, v.place, v.take.disabled], ["ready", "家計簿の直し", "kakeibo", false]);
  assert.equal(t.last().base.tab, "topics");
  t.last().on.takeGo();
  assert.equal(t.last().take.take.busy, true, "約束が返るまで押せない");
  await flush();
  v = t.last().take;
  assert.deepEqual(v.confirm, { target: "家計簿の直し", body: "家計簿の直し を取り込みます。" });
  assert.equal(t.log.at(-1), "focusPushSel " + K.TAKE_NO, "確かめが出たら［やめる］へ");
  assert.equal(v.take.disabled, true);
  t.last().on.takeOk();
  assert.equal(t.last().take.kind, "taking");
  await flush();
  assert.deepEqual(t.posts(), [CHECK, "/api/cc/takeovers/5/confirm"]);
  assert.deepEqual(t.nav.replaces.at(-1), { mark: null, hash: "#/ch/77" });
  await t.clock.advance(1000);
  assert.deepEqual(t.last().base, { kind: "tab", tab: "talk", id: "77" });
  assert.equal(t.last().take, null);
});

test("n-run: 確かめの［やめる］と、確かめの途中で画面を離れると cancel を送る", async () => {
  const t = await fromTopics();
  assert.equal(t.last().route.name, "take");
  t.last().on.takeGo();
  await flush();
  t.last().on.takeNo();
  await flush();
  assert.equal(t.last().take.confirm, null);
  assert.equal(t.last().take.take.disabled, false);
  assert.deepEqual(t.posts(), [CHECK, "/api/cc/takeovers/5/cancel"]);
  t.last().on.takeGo();
  await flush();
  t.last().on.back();
  t.app.routeChanged();
  await flush();
  assert.deepEqual(t.posts(), [CHECK, "/api/cc/takeovers/5/cancel", CHECK, "/api/cc/takeovers/5/cancel"]);
});

test("n-run: 断り（409）は応答の字を画面に残して判定を読み直す。/setup 前は決めた字。確かめの 409 も画面の字", async () => {
  const t = boot("#/cc/" + SID);
  await flush();
  t.http.routes.set(CHECK, (_p: string, body: unknown) => (body === null ? { status: 200, body: READY } : { status: 409, body: { error: "not_set_up" } }));
  t.last().on.takeGo();
  await flush();
  assert.deepEqual([t.last().take.note.tone, t.last().take.note.text], ["error", K.NOT_SET_UP_TEXT]);
  assert.equal(t.http.gets(CHECK), 2, "断られた後に読み直す");
  t.http.routes.set(CHECK, (_p: string, body: unknown) => (body === null ? { status: 200, body: READY } : { status: 201, body: { id: 5, text: "" } }));
  t.http.routes.set("/api/cc/takeovers/5/confirm", { status: 409, body: { error: "not_exited", text: "端末の Claude Code が終わりませんでした。" } });
  t.last().on.takeGo();
  await flush();
  t.last().on.takeOk();
  await flush();
  assert.deepEqual([t.last().take.kind, t.last().take.note.text], ["ready", "端末の Claude Code が終わりませんでした。"]);
});

test("n-run: 結果が分からない時は決めた間で読み直し、済んでいれば会話を開く。離れている間に済んだら話題のタブに 1 行", async () => {
  const t = boot("#/cc/" + SID, { mark: UNDER });
  await flush();
  t.http.routes.set("/api/cc/takeovers/5/confirm", "throw");
  t.last().on.takeGo();
  await flush();
  t.last().on.takeOk();
  await flush();
  assert.equal(t.last().take.kind, "lost");
  assert.deepEqual(t.clock.app.sets.filter((j) => K.LOST_RECHECK_MS.includes(j.ms)).map((j) => j.ms), [1500, 5000, 15000]);
  t.http.routes.set(CHECK, { status: 200, body: { ...READY, takeable: false, reason: "in_progress", last: { takeover: 5, state: "done", id: "ch:88" } } });
  await t.clock.advance(1500);
  assert.deepEqual(t.nav.replaces.at(-1), { mark: null, hash: "#/ch/88" });

  // 離れている間に済んだ
  const u = await fromTopics();
  u.http.routes.set("/api/cc/takeovers/5/confirm", "throw");
  u.last().on.takeGo();
  await flush();
  u.last().on.takeOk();
  await flush();
  u.last().on.back();
  u.app.routeChanged();
  await u.clock.advance(1000);
  u.http.routes.set(CHECK, { status: 200, body: { ...READY, last: { takeover: 5, state: "done", id: "ch:88" } } });
  await u.clock.advance(1500);
  assert.equal(u.nav.replaces.filter((r) => r.hash === "#/ch/88").length, 0);
  assert.equal(u.last().topics.startNote, "「家計簿の直し」を取り込みました");
});

test("n-run: 進めた応答の行き先が ch:<数字> でなければ、済んだ字を画面に 1 行出して判定を読み直す（確かめています で止まらない）", async () => {
  const t = boot("#/cc/" + SID, { mark: UNDER });
  await flush();
  t.http.routes.set("/api/cc/takeovers/5/confirm", { status: 200, body: { ok: true, id: "x:1", text: "" } });
  t.last().on.takeGo();
  await flush();
  t.last().on.takeOk();
  await flush();
  const v = t.last().take;
  assert.deepEqual([v.kind, v.note.tone, v.note.text], ["ready", "error", "「家計簿の直し」を取り込みました"]);
  assert.equal(t.http.gets(CHECK), 2);
  assert.equal(t.last().route.name, "take");
});

test("n-run: 「端末を見る」は行が在るか、判定の state が idle・running・waiting の時だけ", async () => {
  const t = boot("#/cc/" + SID);
  await flush();
  assert.notEqual(t.last().take.old, null);
  const noRow = { ...TOPICS, topics: [] };
  const ended = boot("#/cc/" + SID, { topics: noRow, check: { ...READY, state: "ended" } });
  await flush();
  assert.equal(ended.last().take.old, null);
  const idle = boot("#/cc/" + SID, { topics: noRow });
  await flush();
  assert.notEqual(idle.last().take.old, null);
});
