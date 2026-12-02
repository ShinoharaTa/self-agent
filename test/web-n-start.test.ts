import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, flush, shellOf } from "./helpers/n-env.ts";
import { expand, find, textOf, type El, type Tree } from "./helpers/vnode.ts";

// 新しい入口の「話題を始める」（docs/plan/web-ui-home.md §4.6 の N2b）: 形（src/web/static/n-start.js）・中身（n-new.js）・話題のタブの［話題を始める］（n-topics.js）・
// データ層のモデルの一覧（n-store.js の models）・配線（n-run.js）。配線は本物のデータ層と偽の通信の上で動かし、出た要求と描いた props を見る。ID・題は作り物
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const S = await load("n-start.js");
const { Start, StartFoot } = (await load("n-new.js")) as { Start(props: Obj): unknown; StartFoot(props: Obj): unknown };
const { Topics } = (await load("n-topics.js")) as { Topics(props: Obj): unknown };
const { topicsView } = (await load("n-topic.js")) as { topicsView(input: Obj): Obj };
const { createApp } = (await load("n-run.js")) as { createApp(env: Obj): Obj };
const { DRAFTS_KEY } = (await load("n-send.js")) as { DRAFTS_KEY: string };

const group = (key: string, name: string, kind: string): Obj => ({ key, kind, name, turns: 0, running: 0, open: 0, done: 0, hasTopics: false });
const GROUPS = [group("p:kakeibo", "kakeibo", "project"), group("p:blog", "blog", "project"), group("general", "General", "general"), group("other", "ほかの場所", "other")];
const TOPICS = { turns: 0, turnIds: [], groups: GROUPS, topics: [], rightHands: [{ id: "ch:900", title: "右腕", turn: null, last: null }], pins: [], pinMax: 4, cc: { enabled: true, stale: false, unreadable: false } };
const MODELS = {
  models: [
    { key: "opus", label: "Opus 5.5", engine: "claude" },
    { key: "sonnet", label: "Sonnet 5.5", engine: "claude" },
    { key: "haiku", label: "Haiku 4.5", engine: "claude" },
  ],
  defaultLabel: "Sonnet 5.5",
  places: { "p:kakeibo": "opus" },
};
const models = () => S.modelsOf(MODELS);

// ===== 形（n-start.js） =====

test("n-start: 場所は General が先頭でプロジェクトはサーバーの順。一覧が無ければ General だけ", () => {
  assert.deepEqual(S.startPlaces(TOPICS), [
    { id: "general", label: "General" },
    { id: "p:kakeibo", label: "kakeibo" },
    { id: "p:blog", label: "blog" },
  ]);
  for (const bad of [null, undefined, {}, { groups: 1 }]) assert.deepEqual(S.startPlaces(bad), [{ id: "general", label: "General" }], String(bad));
  // General の群が無くても General を先頭に足す
  assert.deepEqual(S.startPlaces({ groups: [group("p:a", "a", "project")] }).map((p: Obj) => p.id), ["general", "p:a"]);
});

test("n-start: 場所の 1 行は今の画面と同じ字（連携が無効・設定前・状態がまだ無い）", () => {
  const places = S.startPlaces(TOPICS);
  const on = { cc: { enabled: true, unifyReady: true } };
  assert.equal(S.startHint("general", on, places), "Discord にチャンネルができます。");
  assert.equal(S.startHint("general", { cc: { enabled: false } }, places), "Discord にチャンネルができます。Claude Code の連携が使えないので、場所なしの話題として始めます。");
  assert.equal(S.startHint("p:kakeibo", on, places), "Discord にチャンネルができます。kakeibo の中で作業します。");
  assert.equal(S.startHint("p:kakeibo", null, places), "Discord にチャンネルができます。kakeibo の中で作業します。");
  assert.equal(S.startHint("p:kakeibo", { cc: { enabled: false } }, places), "プロジェクトで始めるには Claude Code の連携が要ります。");
  assert.match(S.startHint("p:kakeibo", { cc: { enabled: true, unifyReady: false } }, places), /npm run unify-setup -- --print/);
  assert.equal(S.startHint("p:zz", on, []), "Discord にチャンネルができます。zz の中で作業します。");
});

