import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, flush, shellOf } from "./helpers/n-env.ts";
import { expand, find, textOf, type El } from "./helpers/vnode.ts";

// 新しい入口の `⋯` の 留める・場所を替える（docs/plan/web-ui-home.md §2.1・§3.1・§4.6 の N2c）: 形（src/web/static/n-place.js）・中身（n-ops.js の Place）・配線（n-run.js）。
// 配線は本物のデータ層と偽の通信の上で動かし、出た要求と描いた props を見る。ID・題は作り物
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const P = await load("n-place.js");
const { Place } = (await load("n-ops.js")) as { Place(props: Obj): unknown };
const { createApp } = (await load("n-run.js")) as { createApp(env: Obj): Obj };

const group = (key: string, name: string, kind: string): Obj => ({ key, kind, name, turns: 0, running: 0, open: 0, done: 0, hasTopics: true });
const GROUPS = [group("p:kakeibo", "kakeibo", "project"), group("p:blog", "blog", "project"), group("general", "General", "general"), group("other", "ほかの場所", "other")];
const topic = (o: Obj = {}): Obj => ({ id: "ch:5", title: "月ごとの集計", group: "p:kakeibo", place: { dir: "kakeibo" }, persona: null, mark: null, turn: null, state: "active", movable: true, ...o });
const topicsOf = (o: Obj = {}, t: Obj[] = [topic()]): Obj => ({ turns: 0, turnIds: [], groups: GROUPS, topics: t, rightHands: [{ id: "ch:900", title: "右腕", turn: null, last: null }], pins: [], pinMax: 4, handPins: [], cc: { enabled: true, stale: false, unreadable: false }, ...o });
const items = (o: Obj = {}): string[] =>
  P.moreItems({ id: "5", hand: false, topics: topicsOf(), pending: {}, ...o }).map((i: Obj) => `${i.key} ${i.label}${i.off ? " off" : ""}${i.why ? " " + i.why : ""}`);

// ===== 形（n-place.js） =====

test("n-place: 一覧の行は 留める・場所を替える・この話題・設定。上限で押せず「ピン留めは N つまで」、留めていれば外す（上限でも押せる）", () => {
  assert.deepEqual(items(), ["pin ピン留めする", "place 場所を替える", "topic この話題", "look 設定"]);
  const full = topicsOf({ pins: ["1", "2", "3", "4"] });
  assert.deepEqual(items({ topics: full }).slice(0, 1), ["pin ピン留めする off ピン留めは 4 つまで"]);
  assert.deepEqual(items({ topics: topicsOf({ pins: ["1", "2", "3", "5"] }) }).slice(0, 1), ["pin ピン留めを外す"]);
  // 送っている最中は押せない（理由は出さない）
  assert.deepEqual(items({ pending: { "pin:5": true } }).slice(0, 1), ["pin ピン留めする off"]);
  // 完了の話題・ピンの口が無い（pinMax 0）は留める行が無い
  assert.deepEqual(items({ topics: topicsOf({}, [topic({ state: "done" })]) })[0], "place 場所を替える");
  assert.deepEqual(items({ topics: topicsOf({ pinMax: 0 }) })[0], "place 場所を替える");
  // 変えられない話題は理由の字
  assert.deepEqual(items({ topics: topicsOf({}, [topic({ movable: { reason: "担当が作業中です" } })]) })[1], "place 場所を替える off 担当が作業中です");
  // 右腕・一覧に無い会話は この話題・設定 だけ
  assert.deepEqual(items({ hand: true }), ["topic この話題", "look 設定"]);
  assert.deepEqual(items({ id: "77" }), ["topic この話題", "look 設定"]);
});

