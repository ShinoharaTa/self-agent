import { test } from "node:test";
import assert from "node:assert/strict";
import { PLACE_LABEL_MAX_LENGTH } from "../src/store/place-settings.ts";
import { fakeEnv, flush } from "./helpers/n-env.ts";
import { expand, find, textOf, type El } from "./helpers/vnode.ts";

// 新しい入口の設定の「場所の担当」（docs/plan/models.md の PR-4。#451）: 形（src/web/static/n-place-set.js）・中身（n-look.js）・
// データ層の GET・PUT（n-store.js）・配線（n-run.js）・会話の頭の表示名（n-talk.js）。配線は本物のデータ層と偽の通信の上で動かし、出た要求と描いた props を見る
type Obj = Record<string, any>;
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const P = await load("n-place-set.js");
const { modelsOf } = await load("n-start.js");
const { Look } = (await load("n-look.js")) as { Look(props: Obj): unknown };
const { createApp } = (await load("n-run.js")) as { createApp(env: Obj): Obj };
const { talkView } = (await load("n-talk.js")) as { talkView(input: Obj): Obj };

const group = (key: string, name: string, kind: string): Obj => ({ key, kind, name, turns: 0, running: 0, open: 0, done: 0, hasTopics: false });
const GROUPS = [group("p:kakeibo", "kakeibo", "project"), group("general", "General", "general")];
const TOPICS = { turns: 0, turnIds: [], groups: GROUPS, topics: [], rightHands: [{ id: "ch:900", title: "右腕", turn: null, last: null }], pins: [], pinMax: 4, cc: { enabled: true, stale: false, unreadable: false } };
const MODELS = {
  models: [
    { key: "opus", label: "Opus 5.5", engine: "claude" },
    { key: "sonnet", label: "Sonnet 5.5", engine: "claude" },
    { key: "haiku", label: "Haiku 4.5", engine: "claude" },
  ],
  defaultLabel: "Opus 5.5",
  places: {},
};

// ===== 形 =====

test("n-place-set: 表示名の上限はサーバーと同じ。応答・本文・失敗の字", () => {
  assert.equal(P.PLACE_LABEL_MAX, PLACE_LABEL_MAX_LENGTH);
  assert.deepEqual(P.placeSetOf({ label: "係", model: "haiku" }), { label: "係", model: "haiku" });
  assert.deepEqual(P.placeSetOf({ label: null, model: null }), { label: "", model: P.PLACE_MODEL_NONE });
  assert.deepEqual(P.placeSetOf(null), { label: "", model: P.PLACE_MODEL_NONE });
  assert.deepEqual(P.placeSetBody({ label: "  係 ", model: "opus" }), { label: "係", model: "opus" });
  assert.deepEqual(P.placeSetBody({ label: "  ", model: P.PLACE_MODEL_NONE }), { label: null, model: null });
  assert.equal(P.placeSetFailure({ status: 400, code: "invalid_model" }), "そのモデルは使えません");
  assert.equal(P.placeSetFailure({ status: 400, code: "label_too_long" }), "表示名は 20 字までです");
  assert.equal(P.placeSetFailure({ status: 0, code: null }), "サーバーにつながりません");
  assert.equal(P.placeSetFailure({ status: 500, code: "internal" }), "保存できませんでした。もう一度試してください");
  assert.equal(P.placeSetFailure({ status: 401 }), null);
});

test("n-place-set: 画面の形（場所の候補・全体の既定の札が先頭・一覧に無い値は全体の既定・候補に無い場所は General）", () => {
  const v = P.placeSetView({ topics: TOPICS, models: modelsOf(MODELS), form: { place: "p:kakeibo", state: "ready", initial: "家計係", ver: 2, model: "haiku", msg: { kind: "ok", text: "x" } }, busy: true });
  assert.deepEqual(v.places.map((p: Obj) => p.id), ["general", "p:kakeibo"]);
  assert.deepEqual(v.models, [
    { id: P.PLACE_MODEL_NONE, label: "全体の既定", note: "Opus 5.5" },
    { id: "opus", label: "Opus 5.5", note: "" },
    { id: "sonnet", label: "Sonnet 5.5", note: "" },
    { id: "haiku", label: "Haiku 4.5", note: "" },
  ]);
  assert.deepEqual([v.place, v.state, v.model, v.initial, v.ver, v.busy, v.msg], ["p:kakeibo", "ready", "haiku", "家計係", 2, true, { kind: "ok", text: "x" }]);
  const odd = P.placeSetView({ topics: TOPICS, models: null, form: { place: "p:zz", model: "gpt" } });
  assert.deepEqual([odd.place, odd.state, odd.models, odd.model, odd.msg], ["general", "wait", null, P.PLACE_MODEL_NONE, null]);
});