test("n-start: モデルの一覧は一覧の順、既定は場所の既定 → 全体の既定の字に当たる行。読めなければ null", () => {
  const m = models();
  assert.deepEqual(m.models.map((x: Obj) => x.key), ["opus", "sonnet", "haiku"]);
  assert.equal(S.placeModel(m, "p:kakeibo"), "opus");
  assert.equal(S.placeModel(m, "general"), "sonnet");
  assert.equal(S.placeModel(S.modelsOf({ ...MODELS, defaultLabel: "claude-x", places: { general: "nope" } }), "general"), null);
  assert.equal(S.placeModel(null, "general"), null);
  for (const bad of [null, {}, { models: [] }, { models: [{ key: "", label: "x" }] }, { models: "x" }]) assert.equal(S.modelsOf(bad), null, JSON.stringify(bad));
});

test("n-start: 送る本文は場所と一言。モデルは場所の既定と違う時だけ。空なら null", () => {
  const m = models();
  assert.equal(S.startBody({ place: "general", text: "  \n " }, m), null);
  assert.deepEqual(S.startBody({ place: "general", text: " 調べて ", model: null }, m), { place: "general", text: "調べて" });
  assert.deepEqual(S.startBody({ place: "general", text: "a", model: "sonnet" }, m), { place: "general", text: "a" });
  assert.deepEqual(S.startBody({ place: "general", text: "a", model: "opus" }, m), { place: "general", text: "a", model: "opus" });
  assert.deepEqual(S.startBody({ place: "p:kakeibo", text: "a", model: "opus" }, m), { place: "p:kakeibo", text: "a" });
  assert.deepEqual(S.startBody({ place: "p:kakeibo", text: "a", model: "haiku" }, m), { place: "p:kakeibo", text: "a", model: "haiku" });
  // 一覧に無い key・一覧が無い時は送らない
  assert.deepEqual(S.startBody({ place: "general", text: "a", model: "zz" }, m), { place: "general", text: "a" });
  assert.deepEqual(S.startBody({ place: "general", text: "a", model: "opus" }, null), { place: "general", text: "a" });
  assert.deepEqual(S.startBody({ text: "a" }, null), { place: "general", text: "a" });
});

test("n-start: 失敗の字（code ごと・欄の印・つながらない・401 は null）", () => {
  assert.deepEqual(S.startFailure({ status: 400, code: "too_long", data: { field: "text" } }), { text: "最初の一言は 1,900 字までです", field: "text" });
  assert.deepEqual(S.startFailure({ status: 400, code: "empty" }), { text: S.START_EMPTY, field: "text" });
  assert.deepEqual(S.startFailure({ status: 400, code: "invalid_project" }), { text: "そのプロジェクトは使えません", field: null });
  assert.deepEqual(S.startFailure({ status: 400, code: "invalid_model" }), { text: "そのモデルは使えません", field: null });
  assert.deepEqual(S.startFailure({ status: 409, code: "not_set_up" }), { text: "先に Discord で /setup を実行してください", field: null });
  assert.deepEqual(S.startFailure({ status: 503, code: "bot_disconnected" }), { text: "Discord につながっていません。少し待ってからもう一度試してください", field: null });
  assert.deepEqual(S.startFailure({ status: 0, code: null }), { text: "サーバーにつながりません", field: null });
  assert.deepEqual(S.startFailure({ status: 500, code: "internal" }), { text: "始められませんでした。もう一度試してください", field: null });
  assert.deepEqual(S.startFailure(undefined), { text: "始められませんでした。もう一度試してください", field: null });
  assert.equal(S.startFailure({ status: 401, code: "unauthorized" }), null);
});

test("n-start: 画面の形（候補に無い場所は General・選ばない間は場所の既定・字数・理由・送っている間）", () => {
  const v = S.startView({ topics: TOPICS, status: null, models: models(), form: { place: "p:kakeibo", text: "", model: null, error: null, field: null }, busy: false });
  assert.equal(v.place, "p:kakeibo");
  assert.equal(v.model, "opus");
  assert.deepEqual(v.models, [
    { id: "opus", label: "Opus 5.5", note: S.PLACE_DEFAULT },
    { id: "sonnet", label: "Sonnet 5.5", note: "" },
    { id: "haiku", label: "Haiku 4.5", note: "" },
  ]);
  assert.equal(v.count, null);
  assert.equal(v.busy, false);
  // 選んだモデルは場所を替えても残り、既定の印は場所を追う
  const w = S.startView({ topics: TOPICS, status: null, models: models(), form: { place: "nope", text: "x".repeat(1901), model: "haiku", error: "e", field: "text" }, busy: true });
  assert.equal(w.place, "general");
  assert.equal(w.model, "haiku");
  assert.deepEqual(w.models.map((m: Obj) => m.note), ["", S.PLACE_DEFAULT, ""]);
  assert.deepEqual(w.count, { text: "1,901 / 1,900", over: true });
  assert.deepEqual([w.error, w.field, w.busy], ["e", "text", true]);
  // モデルの一覧が無ければモデルの段を出さない
  const n = S.startView({ topics: null, status: null, models: null, form: {} });
  assert.deepEqual([n.models, n.model, n.place, n.error], [null, null, "general", null]);
});