test("n-place: 失敗の字は今の画面と同じ（留める: 上限・引けない・つながらない／場所: PLACE_ERRORS・つながらない・ほか）。401 は null", () => {
  assert.equal(P.pinNote({ status: 409, code: "pin_limit", data: { max: 3 } }, 4), "ピン留めは 3 つまで");
  assert.equal(P.pinNote({ status: 409, code: "pin_limit", data: null }, 4), "ピン留めは 4 つまで");
  assert.equal(P.pinNote({ status: 404, code: "not_found" }, 4), "この話題はピン留めできません");
  assert.equal(P.pinNote({ status: 0 }, 4), "サーバーにつながりません");
  assert.equal(P.pinNote({ status: 500 }, 4), "操作に失敗しました。もう一度試してください");
  assert.equal(P.pinNote({ status: 401 }, 4), null);
  assert.equal(P.placeNote({ status: 409, code: "busy" }), "担当が作業中です。終わってから変えてください");
  assert.equal(P.placeNote({ status: 409, code: "same_place" }), "もうその場所です");
  assert.match(P.placeNote({ status: 409, code: "unify_not_ready" }), /npm run unify-setup -- --print/);
  assert.equal(P.placeNote({ status: 0 }), "サーバーにつながりません");
  assert.equal(P.placeNote({ status: 500, code: "x" }), "場所を変えられませんでした。もう一度試してください");
  assert.equal(P.placeNote({ status: 401 }), null);
  assert.equal(P.placeAccepted("blog"), "場所を blog に変えています。要点をまとめるので少しかかります");
});

test("n-place: 場所の候補は General とプロジェクト。今の場所は押せず、確かめの字は今の場所の有無で替わる", () => {
  const v = P.placeView({ id: "5", topics: topicsOf(), pending: {}, ask: null, msg: null });
  assert.deepEqual([v.state, v.title, v.off, v.why, v.ask], ["ready", "月ごとの集計", false, "", null]);
  assert.deepEqual(v.places.map((x: Obj) => `${x.id} ${x.label}${x.now ? " now" : ""}${x.off ? " off" : ""}`), ["general General", "p:kakeibo kakeibo now off", "p:blog blog"]);
  const a = P.placeView({ id: "5", topics: topicsOf(), pending: {}, ask: "p:blog", msg: null });
  assert.deepEqual(a.ask, {
    key: "p:blog", title: "場所を変えますか", target: "「月ごとの集計」", ok: "変える",
    body: "場所を kakeibo から blog に変えます。ファイルは動かしません。会話の記録はこのまま残り、担当には要点を引き継ぎます。あとで戻せます",
  });
  const none = P.placeView({ id: "5", topics: topicsOf({}, [topic({ group: "general", place: { dir: null } })]), pending: {}, ask: "general", msg: null });
  assert.equal(none.ask.body, "場所を なし から General に変えます。会話の記録はこのまま残り、担当には要点を引き継ぎます。場所なしには戻せません");
  assert.equal(none.places.some((x: Obj) => x.now), false);
  // 今の場所・知らない key の確かめは出さない。送っている最中・変えられない話題は全部押せない
  assert.equal(P.placeView({ id: "5", topics: topicsOf(), pending: {}, ask: "p:kakeibo", msg: null }).ask, null);
  assert.equal(P.placeView({ id: "5", topics: topicsOf(), pending: { "place:5": true }, ask: "p:blog", msg: null }).ask, null);
  const stuck = P.placeView({ id: "5", topics: topicsOf({}, [topic({ movable: { reason: "閉じる途中です" } })]), pending: {}, ask: null, msg: null });
  assert.deepEqual([stuck.off, stuck.why, stuck.places.every((x: Obj) => x.off)], [true, "閉じる途中です", true]);
  // 一覧がまだ・一覧に無い
  assert.equal(P.placeView({ id: "5", topics: null, pending: {}, ask: null, msg: null }).state, "wait");
  assert.equal(P.placeView({ id: "77", topics: topicsOf(), pending: {}, ask: null, msg: null }).state, "missing");
});

// ===== 部品（n-ops.js の Place） =====

