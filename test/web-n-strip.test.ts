import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, flush, shellOf } from "./helpers/n-env.ts";
import { find, textOf, type El } from "./helpers/vnode.ts";

// 新しい入口の会話の上の 1 段（docs/plan/web-ui-home.md §3.1・§3.4・§4.6 の N5）: 形（src/web/static/n-strip.js の stripView）・部品（n-conv.js の Strip）・配線（n-run.js。札で会話を替える・会話のタブの押し直しで右腕）。
// 配線は本物のデータ層と偽の通信の上で動かし、出た要求と描いた props を見る。ID・題は作り物
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const { stripView } = (await load("n-strip.js")) as { stripView(input: Obj): Obj[] };
const { createApp } = (await load("n-run.js")) as { createApp(env: Obj): Obj };

const topic = (id: string, o: Obj = {}): Obj => ({ id: "ch:" + id, title: "題 " + id, group: "general", place: { dir: null }, persona: null, mark: null, turn: null, state: "active", last: null, queued: false, stopped: false, ...o });
const TOPICS = [
  topic("5", { mark: "turn", turn: { kind: "permission", since: "2026-12-01T00:00:00.000Z" } }),
  topic("6", { mark: "turn", turn: { kind: "failed", since: "2026-12-01T00:00:00.000Z" } }),
  topic("7", { mark: "running" }),
  topic("8", { last: { id: 20, at: "2026-12-01T00:00:00.000Z", kind: "agent" } }),
  topic("9"),
];
const HAND = { id: "ch:900", title: "しのえもん", turn: null, last: null };
const topicsOf = (o: Obj = {}): Obj => ({ turns: 0, turnIds: [], groups: [], topics: TOPICS, rightHands: [HAND], pins: [], pinMax: 4, handPins: [], cc: { enabled: false, stale: false, unreadable: false }, ...o });
const row = (items: Obj[]): string[] => items.map((i) => `${i.kind} ${i.id} ${i.mark}${i.current ? " now" : ""}`);

// ===== 形 =====

test("n-strip: 右腕 → 留めた順（最大 4 はサーバー。ここでは切らない）。印は話題のタブと同じ（番・止まった番・動いている・未読）", () => {
  const v = stripView({ topics: topicsOf({ pins: ["8", "5", "7", "6"] }), seen: {}, running: [], open: null, title: "会話" });
  assert.deepEqual(row(v), ["hand 900 idle now", "pin 8 unread", "pin 5 turn", "pin 7 run", "pin 6 stop"]);
  assert.deepEqual(v.map((i) => i.label), ["しのえもん · いつでも話せる", "題 8 · 未読", "題 5 · あなたの番 · 許可", "題 7 · 動いている", "題 6 · あなたの番 · 失敗"]);
  // 読んだ話題は待機
  assert.equal(stripView({ topics: topicsOf({ pins: ["8"] }), seen: { "8": 20 }, running: [], open: null })[1]!.mark, "idle");
  // 留めていない: 右腕だけ。右腕も無ければ空
  assert.deepEqual(row(stripView({ topics: topicsOf(), seen: {}, running: [], open: null })), ["hand 900 idle now"]);
  assert.deepEqual(stripView({ topics: topicsOf({ rightHands: [] }), seen: {}, running: [], open: null }), []);
  assert.deepEqual(stripView({ topics: null, seen: {}, running: [], open: null }), []);
});

test("n-strip: 利用枠待ち（#483）の話題・右腕は印 limit と「利用枠待ち · HH:MM ごろ」（話題のタブと同じ）", () => {
  const limited = { until: "2026-12-01T06:00:00.000Z" };
  const v = stripView({ topics: topicsOf({ topics: [...TOPICS, topic("10", { limited })], rightHands: [{ ...HAND, limited }], pins: ["10"] }), seen: {}, running: [], open: null, zone: "Asia/Tokyo" });
  assert.deepEqual(row(v), ["hand 900 limit now", "pin 10 limit"]);
  assert.deepEqual(v.map((i) => i.label), ["しのえもん · 利用枠待ち · 15:00 ごろ", "題 10 · 利用枠待ち · 15:00 ごろ"]);
});

test("n-strip: 開いている話題が留めた物なら札が now、留めていなければ最後に仮の 1 つ（一覧に無ければ会話の題）。右腕の動いているは実行中のターン", () => {
  assert.deepEqual(row(stripView({ topics: topicsOf({ pins: ["5", "7"] }), seen: {}, running: [], open: "7" })), ["hand 900 idle", "pin 5 turn", "pin 7 run now"]);
  assert.deepEqual(row(stripView({ topics: topicsOf({ pins: ["5"] }), seen: {}, running: [], open: "9" })), ["hand 900 idle", "pin 5 turn", "temp 9 idle now"]);
  const gone = stripView({ topics: topicsOf(), seen: {}, running: [], open: "77", title: "#tasks" });
  assert.deepEqual([row(gone).at(-1), gone.at(-1)!.title], ["temp 77 idle now", "#tasks"]);
  // 右腕を開いている（経路に id が在る）時も右腕が now
  assert.deepEqual(row(stripView({ topics: topicsOf(), seen: {}, running: [{ channelId: "900" }], open: "900" })), ["hand 900 run now"]);
});