test("n-look: 場所の節は読めた時だけ欄・モデル・［保存］。保存している間は disabled で「保存しています」、結果の 1 行", () => {
  const view = P.placeSetView({ topics: TOPICS, models: modelsOf(MODELS), form: { place: "general", state: "ready", initial: "雑談係", ver: 1, model: "", msg: { kind: "err", text: "そのモデルは使えません" } }, busy: false });
  const calls: unknown[][] = [];
  const on = { place: (id: string) => calls.push(["place", id]), model: (id: string) => calls.push(["model", id]), label: (s: string) => calls.push(["label", s]), save: () => calls.push(["save"]) };
  const t = expand(Look({ theme: "dark", color: "ai", places: view, placeOn: on }));
  assert.equal(textOf(find(t, "n-look-h")), "場所の担当");
  const input = find(t, "n-look-in")[0] as El;
  assert.equal(input.props.defaultValue, "雑談係");
  assert.equal(input.props.value, undefined);
  assert.equal(textOf(find(t, "n-look-save")), "保存");
  assert.equal(textOf(find(t, "n-look-err")), "そのモデルは使えません");
  (input.props.onInput as (e: unknown) => void)({ currentTarget: { value: "家計" } });
  const form = find(t, "n-look-form")[0] as El;
  (form.props.onSubmit as (e: unknown) => void)({ preventDefault: () => undefined });
  assert.deepEqual(calls, [["label", "家計"], ["save"]]);
  const busy = expand(Look({ places: { ...view, busy: true, msg: null }, placeOn: on }));
  assert.equal(textOf(find(busy, "n-look-save")), "保存しています");
  assert.equal((find(busy, "n-look-save")[0] as El).props.disabled, true);
  assert.equal((find(busy, "n-look-in")[0] as El).props.disabled, true);
  const wait = expand(Look({ places: { ...view, state: "wait", msg: null }, placeOn: on }));
  assert.deepEqual(find(wait, "n-look-form"), []);
  assert.equal(textOf(find(wait, "n-look-wait")), "読み込み中");
  assert.deepEqual(find(expand(Look({ theme: "dark", color: "ai" })), "n-look-places"), []);
});

// ===== 配線 =====

function boot(hash: string) {
  const f = fakeEnv({ hash });
  const saved: Obj = { general: { place: "general", label: "雑談係", model: "haiku", updatedAt: "2026-12-09T00:00:00.000Z" }, "p:kakeibo": { place: "p:kakeibo", label: null, model: null, updatedAt: null } };
  f.http.routes.set("/api/topics", { status: 200, body: TOPICS });
  f.http.routes.set("/api/models", { status: 200, body: MODELS });
  f.http.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: false }, cc: { enabled: true, unifyReady: true } } });
  for (const place of Object.keys(saved)) {
    f.http.routes.set(`/api/places/${place}/settings`, (_p: string, body: Obj | null) => {
      if (body === null) return { status: 200, body: saved[place] };
      if (body.model === "nope") return { status: 400, body: { error: "invalid_model" } };
      saved[place] = { place, label: body.label, model: body.model, updatedAt: "2026-12-09T01:00:00.000Z" };
      return { status: 200, body: saved[place] };
    });
  }
  const app = createApp(f.env);
  app.start();
  const last = (): Obj => f.draws.at(-1) as Obj;
  const puts = () => f.http.calls.filter((c) => c.method === "PUT").map((c) => [c.path, c.body]);
  return { ...f, app, last, puts };
}