test("n-ops Place: 題・理由・場所の行（今の場所は押せず「今の場所」）・確かめ・1 行を描き、押すと口を呼ぶ", () => {
  const calls: string[] = [];
  const on = { pick: (id: string) => calls.push("pick " + id), keep: () => calls.push("keep"), yes: (id: string) => calls.push("yes " + id) };
  const v = P.placeView({ id: "5", topics: topicsOf(), pending: {}, ask: null, msg: { kind: "ok", text: "場所を blog に変えています。要点をまとめるので少しかかります" } });
  const t = expand(Place({ view: v, on }));
  assert.equal(textOf(find(t, "n-ops-for")), "月ごとの集計");
  const btns = find(t, "n-ops-btn");
  assert.deepEqual(btns.map((b) => [textOf(b), b.props.disabled]), [["General", false], ["kakeibo", true], ["blog", false]]);
  assert.deepEqual(find(t, "n-ops-why").map((x) => textOf(x)), ["今の場所"]);
  const msg = find(t, "n-ops-msg")[0] as El;
  assert.deepEqual([textOf(msg), msg.props.role], ["場所を blog に変えています。要点をまとめるので少しかかります", "status"]);
  (btns[2]?.props.onClick as () => void)();
  const a = expand(Place({ view: P.placeView({ id: "5", topics: topicsOf(), pending: {}, ask: "p:blog", msg: null }), on }));
  const askBtns = find(find(a, "n-ops-ask")[0] as El, "n-ops-btn");
  assert.deepEqual(askBtns.map((b) => textOf(b)), ["やめる", "変える"]);
  (askBtns[0]?.props.onClick as () => void)();
  (askBtns[1]?.props.onClick as () => void)();
  assert.deepEqual(calls, ["pick p:blog", "keep", "yes p:blog"]);
  assert.equal(textOf(find(expand(Place({ view: { state: "missing" }, on })), "n-ops-note")), "この話題は場所を変えられません");
  assert.equal(textOf(find(expand(Place({ view: null, on })), "n-ops-note")), "読み込み中");
});

test("n-shell: #/ch/<id>/place は「場所を替える」の題と中身", () => {
  const route = { kind: "push", name: "place", id: "5" };
  const base = { kind: "tab", tab: "talk", id: "5" };
  const t = shellOf({ route, base, place: P.placeView({ id: "5", topics: topicsOf(), pending: {}, ask: null, msg: null }) });
  assert.equal(textOf(find(t, "n-view-title").at(-1) as El), "場所を替える");
  assert.equal(find(t, "n-ops-btn").length, 3);
});

// ===== 配線（n-run.js） =====

function boot(hash: string, topics: Obj = topicsOf()) {
  const f = fakeEnv({ hash });
  const world = { topics };
  f.http.routes.set("/api/topics", () => ({ status: 200, body: world.topics }));
  f.http.routes.set("/api/channels/5/turns", () => ({ status: 200, body: { turns: [{ id: 10, at: "2026-12-01T00:00:00.000Z", kind: "owner", source: "web", text: "a" }], hasMore: false, channel: { id: "5", kind: "session", title: "月ごとの集計", state: "active", link: "https://discord.com/channels/1/5", project: null, projectDir: null } } }));
  const app = createApp(f.env);
  app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  // 既読の POST は数えない
  const posts = () => f.http.calls.filter((c) => c.method === "POST" && !c.path.endsWith("/read")).map((c) => [c.path, c.body]);
  return { ...f, app, last, posts, world };
}

test("n-run: 一覧の「ピン留めする」でその場で POST（先に手元の pins が替わり、一覧の行は「外す」に）。押せない行は送らない", async () => {
  const t = boot("#/ch/5");
  await flush();
  t.http.routes.set("/api/topics/ch:5/pin", { status: 200, body: { pins: ["5"], pinMax: 4, handPins: [] } });
  t.last().on.more();
  t.last().on.moreGo("pin");
  assert.equal(t.last().talk.more.open, false);
  assert.deepEqual(t.posts(), [["/api/topics/ch:5/pin", { on: true }]]);
  await flush();
  t.last().on.more();
  assert.equal(t.last().talk.more.items[0].label, "ピン留めを外す");
  // 上限の時（ほかの 4 つを留めている）は押せない行なので送らない
  const u = boot("#/ch/5", topicsOf({ pins: ["1", "2", "3", "4"] }));
  await flush();
  u.last().on.more();
  u.last().on.moreGo("pin");
  assert.deepEqual(u.posts(), []);
  assert.equal(u.last().talk.more.open, true);
});