// ===== 中身（n-new.js）と話題のタブの［話題を始める］ =====

function press(el: El | undefined, name = "onClick", arg: unknown = {}): void {
  assert.ok(el, "要素が無い");
  const fn = el.props[name];
  assert.equal(typeof fn, "function", name);
  (fn as (a: unknown) => void)(arg);
}
const walk = (t: Tree | Tree[]): El[] => (Array.isArray(t) ? t.flatMap(walk) : typeof t === "string" ? [] : [t, ...walk(t.children)]);
const byType = (t: Tree | Tree[], type: string): El[] => walk(t).filter((e) => e.type === type);

test("n-new: 場所・最初の一言・モデルを描き、選ぶ・打つ・送ると口を呼ぶ。［始める］は送っている間 押せない", () => {
  const calls: string[] = [];
  const on = {
    place: (id: string) => calls.push(`place ${id}`),
    model: (id: string) => calls.push(`model ${id}`),
    input: (text: string) => calls.push(`input ${text}`),
    submit: () => calls.push("submit"),
  };
  const v = S.startView({ topics: TOPICS, status: null, models: models(), form: { place: "general", text: "", model: null, error: "そのプロジェクトは使えません", field: null } });
  const t = expand(Start({ view: v, on }));
  assert.deepEqual(byType(t, "legend").map(textOf), ["場所", "モデル"]);
  assert.equal(textOf(find(t, "n-new-hint")), "Discord にチャンネルができます。");
  const radios = byType(t, "input");
  assert.deepEqual(radios.map((r) => [r.props.name, r.props.value, r.props.checked]), [
    ["n-new-place", "general", true],
    ["n-new-place", "p:kakeibo", false],
    ["n-new-place", "p:blog", false],
    ["n-new-model", "opus", false],
    ["n-new-model", "sonnet", true],
    ["n-new-model", "haiku", false],
  ]);
  assert.deepEqual(find(t, "n-pick-note").map(textOf), ["この場所の既定"]);
  assert.deepEqual(find(t, "n-picks-in").map((e) => e.props.class), ["n-picks-in n-picks-2", "n-picks-in n-picks-3"]);
  press(radios[1], "onChange");
  press(radios[5], "onChange");
  // 一言は制御しない（value を渡さない）。理由は role=alert で、欄の印は field が text の時だけ
  const ta = byType(t, "textarea")[0] as El;
  assert.equal(ta.props.value, undefined);
  assert.equal(ta.props["aria-invalid"], undefined);
  assert.equal(ta.props["aria-describedby"], "n-new-err");
  assert.equal(textOf(byType(t, "label").find((l) => l.props.for === "n-new-text") as El), "最初の一言");
  press(ta, "onInput", { currentTarget: { value: "調べて" } });
  const err = find(t, "n-new-err")[0] as El;
  assert.deepEqual([err.props.role, textOf(err)], ["alert", "そのプロジェクトは使えません"]);
  // Ctrl+Enter・⌘+Enter で送る（ただの Enter・変換中は送らない）
  let prevented = 0;
  const key = (o: Obj) => press(ta, "onKeyDown", { key: "Enter", ctrlKey: false, metaKey: false, isComposing: false, keyCode: 13, preventDefault: () => prevented++, ...o });
  key({});
  key({ ctrlKey: true, isComposing: true });
  key({ metaKey: true });
  key({ ctrlKey: true });
  assert.equal(prevented, 2);
  press(byType(t, "form")[0], "onSubmit", { preventDefault: () => prevented++ });
  assert.deepEqual(calls, ["place p:kakeibo", "model haiku", "input 調べて", "submit", "submit", "submit"]);
  // ［始める］
  const go = (busy: boolean) => byType(expand(StartFoot({ view: { ...v, busy } })), "button")[0] as El;
  assert.deepEqual([go(false).props.type, go(false).props.form, go(false).props.disabled, textOf(go(false))], ["submit", "n-new-form", false, "始める"]);
  assert.deepEqual([go(true).props.disabled, textOf(go(true))], [true, "始めています"]);
  // 欄の印・字数・モデルの段の無い形・形の無い時
  const u = expand(Start({ view: S.startView({ topics: null, status: null, models: null, form: { text: "x".repeat(1801), error: S.START_EMPTY, field: "text" } }), on }));
  assert.equal((byType(u, "textarea")[0] as El).props["aria-invalid"], "true");
  assert.equal(textOf(find(u, "n-new-count")), "1,801 / 1,900");
  assert.deepEqual(byType(u, "legend").map(textOf), ["場所"]);
  assert.deepEqual(find(u, "n-pick-note"), []);
  assert.deepEqual(expand(Start({ view: null, on })), []);
});