test("n-run: #/look で General の担当とモデルの一覧を読み、場所を替えると読み直す。閉じると形を捨てる", async () => {
  const t = boot("#/topics");
  await flush();
  assert.equal(t.http.gets("/api/places/general/settings"), 0);
  assert.equal(t.last().placeSet, null);
  t.last().on.look();
  await flush();
  assert.equal(t.http.gets("/api/places/general/settings"), 1);
  assert.equal(t.http.gets("/api/models"), 1);
  const v = t.last().placeSet;
  assert.deepEqual([v.place, v.state, v.initial, v.model], ["general", "ready", "雑談係", "haiku"]);
  t.last().on.lookPlace("p:kakeibo");
  assert.equal(t.last().placeSet.state, "wait");
  await flush();
  assert.deepEqual([t.last().placeSet.place, t.last().placeSet.state, t.last().placeSet.initial, t.last().placeSet.model], ["p:kakeibo", "ready", "", P.PLACE_MODEL_NONE]);
  t.last().on.back();
  t.app.routeChanged();
  await t.clock.advance(1000);
  assert.equal(t.last().placeSet, null);
  // 開き直すと General から読み直す
  t.last().on.look();
  await flush();
  assert.deepEqual([t.last().placeSet.place, t.http.gets("/api/places/general/settings")], ["general", 2]);
});

test("n-run: 保存は PUT（表示名の空白を除く・全体の既定は null）、返るまで押せず、通ったら保存した 1 行と応答の値。400 は理由の 1 行で、打つと消える", async () => {
  const t = boot("#/look");
  await flush();
  t.last().on.lookLabel("  家計係 ");
  t.last().on.lookModel(P.PLACE_MODEL_NONE);
  t.last().on.lookSave();
  assert.equal(t.last().placeSet.busy, true);
  t.last().on.lookSave();
  await flush();
  assert.deepEqual(t.puts(), [["/api/places/general/settings", { label: "家計係", model: null }]]);
  const v = t.last().placeSet;
  assert.deepEqual([v.busy, v.initial, v.model, v.msg], [false, "家計係", P.PLACE_MODEL_NONE, { kind: "ok", text: P.PLACE_SAVED }]);
  // 保存の後は場所の既定と見出しのために models・topics を読み直す
  assert.ok(t.http.gets("/api/models") >= 2);
  t.last().on.lookModel("nope");
  t.last().on.lookSave();
  await flush();
  assert.deepEqual(t.last().placeSet.msg, { kind: "err", text: "そのモデルは使えません" });
  t.last().on.lookLabel("家計");
  assert.equal(t.last().placeSet.msg, null);
});

test("n-run: 読めなかった場所は、同じ場所を押しても読み直す（読めた場所を押しても読まない）", async () => {
  const t = boot("#/topics");
  let fail = true;
  t.http.routes.set("/api/places/general/settings", () => (fail ? { status: 500, body: { error: "internal" } } : { status: 200, body: { place: "general", label: "雑談係", model: null, updatedAt: null } }));
  await flush();
  t.last().on.look();
  await flush();
  assert.deepEqual([t.last().placeSet.state, t.last().placeSet.msg], ["fail", { kind: "err", text: P.PLACE_LOAD_FAILED }]);
  fail = false;
  t.last().on.lookPlace("general");
  await flush();
  assert.deepEqual([t.last().placeSet.state, t.last().placeSet.initial, t.http.gets("/api/places/general/settings")], ["ready", "雑談係", 2]);
  t.last().on.lookPlace("general");
  await flush();
  assert.equal(t.http.gets("/api/places/general/settings"), 2);
});

// ===== 会話の頭 =====

test("n-talk: 会話の頭の 1 行目は 人格 か 場所の担当の表示名 · 場所 · 始めた日（どちらも無ければ今のまま）", () => {
  const topic = (extra: Obj): Obj => ({ id: "ch:5", title: "家計の見直し", group: "general", place: { dir: null }, origin: "session", persona: null, assignee: null, ...extra });
  const turns = { loaded: true, missing: false, hasMore: false, turns: [{ id: 1, kind: "owner", at: "2026-12-09T00:00:00.000Z", text: "a" }], channel: { id: "5", kind: "session", name: "n", title: "家計の見直し" } };
  const meta = (extra: Obj) =>
    talkView({ id: "5", topics: { ...TOPICS, topics: [topic(extra)] }, turns, zone: "Asia/Tokyo", now: Date.parse("2026-12-09T03:00:00.000Z") }).intro?.meta;
  const plain = meta({});
  const named = meta({ assignee: "家計係" });
  assert.equal(named, `家計係 · ${plain}`);
  assert.equal(meta({ persona: "ミカ", assignee: "家計係" }), `ミカ · ${plain}`);
});