test("n-run: 留めるが 409 pin_limit なら手元を戻し、入力欄の上に「ピン留めは N つまで」", async () => {
  const t = boot("#/ch/5");
  await flush();
  t.http.routes.set("/api/topics/ch:5/pin", { status: 409, body: { error: "pin_limit", max: 4 } });
  t.last().on.more();
  t.last().on.moreGo("pin");
  await flush();
  assert.equal(t.last().talk.compose.note, "ピン留めは 4 つまで");
  assert.deepEqual(t.store.get().topics.pins, []);
});

test("n-run: 一覧の「場所を替える」で #/ch/<id>/place を積み、場所を押すと確かめ、［変える］で POST、受け付けたら 1 行。だめなら理由", async () => {
  const t = boot("#/ch/5");
  await flush();
  t.last().on.more();
  t.last().on.moreGo("place");
  assert.deepEqual(t.nav.pushes.at(-1), { mark: { n: 1, under: { kind: "tab", tab: "talk", id: "5" } }, hash: "#/ch/5/place" });
  assert.equal(t.last().place.state, "ready");
  // 今の場所は押せない
  t.last().on.placePick("p:kakeibo");
  assert.equal(t.last().place.ask, null);
  t.last().on.placePick("p:blog");
  assert.equal(t.last().place.ask.key, "p:blog");
  assert.equal(t.log.at(-1), "focusPushSel .n-ops-ask .n-ops-btn");
  t.last().on.placeKeep();
  assert.equal(t.last().place.ask, null);
  assert.equal(t.log.at(-1), 'focusPushSel [data-k="p:blog"] .n-ops-btn');
  t.last().on.placeYes("p:blog");
  assert.deepEqual(t.posts(), []);
  let release: (r: { status: number; body?: unknown }) => void = () => {};
  t.http.routes.set("/api/topics/ch:5/place", () => new Promise((ok) => (release = ok)));
  t.last().on.placePick("p:blog");
  t.last().on.placeYes("p:blog");
  t.last().on.placeYes("p:blog");
  assert.deepEqual(t.posts(), [["/api/topics/ch:5/place", { place: "p:blog" }]]);
  assert.equal(t.last().place.places.every((x: Obj) => x.off), true);
  release({ status: 202, body: { accepted: true } });
  await flush();
  assert.deepEqual(t.last().place.msg, { kind: "ok", text: "場所を blog に変えています。要点をまとめるので少しかかります" });
  // だめな時
  t.http.routes.set("/api/topics/ch:5/place", { status: 409, body: { error: "busy" } });
  t.last().on.placePick("general");
  t.last().on.placeYes("general");
  await flush();
  assert.deepEqual(t.last().place.msg, { kind: "err", text: "担当が作業中です。終わってから変えてください" });
  // 画面を出ると消える
  t.last().on.back();
  t.app.routeChanged();
  await t.clock.advance(1000);
  t.last().on.more();
  t.last().on.moreGo("place");
  assert.equal(t.last().place.msg, null);
});

test("n-run: ［変える］の応答の前に戻ると、失敗の字は会話の入力欄の上に 1 行", async () => {
  const t = boot("#/ch/5");
  await flush();
  t.last().on.more();
  t.last().on.moreGo("place");
  let release: (r: { status: number; body?: unknown }) => void = () => {};
  t.http.routes.set("/api/topics/ch:5/place", () => new Promise((ok) => (release = ok)));
  t.last().on.placePick("p:blog");
  t.last().on.placeYes("p:blog");
  t.last().on.back();
  t.app.routeChanged();
  await t.clock.advance(1000);
  release({ status: 409, body: { error: "busy" } });
  await flush();
  assert.equal(t.last().place, null);
  assert.equal(t.last().talk.compose.note, "担当が作業中です。終わってから変えてください");
});

test("n-run: 右腕の会話の一覧は この話題・設定 だけ", async () => {
  const f = boot("");
  f.http.routes.set("/api/channels/900/turns", { status: 200, body: { turns: [{ id: 1, at: "2026-12-01T00:00:00.000Z", kind: "owner", source: "web", text: "a" }], hasMore: false, channel: { id: "900", kind: "inbox", name: "inbox", link: "x", project: null } } });
  await flush();
  assert.deepEqual(f.last().talk.more.items.map((i: Obj) => i.key), ["topic", "look"]);
});