test("n-topics: 探す欄の下に［話題を始める］があり、押すと on.start", () => {
  const calls: string[] = [];
  const v = topicsView({ topics: TOPICS, seen: {}, done: null, open: null, q: "", others: false, current: null, zone: "Asia/Tokyo", now: 0 });
  for (const view of [{ ...v, dev: false }, null]) {
    const t = expand(Topics({ view, on: { start: () => calls.push("start") } }));
    const b = find(t, "n-tp-start")[0] as El;
    assert.equal(textOf(b), "話題を始める");
    press(b);
  }
  assert.deepEqual(calls, ["start", "start"]);
});

test("n-shell: #/new は話題を始めるの中身と下の［始める］。形が無ければ準備中の字", () => {
  const route = { kind: "push", name: "new", id: null };
  const base = { kind: "tab", tab: "topics", id: null };
  const start = S.startView({ topics: TOPICS, status: null, models: null, form: {} });
  const t = shellOf({ route, base, start });
  assert.equal(textOf(find(t, "n-view-title").at(-1) as El), "話題を始める");
  assert.equal(find(t, "n-new").length, 1);
  assert.equal(textOf(find(t, "n-new-go")), "始める");
  const none = shellOf({ route, base, start: null });
  assert.deepEqual(find(none, "n-new"), []);
  assert.deepEqual(find(none, "n-new-foot"), []);
  assert.equal(textOf(find(none, "n-soon-text")), "この画面は準備中です。");
});

// ===== 配線（n-run.js） =====

function boot(hash: string, o: { mark?: { n: number; under?: unknown } | null; models?: { status: number; body?: unknown } } = {}) {
  const f = fakeEnv({ hash, mark: o.mark ?? null });
  f.http.routes.set("/api/topics", (_path: string, body: unknown) => (body === null ? { status: 200, body: TOPICS } : { status: 201, body: { id: "ch:77", channelId: "77", title: "調べ物", turn: "started" } }));
  f.http.routes.set("/api/models", o.models ?? { status: 200, body: MODELS });
  f.http.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: false }, cc: { enabled: true, unifyReady: true } } });
  const app = createApp(f.env);
  app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  const posts = () => f.http.calls.filter((c) => c.method === "POST" && c.path === "/api/topics").map((c) => c.body);
  return { ...f, app, last, posts };
}

test("n-run: 話題のタブの［話題を始める］で #/new を積み、開いている間だけモデルの一覧を読む。閉じると形を捨て、開き直すと空", async () => {
  const t = boot("#/topics");
  await flush();
  assert.equal(t.http.gets("/api/models"), 0);
  assert.equal(t.last().start, null);
  t.last().on.start();
  assert.deepEqual(t.nav.pushes.at(-1), { mark: { n: 1, under: { kind: "tab", tab: "topics", id: null } }, hash: "#/new" });
  await flush();
  assert.equal(t.http.gets("/api/models"), 1);
  const v = t.last().start;
  assert.deepEqual([v.place, v.model, v.models.length, v.busy], ["general", "sonnet", 3, false]);
  assert.equal(v.hint, "Discord にチャンネルができます。");
  t.last().on.startPlace("p:kakeibo");
  assert.deepEqual([t.last().start.place, t.last().start.model], ["p:kakeibo", "opus"]);
  t.last().on.startModel("haiku");
  t.last().on.startPlace("general");
  assert.equal(t.last().start.model, "haiku");
  // 閉じる（戻る）と出の動きの後に形を捨てる
  t.last().on.back();
  t.app.routeChanged();
  await t.clock.advance(1000);
  assert.equal(t.last().base.tab, "topics");
  assert.equal(t.last().start, null);
  t.last().on.start();
  await flush();
  assert.equal(t.http.gets("/api/models"), 2);
  assert.deepEqual([t.last().start.place, t.last().start.model], ["general", "sonnet"]);
});