test("n-strip: 一覧に無い留めた話題も札を出す。題は開いていれば会話の題、ほかは「会話」。開いていても仮の 1 つは足さない", () => {
  const v = stripView({ topics: topicsOf({ pins: ["404", "5", "405"] }), seen: {}, running: [], open: "404", title: "古い話題" });
  assert.deepEqual(row(v), ["hand 900 idle", "pin 404 idle now", "pin 5 turn", "pin 405 idle"]);
  assert.deepEqual(v.map((i) => i.title), ["しのえもん", "古い話題", "題 5", "会話"]);
  assert.equal(v[1]!.label, "古い話題 · 待機");
});

// ===== 部品 =====

test("n-conv Strip: 頭のすぐ下に nav。札は aria-current・読み上げの字・右腕は待機の輪を出さない。押すと on.open(チャンネル)", () => {
  const opened: string[] = [];
  const strip = stripView({ topics: topicsOf({ pins: ["5", "9"] }), seen: {}, running: [], open: "5" });
  for (const state of ["ready", "wait", "missing"]) {
    const talk = { state, id: "5", title: "題 5", rows: [], strip };
    const t = shellOf({ route: { kind: "tab", tab: "talk", id: "5" }, base: { kind: "tab", tab: "talk", id: "5" }, talk, on: { open: (id: string) => opened.push(id) } });
    const nav = find(t, "n-strip")[0] as El;
    assert.equal(nav.props["aria-label"], "右腕と留めた話題", state);
    const chips = find(nav, "n-strip-chip");
    assert.deepEqual(chips.map((c) => [textOf(c), c.props["aria-current"] ?? null]), [["しのえもん", null], ["題 5", "true"], ["題 9", null]], state);
    assert.deepEqual([find(chips[0] as El, "n-tp-mk").length, find(chips[2] as El, "n-tp-mk").length], [0, 1], state);
    (chips[0]?.props.onClick as () => void)();
  }
  assert.deepEqual(opened, ["900", "900", "900"]);
  // 項目が無ければ出さない
  assert.equal(find(shellOf({ route: { kind: "tab", tab: "talk", id: null }, base: { kind: "tab", tab: "talk", id: null }, talk: { state: "wait", id: null, strip: [] } }), "n-strip").length, 0);
});

// ===== 配線 =====

function boot(hash: string, topics: Obj = topicsOf({ pins: ["5", "7"] })) {
  const f = fakeEnv({ hash });
  f.http.routes.set("/api/topics", () => ({ status: 200, body: topics }));
  for (const id of ["5", "7", "9", "900"]) {
    f.http.routes.set(`/api/channels/${id}/turns`, () => ({ status: 200, body: { turns: [{ id: 10, at: "2026-12-01T00:00:00.000Z", kind: "owner", source: "web", text: "a" }], hasMore: false, channel: { id, kind: id === "900" ? "inbox" : "session", title: "題 " + id, state: "active", link: "x", project: null, projectDir: null } } }));
  }
  const app = createApp(f.env);
  app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  return { ...f, app, last };
}

test("n-run: 会話の面に 1 段を渡し、札を押すと会話が替わって履歴に積む（今の札は何もしない）。今の札が替わった時だけ 1 段を送る", async () => {
  const t = boot("");
  await flush();
  assert.deepEqual(row(t.last().talk.strip), ["hand 900 idle now", "pin 5 turn", "pin 7 run"]);
  const sent = t.page.stripTos;
  assert.equal(sent >= 1, true);
  t.last().on.open("900");
  assert.equal(t.nav.pushes.length, 0);
  t.last().on.open("7");
  await flush();
  assert.deepEqual(t.nav.pushes.at(-1), { mark: null, hash: "#/ch/7" });
  assert.deepEqual(row(t.last().talk.strip), ["hand 900 idle", "pin 5 turn", "pin 7 run now"]);
  assert.equal(t.page.stripTos, sent + 1);
  // 同じ札のまま描き直しても送らない
  t.app.resized();
  assert.equal(t.page.stripTos, sent + 1);
  // 留めていない話題を開くと最後に仮の 1 つ
  t.last().on.open("9");
  await flush();
  assert.deepEqual(row(t.last().talk.strip).at(-1), "temp 9 idle now");
});

test("n-run: 会話のタブの押し直しで右腕へ（履歴に積む）。右腕を開いている・ほかのタブからは押し直しにならない", async () => {
  const t = boot("#/ch/7");
  await flush();
  t.last().on.tab("talk");
  await flush();
  assert.deepEqual(t.nav.pushes.at(-1), { mark: null, hash: "#/ch/900" });
  assert.equal(t.last().talk.id, "900");
  const pushes = t.nav.pushes.length;
  t.last().on.tab("talk");
  assert.equal(t.nav.pushes.length, pushes);
  // 話題のタブから会話のタブへは、最後に開いていた会話（右腕へは替えない）
  t.last().on.open("5");
  await flush();
  t.last().on.tab("topics");
  await flush();
  t.last().on.tab("talk");
  await flush();
  assert.equal(t.last().talk.id, "5");
});