test("n-run: 空の一言は送らずに理由、打つと消える。字数が替わる時だけ描き直す", async () => {
  const t = boot("#/new");
  await flush();
  t.last().on.startSubmit();
  assert.deepEqual(t.posts(), []);
  assert.deepEqual([t.last().start.error, t.last().start.field], [S.START_EMPTY, "text"]);
  t.last().on.startInput("a");
  assert.deepEqual([t.last().start.error, t.last().start.field], [null, null]);
  const n = t.draws.length;
  t.last().on.startInput("ab");
  assert.equal(t.draws.length, n, "字数を出さない間は描かない");
  t.last().on.startInput("x".repeat(1800));
  assert.equal(t.last().start.count.text, "1,800 / 1,900");
});

test("n-run: 送ると POST /api/topics（モデルは選んだ時だけ）、返るまで押せず、通ったら #/new をその会話に置き換えて会話のタブで開く", async () => {
  const t = boot("#/new", { mark: { n: 1, under: { kind: "tab", tab: "topics", id: null } } });
  await flush();
  let release: () => void = () => {};
  t.http.routes.set("/api/topics", (_p: string, body: unknown) => {
    if (body === null) return { status: 200, body: TOPICS };
    return new Promise((ok) => {
      release = () => ok({ status: 201, body: { id: "ch:77", channelId: "77", title: "調べ物", turn: "started" } });
    });
  });
  t.last().on.startInput(" 調べて ");
  t.last().on.startModel("opus");
  t.last().on.startSubmit();
  await flush();
  assert.equal(t.last().start.busy, true);
  // 送っている間の 2 回目は送らない
  t.last().on.startSubmit();
  await flush();
  assert.deepEqual(t.posts(), [{ place: "general", text: "調べて", model: "opus" }]);
  release();
  await flush();
  assert.deepEqual(t.nav.replaces.at(-1), { mark: null, hash: "#/ch/77" });
  await t.clock.advance(1000);
  assert.deepEqual(t.last().base, { kind: "tab", tab: "talk", id: "77" });
  assert.equal(t.last().route.kind, "tab");
  assert.equal(t.last().start, null);
  assert.ok(t.http.gets("/api/channels/77/messages") > 0 || t.http.calls.some((c) => c.path.startsWith("/api/channels/77/turns")), "その会話を読む");
});

test("n-run: 400 なら文を残して理由を出し、また押せる。モデルを選ばなければ model を送らない", async () => {
  const t = boot("#/new");
  await flush();
  t.http.routes.set("/api/topics", (_p: string, body: unknown) => (body === null ? { status: 200, body: TOPICS } : { status: 400, body: { error: "too_long", field: "text" } }));
  t.last().on.startPlace("p:blog");
  t.last().on.startInput("長い文");
  t.last().on.startSubmit();
  await flush();
  assert.deepEqual(t.posts(), [{ place: "p:blog", text: "長い文" }]);
  const v = t.last().start;
  assert.deepEqual([v.error, v.field, v.busy, v.place], ["最初の一言は 1,900 字までです", "text", false, "p:blog"]);
  assert.equal(t.last().route.name, "new");
  assert.deepEqual(t.nav.replaces.filter((r) => r.hash.startsWith("#/ch/")), []);
  // 場所の理由は打っても消えない（欄の理由だけ消える）
  t.http.routes.set("/api/topics", (_p: string, body: unknown) => (body === null ? { status: 200, body: TOPICS } : { status: 400, body: { error: "invalid_project" } }));
  t.last().on.startSubmit();
  await flush();
  assert.deepEqual([t.last().start.error, t.last().start.field], ["そのプロジェクトは使えません", null]);
  t.last().on.startInput("長い文。");
  assert.equal(t.last().start.error, "そのプロジェクトは使えません");
});

test("n-run: 最初の一言が送れなかったら、その会話の下書きに戻して知らせ。閉じた後に返った応答では画面を動かさない", async () => {
  const t = boot("#/new");
  await flush();
  t.http.routes.set("/api/topics", (_p: string, body: unknown) => (body === null ? { status: 200, body: TOPICS } : { status: 201, body: { id: "ch:78", channelId: "78", title: "題", turn: "failed" } }));
  t.last().on.startInput("調べて\n");
  t.last().on.startSubmit();
  await flush();
  await t.clock.advance(1000);
  assert.equal(JSON.parse(t.keep.map.get(DRAFTS_KEY) ?? "{}")["78"], "調べて\n");
  assert.deepEqual(t.last().base, { kind: "tab", tab: "talk", id: "78" });

  const u = boot("#/new");
  await flush();
  let release: () => void = () => {};
  u.http.routes.set("/api/topics", (_p: string, body: unknown) => {
    if (body === null) return { status: 200, body: TOPICS };
    return new Promise((ok) => {
      release = () => ok({ status: 201, body: { id: "ch:79", channelId: "79", title: "題", turn: "started" } });
    });
  });
  u.last().on.startInput("a");
  u.last().on.startSubmit();
  await flush();
  u.last().on.back();
  u.app.routeChanged();
  await u.clock.advance(1000);
  const replaces = u.nav.replaces.length;
  release();
  await flush();
  assert.equal(u.nav.replaces.length, replaces);
  assert.notEqual(u.last().base.id, "79");
});

test("n-run: モデルの一覧が読めなければモデルの段を出さず、既定で始める", async () => {
  const t = boot("#/new", { models: { status: 404, body: { error: "not_found" } } });
  await flush();
  assert.equal(t.last().start.models, null);
  t.last().on.startInput("a");
  t.last().on.startModel("opus");
  t.last().on.startSubmit();
  await flush();
  assert.deepEqual(t.posts(), [{ place: "general", text: "a" }]);
});

/** POST /api/topics を検査が返すまで待たせる（返す応答は release に渡す） */
function holdStart(t: ReturnType<typeof boot>) {
  const held: { release: (r: { status: number; body?: unknown }) => void } = { release: () => {} };
  t.http.routes.set("/api/topics", (_p: string, body: unknown) => {
    if (body === null) return { status: 200, body: TOPICS };
    return new Promise((ok) => {
      held.release = ok;
    });
  });
  return held;
}

test("n-run: 送っている間に打つ・場所やモデルを替えても、同じ開きなら 201 で開き、400 で理由が出る（開くたびの番号で比べる）", async () => {
  const t = boot("#/new");
  await flush();
  const held = holdStart(t);
  t.last().on.startInput("a");
  t.last().on.startSubmit();
  await flush();
  t.last().on.startInput("ab");
  t.last().on.startPlace("p:blog");
  t.last().on.startModel("haiku");
  held.release({ status: 400, body: { error: "invalid_project" } });
  await flush();
  assert.deepEqual([t.last().start.error, t.last().start.busy, t.last().route.name], ["そのプロジェクトは使えません", false, "new"]);
  t.last().on.startSubmit();
  await flush();
  t.last().on.startInput("abc");
  held.release({ status: 201, body: { id: "ch:80", channelId: "80", title: "題", turn: "started" } });
  await flush();
  assert.deepEqual(t.nav.replaces.at(-1), { mark: null, hash: "#/ch/80" });
  await t.clock.advance(1000);
  assert.deepEqual(t.last().base, { kind: "tab", tab: "talk", id: "80" });
});

test("n-new: 送っている間は一言と札の組が disabled。開いた時の一言は defaultValue", () => {
  const v = S.startView({ topics: TOPICS, status: null, models: models(), form: { text: "戻した文", initial: "戻した文" }, busy: true });
  const t = expand(Start({ view: v, on: {} }));
  const ta = byType(t, "textarea")[0] as El;
  assert.deepEqual([ta.props.disabled, ta.props.defaultValue, ta.props.value], [true, "戻した文", undefined]);
  assert.deepEqual(byType(t, "fieldset").map((f) => f.props.disabled), [true, true]);
  const idle = expand(Start({ view: { ...v, busy: false }, on: {} }));
  assert.deepEqual([(byType(idle, "textarea")[0] as El).props.disabled, ...byType(idle, "fieldset").map((f) => f.props.disabled)], [false, false, false]);
});

test("n-topics: General とプロジェクトの群の見出しに［+］（押すと on.start(群の key)）。閉じた後の理由は［話題を始める］の下に 1 行", () => {
  const calls: string[] = [];
  // 話題の無いプロジェクトは「ほかのプロジェクト」に畳まれるので開いておく
  const v = topicsView({ topics: TOPICS, seen: {}, done: null, open: null, q: "", others: true, current: null, zone: "Asia/Tokyo", now: 0 });
  const t = expand(Topics({ view: { ...v, dev: false, startNote: "そのプロジェクトは使えません" }, on: { start: (p?: string) => calls.push(`start ${String(p)}`) } }));
  const adds = find(t, "n-tp-add");
  assert.deepEqual(adds.map((b) => b.props["aria-label"]), ["kakeibo で話題を始める", "blog で話題を始める", "General で話題を始める"]);
  for (const b of adds) press(b);
  assert.deepEqual(calls, ["start p:kakeibo", "start p:blog", "start general"]);
  const note = find(t, "n-tp-start-note")[0] as El;
  assert.deepEqual([note.props.role, textOf(note)], ["alert", "そのプロジェクトは使えません"]);
  assert.deepEqual(find(expand(Topics({ view: { ...v, dev: false, startNote: null }, on: {} })), "n-tp-start-note"), []);
});

test("n-run: 群の［+］は #/new/<場所> を積み、その場所で始まる。経路に書けない key は場所なしの #/new", async () => {
  const t = boot("#/topics");
  await flush();
  t.last().on.start("p:kakeibo");
  assert.equal(t.nav.pushes.at(-1)?.hash, "#/new/p/kakeibo");
  await flush();
  assert.deepEqual([t.last().start.place, t.last().start.model], ["p:kakeibo", "opus"]);
  t.last().on.back();
  t.app.routeChanged();
  await t.clock.advance(1000);
  t.last().on.start("other");
  assert.equal(t.nav.pushes.at(-1)?.hash, "#/new");
  assert.equal(t.last().start.place, "general");
  // 直に開いた #/new/general
  const u = boot("#/new/general");
  await flush();
  assert.deepEqual([u.last().route, u.last().start.place], [{ kind: "push", name: "new", id: "general" }, "general"]);
});

test("n-run: 閉じた後に返った失敗は、文を次の開きの一言に戻して話題のタブに理由を 1 行。成功なら何もしない", async () => {
  const t = boot("#/topics");
  await flush();
  const held = holdStart(t);
  t.last().on.start();
  await flush();
  t.last().on.startPlace("p:blog");
  t.last().on.startInput("閉じた後の文");
  t.last().on.startModel("haiku");
  t.last().on.startSubmit();
  await flush();
  t.last().on.back();
  t.app.routeChanged();
  await t.clock.advance(1000);
  held.release({ status: 400, body: { error: "invalid_project" } });
  await flush();
  assert.equal(t.last().base.tab, "topics");
  assert.equal(t.last().topics.startNote, "そのプロジェクトは使えません");
  // 次に開くと文・場所・モデルが戻り、理由の 1 行は消える
  t.last().on.start();
  await flush();
  const v = t.last().start;
  assert.deepEqual([v.initial, v.place, v.model, v.error], ["閉じた後の文", "p:blog", "haiku", null]);
  t.last().on.back();
  t.app.routeChanged();
  await t.clock.advance(1000);
  assert.equal(t.last().topics.startNote, null);
  // 成功: 画面も一言も変えない
  t.last().on.start();
  await flush();
  t.last().on.startInput("b");
  t.last().on.startSubmit();
  await flush();
  t.last().on.back();
  t.app.routeChanged();
  await t.clock.advance(1000);
  const replaces = t.nav.replaces.length;
  held.release({ status: 201, body: { id: "ch:81", channelId: "81", title: "題", turn: "started" } });
  await flush();
  assert.equal(t.nav.replaces.length, replaces);
  assert.deepEqual([t.last().base.tab, t.last().topics.startNote], ["topics", null]);
  t.last().on.start();
  await flush();
  assert.equal(t.last().start.initial, "");
});
