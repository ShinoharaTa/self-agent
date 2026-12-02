import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import vm from "node:vm";
import { stripJsComments } from "./helpers/css.ts";
import { expand, find, one, textOf, type El, type Tree } from "./helpers/vnode.ts";

// 新しい入口の骨（docs/plan/web-ui-home.md §4.5 の N0b）: 経路・明るさと色・状態の帯の字。部品は import して呼び、要素の木にして見る。
// 入口の配線（n-run.js）は test/web-n-run.test.ts が偽の env の上で動かす。画面に触る n-app.js は Node では動かさない（イベントのつなぎは scripts/ui-shots.ts の新しい入口の段が見る）
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const STATIC_DIR = join(ROOT, "src/web/static");
const read = (name: string): string => readFileSync(join(STATIC_DIR, name), "utf8");

type Route = { kind: "tab"; tab: string; id: string | null } | { kind: "push"; name: string; id: string | null } | { kind: "legacy" };
type Pref = { theme?: unknown; color?: unknown };
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const routeUrl = new URL("../src/web/static/n-route.js", import.meta.url).href;
const route = (await import(routeUrl)) as {
  parseRoute: (hash: unknown) => Route;
  hashOf: (r: unknown) => string;
  baseOf: (r: unknown, under?: unknown) => Route;
  PUSH_TITLE: Record<string, string>;
};
const prefUrl = new URL("../src/web/static/n-pref.js", import.meta.url).href;
const pref = (await import(prefUrl)) as {
  THEME_KEY: string;
  COLOR_KEY: string;
  THEMES: ReadonlyArray<{ id: string; label: string }>;
  COLORS: ReadonlyArray<{ id: string; label: string }>;
  themeOf: (v: unknown) => string;
  colorOf: (v: unknown) => string;
  rootAttrs: (p: Pref | null | undefined) => { theme: string | null; color: string | null };
};
const bandUrl = new URL("../src/web/static/n-band.js", import.meta.url).href;
const band = (await import(bandUrl)) as {
  BAND_HOLD_MS: number;
  bandOf: (o: unknown) => string | null;
};

// 部品（import して呼び、要素の木にして見る）
type Fn = (props: Record<string, unknown>) => unknown;
const load = async (name: string): Promise<Record<string, unknown>> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Record<string, unknown>;
const { Icon, ICON_NAMES } = (await load("n-icon.js")) as { Icon: Fn; ICON_NAMES: readonly string[] };
const { Tabs } = (await load("n-tabs.js")) as { Tabs: Fn };
const { View, Push } = (await load("n-view.js")) as { View: Fn; Push: Fn };
const { Picks } = (await load("n-pick.js")) as { Picks: Fn };
const { Look } = (await load("n-look.js")) as { Look: Fn };
const { Gate } = (await load("n-gate.js")) as { Gate: Fn };
const { Band } = band as unknown as { Band: Fn };
const { Shell, TAB_TITLE } = (await load("n-shell.js")) as { Shell: Fn; TAB_TITLE: Record<string, string> };
const { Conv } = (await load("n-conv.js")) as { Conv: Fn };
const { composeView } = (await load("n-send.js")) as { composeView: (o: unknown) => Record<string, unknown> | null };
const MAIN = ((await load("n-calc.js")) as { MAIN: readonly string[] }).MAIN;

const tab = (name: string, id: string | null = null): Route => ({ kind: "tab", tab: name, id });
const push = (name: string, id: string | null = null): Route => ({ kind: "push", name, id });
const LEGACY: Route = { kind: "legacy" };

// ===== 経路 =====
test("web n-shell: 経路の読み方（表のとおり。知らない物は legacy）", () => {
  const cases: Array<[string, Route]> = [
    ["", tab("talk")],
    ["#", tab("talk")],
    ["#/", tab("talk")],
    ["#/ch/1", tab("talk", "1")],
    ["#/ch/1234567890123456789012345", tab("talk", "1234567890123456789012345")],
    ["#/topics", tab("topics")],
    ["#/turn", tab("turn")],
    ["#/tasks", tab("tasks")],
    ["#/notices", tab("notices")],
    ["#/new", push("new")],
    ["#/new/general", push("new", "general")],
    ["#/new/p/kakeibo-app", push("new", "p:kakeibo-app")],
    ["#/new/p/My_App2", push("new", "p:My_App2")],
    ["#/look", push("look")],
    ["#/ch/42/place", push("place", "42")],
    ["#/cc/0f8fad5b-d9cb-469f-a165-70867728950e", push("take", "0f8fad5b-d9cb-469f-a165-70867728950e")],
    ["#/ch/42/topic", push("topic", "42")],
    ...[
      "#/settings", "#/usage", "#/files/x", "#/cc/1", "#/knowledge", "#/memories", "#/devlog", "#/status", "#/reminders", "#/github",
      "#/ch/abc", "#/ch/", "#/ch/1/x", "#/ch/1/", "#/ch/1/place/", "#/ch/1/topic/", "#/ch/1/Topic", "#/ch/12345678901234567890123456", "#/ch/-1", "#/ch/1.5",
      "#/new/", "#/new/other", "#/new/p", "#/new/p/", "#/new/p/a.b", "#/new/p/a/b", "#/new/general/", "#/new/p:a", "#/new/x/a",
      "#/topics/", "#/TOPICS", "#/Look", "#/new?x", "#/look#", "#/talk", "#/place", "#/topic", "#topics", "##/topics", "#//topics", "#/ ", " #/topics",
    ].map((h): [string, Route] => [h, LEGACY]),
  ];
  for (const [hash, want] of cases) {
    assert.deepEqual(route.parseRoute(hash), want, hash);
    // # 無しでも同じ答え
    if (hash.startsWith("#") && !hash.startsWith("##")) assert.deepEqual(route.parseRoute(hash.slice(1)), want, `${hash} の # 無し`);
  }
  // 字でない物
  for (const v of [null, undefined, 1, {}, ["#/topics"]]) assert.deepEqual(route.parseRoute(v), LEGACY, String(v));
  assert.deepEqual(route.PUSH_TITLE, { new: "話題を始める", look: "設定", place: "場所を替える", take: "取り込み", topic: "この話題" });
});

test("web n-shell: 経路は往復する", () => {
  const cases: Array<[Route, string]> = [
    [tab("talk"), ""],
    [tab("talk", "7"), "#/ch/7"],
    [tab("topics"), "#/topics"],
    [tab("turn"), "#/turn"],
    [tab("tasks"), "#/tasks"],
    [tab("notices"), "#/notices"],
    [push("new"), "#/new"],
    [push("new", "general"), "#/new/general"],
    [push("new", "p:blog"), "#/new/p/blog"],
    [push("look"), "#/look"],
    [push("place", "9"), "#/ch/9/place"],
    [push("topic", "9"), "#/ch/9/topic"],
  ];
  for (const [r, hash] of cases) {
    assert.equal(route.hashOf(r), hash, JSON.stringify(r));
    assert.deepEqual(route.parseRoute(route.hashOf(r)), r, JSON.stringify(r));
  }
  // legacy と形の違う値は空の字（会話へ）
  for (const r of [LEGACY, null, undefined, {}, tab("x"), tab("topics", "1"), tab("talk", "abc"), push("x"), push("new", "1"), push("new", "other"), push("new", "p:a.b"), push("place"), push("place", "a")]) {
    assert.equal(route.hashOf(r), "", JSON.stringify(r));
  }
});

test("web n-shell: baseOf は、直に開いた押して入る画面の下のタブを決める", () => {
  // タブならそれ自身
  assert.deepEqual(route.baseOf(tab("tasks"), tab("topics")), tab("tasks"));
  // 押して入る画面で、入る前のタブが正しい経路ならそれ
  assert.deepEqual(route.baseOf(push("look"), tab("notices")), tab("notices"));
  assert.deepEqual(route.baseOf(push("place", "5"), tab("talk", "3")), tab("talk", "3"));
  // 場所を替える画面を直に開いた（under が無い・正しくない）→ その会話
  assert.deepEqual(route.baseOf(push("place", "5")), tab("talk", "5"));
  assert.deepEqual(route.baseOf(push("place", "5"), { kind: "tab", tab: "x", id: null }), tab("talk", "5"));
  // 「この話題」も同じ（§4.6 の N2c）
  assert.deepEqual(route.baseOf(push("topic", "5")), tab("talk", "5"));
  assert.deepEqual(route.baseOf(push("topic", "5"), tab("talk")), tab("talk"));
  // ほかの押して入る画面を直に開いた → 会話（id 無し）
  for (const under of [undefined, null, {}, LEGACY, push("new"), tab("talk", "abc"), tab("topics", "1")]) {
    assert.deepEqual(route.baseOf(push("look"), under), tab("talk"), JSON.stringify(under));
    assert.deepEqual(route.baseOf(push("new"), under), tab("talk"), JSON.stringify(under));
  }
});

// ===== 明るさと色 =====
/** n-boot.js を偽の localStorage・document・getComputedStyle の上で動かし、根に付いた属性を返す */
function bootAttrs(items: Record<string, unknown>): Record<string, string> {
  const attrs: Record<string, string> = {};
  const localStorage = { getItem: (key: string): unknown => (Object.hasOwn(items, key) ? items[key] : null) };
  const document = {
    documentElement: { setAttribute: (name: string, value: string) => void (attrs[name] = value) },
    querySelectorAll: () => [],
  };
  vm.runInNewContext(read("n-boot.js"), { localStorage, document, getComputedStyle: () => ({ getPropertyValue: () => "" }) });
  return attrs;
}

test("web n-shell: n-pref.js と n-boot.js は、同じ値に同じ属性を付ける", () => {
  assert.equal(pref.THEME_KEY, "self-agent-web:theme");
  assert.equal(pref.COLOR_KEY, "self-agent-web:color");
  const ODD = [null, undefined, "", "DARK", "Light", "auto", "x", 1, " dark", "dark ", "AI", " kaki", "kaki ", "KAKI"];
  const themes = [...pref.THEMES.map((t) => t.id), ...ODD];
  const colors = [...pref.COLORS.map((c) => c.id), ...ODD];
  for (const theme of themes) {
    for (const color of colors) {
      const items: Record<string, unknown> = {};
      if (theme !== undefined) items[pref.THEME_KEY] = theme;
      if (color !== undefined) items[pref.COLOR_KEY] = color;
      const want = pref.rootAttrs({ theme: pref.themeOf(theme), color: pref.colorOf(color) });
      // 保存した字をそのまま渡しても同じ
      assert.deepEqual(pref.rootAttrs({ theme, color }), want);
      const got = bootAttrs(items);
      const label = JSON.stringify(items);
      assert.equal(got["data-theme"] ?? null, want.theme, `${label}: data-theme`);
      assert.equal(got["data-color"] ?? null, want.color, `${label}: data-color`);
      assert.deepEqual(Object.keys(got).filter((k) => k !== "data-theme" && k !== "data-color"), [], label);
    }
  }
  // 知らない字は OS に合わせる・藍
  for (const v of ODD) {
    assert.equal(pref.themeOf(v), "system", String(v));
    assert.equal(pref.colorOf(v), "ai", String(v));
  }
  assert.deepEqual(pref.rootAttrs({ theme: "system", color: "ai" }), { theme: null, color: null });
  assert.deepEqual(pref.rootAttrs({ theme: "dark", color: "kaki" }), { theme: "dark", color: "kaki" });
  assert.deepEqual(pref.rootAttrs(null), { theme: null, color: null });
  assert.deepEqual(pref.rootAttrs(undefined), { theme: null, color: null });
});

// ===== 状態の帯 =====
test("web n-shell: 帯の字（表のとおり。auth と 5 秒未満の offline では出さない）", () => {
  const HOLD = band.BAND_HOLD_MS;
  assert.equal(HOLD, 5000);
  const ok = { bots: [{ persona: "default", isDefault: true, connected: true }] };
  const down = { bots: [{ persona: "default", isDefault: true, connected: false }] };
  const cases: Array<[unknown, string | null]> = [
    [{ conn: "auth", status: down, offlineMs: HOLD }, null],
    [{ conn: "restarting", status: ok, offlineMs: 0 }, "再起動中です"],
    [{ conn: "restarting", status: down, offlineMs: HOLD }, "再起動中です"],
    [{ conn: "offline", status: ok, offlineMs: HOLD }, "サーバーにつながりません"],
    [{ conn: "offline", status: ok, offlineMs: HOLD + 1 }, "サーバーにつながりません"],
    [{ conn: "offline", status: down, offlineMs: HOLD }, "サーバーにつながりません"],
    // 5 秒の手前は、まだ出さない（Bot が切れていればそちら）
    [{ conn: "offline", status: ok, offlineMs: HOLD - 1 }, null],
    [{ conn: "offline", status: null, offlineMs: 0 }, null],
    [{ conn: "offline", status: ok, offlineMs: "6000" }, null],
    [{ conn: "offline", status: down, offlineMs: HOLD - 1 }, "Discord につながっていません"],
    [{ conn: "ok", status: down, offlineMs: 0 }, "Discord につながっていません"],
    [{ conn: "ok", status: ok, offlineMs: 0 }, null],
    // offline でなければ、offlineMs が大きくても出さない
    [{ conn: "ok", status: ok, offlineMs: HOLD * 2 }, null],
    // 読めていない・形が違う・Bot が 0
    [{ conn: "ok", status: null, offlineMs: 0 }, null],
    [{ conn: "ok", status: {}, offlineMs: 0 }, null],
    [{ conn: "ok", status: { bots: "x" }, offlineMs: 0 }, null],
    [{ conn: "ok", status: { bots: [] }, offlineMs: 0 }, null],
    [{ conn: "ok", status: { bots: [null, 1] }, offlineMs: 0 }, null],
    // ゲストだけ（既定の Bot が無い）は見ない
    [{ conn: "ok", status: { bots: [{ persona: "guest", guest: true, connected: false }] }, offlineMs: 0 }, null],
    // 既定の Bot は isDefault の先頭（前に並ぶほかの Bot は見ない）
    [{ conn: "ok", status: { bots: [{ persona: "a", connected: false }, { persona: "default", isDefault: true, connected: true }] }, offlineMs: 0 }, null],
    [{ conn: "ok", status: { bots: [{ persona: "a", connected: true }, { persona: "default", isDefault: true, connected: false }] }, offlineMs: 0 }, "Discord につながっていません"],
    // isDefault が無ければ、ゲストでない先頭
    [{ conn: "ok", status: { bots: [{ persona: "guest", guest: true, connected: true }, { persona: "a", connected: false }] }, offlineMs: 0 }, "Discord につながっていません"],
    [{ conn: "ok", status: { bots: [{ persona: "a", connected: true }, { persona: "b", connected: false }] }, offlineMs: 0 }, null],
    // connected が false のときだけ（無い・真偽でない は出さない）
    [{ conn: "ok", status: { bots: [{ persona: "default", isDefault: true }] }, offlineMs: 0 }, null],
    [{ conn: "ok", status: { bots: [{ persona: "default", isDefault: true, connected: 0 }] }, offlineMs: 0 }, null],
    [undefined, null],
    [{}, null],
  ];
  for (const [input, want] of cases) assert.equal(band.bandOf(input), want, JSON.stringify(input));
  // 帯の部品: 字が在る時だけ、role=status の 1 本
  const b = one(Band({ text: "再起動中です" }));
  assert.equal(b.type, "div");
  assert.deepEqual(classOf(b), ["n-band"]);
  assert.equal(b.props.role, "status");
  assert.equal(textOf(b), "再起動中です");
  for (const text of [null, undefined, "", 1]) assert.deepEqual(expand(Band({ text })), [], String(text));
});


/** 要素の木を上から順に（自分も含む） */
const walk = (t: Tree | Tree[]): El[] => (Array.isArray(t) ? t.flatMap(walk) : typeof t === "string" ? [] : [t, ...walk(t.children)]);
const byType = (t: Tree | Tree[], type: string): El[] => walk(t).filter((e) => e.type === type);
const classOf = (e: El): string[] => String(e.props.class ?? "").split(" ").filter((c) => c !== "");
const useHref = (t: Tree | Tree[]): string[] => byType(t, "use").map((u) => String(u.props.href));
const press = (e: El | undefined, name = "onClick", event: unknown = {}): void => {
  assert.ok(e !== undefined, "押す物が無い");
  const fn = e.props[name];
  assert.equal(typeof fn, "function", `${e.type} に ${name} が無い`);
  (fn as (ev: unknown) => void)(event);
};
const tabsOf = (props: Record<string, unknown>): El => one(Tabs(props));

test("web n-shell: タブは 5 つで、今のタブに aria-current、名前とアイコンは表のとおり", () => {
  assert.deepEqual([...MAIN], ["talk", "topics", "turn", "tasks", "notices"]);
  for (const current of [...MAIN, "x", undefined]) {
    const nav = tabsOf({ current, badges: null });
    assert.equal(nav.type, "nav");
    assert.deepEqual(classOf(nav), ["n-tabs"]);
    assert.equal(nav.props["aria-label"], "画面の切り替え");
    const buttons = nav.children as El[];
    assert.equal(buttons.length, 5, String(current));
    for (const b of buttons) {
      assert.equal(b.type, "button");
      assert.equal(b.props.type, "button");
      assert.deepEqual(classOf(b), ["n-tab"]);
    }
    assert.deepEqual(buttons.map(textOf), ["会話", "話題", "次にやる事", "タスク", "通知"]);
    assert.deepEqual(buttons.map((b) => useHref(b)), [["conv"], ["list"], ["next"], ["task"], ["bell"]].map((ids) => ids.map((id) => `/static/n-icons.svg#${id}`)));
    for (const b of buttons) for (const svg of byType(b, "svg")) assert.deepEqual(classOf(svg), ["n-ic", "n-ic-tab"]);
    assert.deepEqual(buttons.map((b) => b.props["aria-current"] ?? null), MAIN.map((id) => (id === current ? "page" : null)), String(current));
    // 印が無い時は読み上げの名前を足さない（見える名前のまま）
    for (const b of buttons) assert.equal(b.props["aria-label"], undefined);
  }
});

test("web n-shell: タブの印: 番 0 件は「次にやる事」、1 件以上は数の札、タスクと通知は数と aria-label", () => {
  const nav = tabsOf({ current: "talk", badges: { talk: { dot: true }, topics: { dot: true }, turn: { count: 3 }, tasks: { count: 2 }, notices: { count: 12 } } });
  const [talk, topics, turn, tasks, notices] = nav.children as El[];
  // 会話と話題の点は N0b では出さない
  for (const b of [talk, topics]) {
    assert.ok(b !== undefined);
    assert.deepEqual([...find(b, "n-tab-pn"), ...find(b, "n-tab-c")], []);
    assert.equal(b.props["aria-label"], undefined);
  }
  assert.ok(turn !== undefined && tasks !== undefined && notices !== undefined);
  assert.equal(turn.props["aria-label"], "あなたの番 3 件");
  assert.equal(textOf(turn), "3あなたの番");
  assert.deepEqual(find(turn, "n-tab-pn").map((e) => [classOf(e), textOf(e)]), [[["n-tab-pn", "n-num"], "3"]]);
  assert.deepEqual(useHref(turn), [], "数の札の時はアイコンを出さない");
  assert.equal(tasks.props["aria-label"], "タスク 2 件");
  assert.equal(textOf(tasks), "タスク2");
  assert.deepEqual(find(tasks, "n-tab-c").map((e) => [classOf(e), textOf(e)]), [[["n-tab-c", "n-num"], "2"]]);
  assert.equal(notices.props["aria-label"], "通知 12 件");
  assert.deepEqual(find(notices, "n-tab-c").map(textOf), ["12"]);
  assert.deepEqual(useHref(tasks), ["/static/n-icons.svg#task"]);
  assert.deepEqual(useHref(notices), ["/static/n-icons.svg#bell"]);
  // 1 件ちょうど
  const single = tabsOf({ current: "talk", badges: { turn: { count: 1 }, tasks: { count: 1 }, notices: { count: 1 } } }).children as El[];
  assert.deepEqual(single.map((b) => b.props["aria-label"] ?? null), [null, null, "あなたの番 1 件", "タスク 1 件", "通知 1 件"]);
  assert.deepEqual(single.map(textOf), ["会話", "話題", "1あなたの番", "タスク1", "通知1"]);
  assert.deepEqual(find(single, "n-tab-c").map(textOf), ["1", "1"]);
  // 0 件・形が違う・数でない: 印を 1 つも出さず、投げない
  const BAD: unknown[] = [
    null, undefined, {}, [], "x", 3,
    { turn: { count: 0 }, tasks: { count: 0 }, notices: { count: 0 } },
    { turn: { count: "3" }, tasks: { count: "2" }, notices: { count: "1" } },
    { turn: { count: 1.5 }, tasks: { count: -1 }, notices: { count: Number.NaN } },
    { turn: { count: Number.POSITIVE_INFINITY }, tasks: { count: null }, notices: {} },
    { turn: 3, tasks: [2], notices: "1" },
    { turn: null, tasks: undefined, notices: true },
  ];
  for (const badges of BAD) {
    const buttons = tabsOf({ current: "turn", badges }).children as El[];
    const label = JSON.stringify(badges) ?? String(badges);
    assert.deepEqual(buttons.map(textOf), ["会話", "話題", "次にやる事", "タスク", "通知"], label);
    assert.deepEqual(find(buttons, "n-tab-pn"), [], label);
    assert.deepEqual(find(buttons, "n-tab-c"), [], label);
    for (const b of buttons) assert.equal(b.props["aria-label"], undefined, label);
    assert.deepEqual(useHref(buttons[2] ?? []), ["/static/n-icons.svg#next"], label);
  }
});

test("web n-shell: タブを押すと onTab に id が渡る", () => {
  for (const current of ["talk", "notices"]) {
    const got: unknown[] = [];
    const buttons = tabsOf({ current, badges: null, onTab: (id: unknown) => got.push(id) }).children as El[];
    for (const b of buttons) press(b);
    // 今のタブを押しても呼ぶ（どうするかは入口）
    assert.deepEqual(got, [...MAIN], current);
  }
  // onTab が無くても投げない
  for (const b of tabsOf({ current: "talk" }).children as El[]) press(b);
  // inert は真のときだけ
  assert.equal(tabsOf({ current: "talk", inert: true }).props.inert, true);
  for (const inert of [false, undefined, 1, "true"]) assert.equal(tabsOf({ current: "talk", inert }).props.inert, false, String(inert));
});

test("web n-shell: 押して入る画面は dialog で、戻るに名前が在り、題と aria-labelledby がつながる", () => {
  const calls: string[] = [];
  const make = (leaving: unknown): El => one(Push({ title: "設定", leaving, onBack: () => calls.push("back"), onGone: () => calls.push("gone"), children: "中身" }));
  const sec = make(false);
  assert.equal(sec.type, "section");
  assert.deepEqual(classOf(sec), ["n-push"]);
  assert.equal(sec.props.role, "dialog");
  assert.equal(sec.props["aria-modal"], "true");
  assert.equal(sec.props["aria-labelledby"], "n-push-title");
  const titles = byType(sec, "h1");
  assert.equal(titles.length, 1);
  assert.equal(titles[0]?.props.id, "n-push-title");
  assert.deepEqual(classOf(titles[0] as El), ["n-view-title"]);
  assert.equal(textOf(titles[0] as El), "設定");
  // 戻るはアイコンだけ（字は出さず、名前は aria-label）
  const back = find(sec, "n-back");
  assert.equal(back.length, 1);
  assert.equal(back[0]?.type, "button");
  assert.equal(back[0]?.props.type, "button");
  assert.equal(back[0]?.props["aria-label"], "戻る");
  assert.equal(textOf(back[0] as El), "");
  assert.deepEqual(useHref(back[0] as El), ["/static/n-icons.svg#back"]);
  assert.deepEqual(byType(back[0] as El, "svg").map(classOf), [["n-ic", "n-ic-back"]]);
  assert.equal(textOf(find(sec, "n-view-in")), "中身");
  press(back[0]);
  assert.deepEqual(calls, ["back"]);
  // 入りの動きの終わりでは onGone を呼ばない
  const self = { id: "self" };
  press(sec, "onAnimationEnd", { target: self, currentTarget: self });
  assert.deepEqual(calls, ["back"]);
  // 出: クラスが付き、自分の動きの終わりで 1 回だけ onGone（中の要素の動きの終わりでは呼ばない）
  const out = make(true);
  assert.deepEqual(classOf(out), ["n-push", "n-push-out"]);
  press(out, "onAnimationEnd", { target: { id: "child" }, currentTarget: self });
  assert.deepEqual(calls, ["back"]);
  press(out, "onAnimationEnd", { target: self, currentTarget: self });
  assert.deepEqual(calls, ["back", "gone"]);
  // 真でない leaving は入り
  for (const leaving of [undefined, 1, "true"]) assert.deepEqual(classOf(make(leaving)), ["n-push"], String(leaving));
  // 手が無くても投げない
  const bare = one(Push({ title: "x", leaving: true }));
  press(find(bare, "n-back")[0]);
  press(bare, "onAnimationEnd", { target: self, currentTarget: self });
  // View: 題が在れば頭、無ければ頭を出さない
  const view = one(View({ title: "会話", children: "x" }));
  assert.equal(view.type, "section");
  assert.deepEqual(classOf(view), ["n-view"]);
  assert.deepEqual(find(view, "n-view-title").map((e) => [e.type, textOf(e)]), [["h1", "会話"]]);
  assert.equal(find(view, "n-view-head").length, 1);
  assert.equal(textOf(find(view, "n-view-in")), "x");
  for (const title of [undefined, null, ""]) assert.equal(find(one(View({ title, children: "x" })), "n-view-head").length, 0, String(title));
});

test("web n-shell: 選ぶ札はラジオで、選んだ物だけ checked、押すと id が渡る", () => {
  const options = [{ id: "ai", label: "藍" }, { id: "wakatake", label: "若竹" }, { id: "kaki", label: "柿" }, { id: "nezumi", label: "鼠" }];
  const got: unknown[] = [];
  const set = one(Picks({ legend: "色", name: "n-color", value: "kaki", options, columns: 2, swatch: true, onPick: (id: unknown) => got.push(id) }));
  assert.equal(set.type, "fieldset");
  assert.deepEqual(classOf(set), ["n-picks"]);
  assert.deepEqual(byType(set, "legend").map((e) => [classOf(e), textOf(e)]), [[["n-picks-legend"], "色"]]);
  assert.deepEqual(find(set, "n-picks-in").map(classOf), [["n-picks-in", "n-picks-2"]]);
  const labels = find(set, "n-pick");
  assert.deepEqual(labels.map((e) => e.type), ["label", "label", "label", "label"]);
  assert.deepEqual(labels.map(textOf), ["藍", "若竹", "柿", "鼠"]);
  const inputs = byType(set, "input");
  assert.deepEqual(inputs.map((e) => [e.props.type, e.props.name, e.props.value]), options.map((o) => ["radio", "n-color", o.id]));
  assert.deepEqual(inputs.map((e) => e.props.checked), [false, false, true, false]);
  // 札の字の面は input のすぐ後ろ（CSS の input:checked + .n-pick-face）
  for (const l of labels) assert.deepEqual(l.children.map((c) => (typeof c === "string" ? c : classOf(c).join(" "))), ["n-pick-input", "n-pick-face"]);
  assert.deepEqual(labels.map((l) => find(l, "n-pick-sw").map(classOf)), options.map((o) => [["n-pick-sw", `n-pick-sw-${o.id}`]]));
  // 丸の中の印は check のアイコン（小さい方）
  for (const l of labels) {
    assert.deepEqual(useHref(find(l, "n-pick-sw")), ["/static/n-icons.svg#check"]);
    assert.deepEqual(byType(find(l, "n-pick-sw"), "svg").map(classOf), [["n-ic", "n-ic-xs"]]);
  }
  for (const input of inputs) press(input, "onChange");
  assert.deepEqual(got, ["ai", "wakatake", "kaki", "nezumi"]);
  // 知らない id は丸を出さない。投げない
  const odd = one(Picks({ legend: "x", name: "x", value: "q", options: [{ id: "q", label: "Q" }, null, { label: "id 無し" }, { id: 1, label: "数" }], swatch: true }));
  assert.deepEqual(find(odd, "n-pick").map(textOf), ["Q"]);
  assert.deepEqual(find(odd, "n-pick-sw"), []);
  assert.deepEqual(byType(odd, "input").map((e) => e.props.checked), [true]);
  press(byType(odd, "input")[0], "onChange");
  // swatch が真でなければ丸を出さない。列は 2・3 のときだけ 2 列・3 列
  assert.deepEqual(find(one(Picks({ legend: "x", name: "x", value: "ai", options, swatch: 1 })), "n-pick-sw"), []);
  assert.deepEqual(find(one(Picks({ legend: "x", name: "x", options, columns: 3 })), "n-picks-in").map(classOf), [["n-picks-in", "n-picks-3"]]);
  for (const columns of [1, undefined, 4, "2"]) assert.deepEqual(find(one(Picks({ legend: "x", name: "x", options, columns })), "n-picks-in").map(classOf), [["n-picks-in", "n-picks-1"]], String(columns));
  for (const bad of [null, undefined, "x", {}]) assert.deepEqual(find(one(Picks({ legend: "x", name: "x", options: bad })), "n-pick"), [], String(bad));
  // 値に合う札が無ければ、どれも checked でない
  assert.deepEqual(byType(one(Picks({ legend: "x", name: "x", value: "none", options })), "input").map((e) => e.props.checked), [false, false, false, false]);
});

test("web n-shell: 設定は 明るさ 3 つ・色 4 つで、並びと名前は表のとおり", () => {
  assert.deepEqual(pref.THEMES.map((t) => [t.id, t.label]), [["system", "OS に合わせる"], ["light", "ライト"], ["dark", "ダーク"]]);
  assert.deepEqual(pref.COLORS.map((c) => [c.id, c.label]), [["ai", "藍"], ["wakatake", "若竹"], ["kaki", "柿"], ["nezumi", "鼠"]]);
  const got: string[] = [];
  const look = one(Look({ theme: "light", color: "nezumi", onTheme: (id: string) => got.push(`theme ${id}`), onColor: (id: string) => got.push(`color ${id}`) }));
  assert.deepEqual(classOf(look), ["n-look"]);
  const sets = byType(look, "fieldset");
  assert.deepEqual(sets.map((s) => textOf(byType(s, "legend"))), ["明るさ", "色"]);
  const [theme, color] = sets as [El, El];
  assert.deepEqual(find(theme, "n-pick").map(textOf), ["OS に合わせる", "ライト", "ダーク"]);
  assert.deepEqual(find(color, "n-pick").map(textOf), ["藍", "若竹", "柿", "鼠"]);
  assert.deepEqual(find(theme, "n-picks-in").map(classOf), [["n-picks-in", "n-picks-1"]]);
  assert.deepEqual(find(color, "n-picks-in").map(classOf), [["n-picks-in", "n-picks-2"]]);
  assert.deepEqual(find(theme, "n-pick-sw"), []);
  assert.equal(find(color, "n-pick-sw").length, 4);
  // 2 つの組は別の名前（ラジオの組が混ざらない）
  const names = sets.map((s) => [...new Set(byType(s, "input").map((e) => e.props.name))]);
  assert.equal(names[0]?.length, 1);
  assert.equal(names[1]?.length, 1);
  assert.notEqual(names[0]?.[0], names[1]?.[0]);
  assert.deepEqual(byType(theme, "input").map((e) => e.props.checked), [false, true, false]);
  assert.deepEqual(byType(color, "input").map((e) => e.props.checked), [false, false, false, true]);
  for (const input of byType(look, "input")) press(input, "onChange");
  assert.deepEqual(got, ["theme system", "theme light", "theme dark", "color ai", "color wakatake", "color kaki", "color nezumi"]);
  // 説明の文は足さない（札と見出しのほかに字が無い）
  assert.equal(textOf(look), "明るさOS に合わせるライトダーク色藍若竹柿鼠");
});

/** Shell に渡す手（呼ばれた名前と引数を積む） */
function shellOf(props: Record<string, unknown>): { tree: Tree[]; calls: string[] } {
  const calls: string[] = [];
  const on: Record<string, (...args: any[]) => unknown> = Object.fromEntries(
    ["tab", "look", "back", "gone", "theme", "color", "reopen", "open", "hand", "older", "end", "scroll", "input", "send", "focus", "blur"].map((k) => [k, (...args: unknown[]) => calls.push([k, ...args.map((a) => (typeof a === "object" ? JSON.stringify(a) : a))].join(" "))]),
  );
  // 鍵は Enter で送ったかを返す（Enter だけ真）
  on.key = (id: unknown, k: { key?: unknown }) => {
    calls.push(`key ${String(id)} ${String(k.key)}`);
    return k.key === "Enter";
  };
  const tree = expand(Shell({ route: tab("talk"), base: tab("talk"), leaving: false, band: null, gate: false, pref: { theme: "system", color: "ai" }, badges: null, on, ...props }));
  return { tree, calls };
}

test("web n-shell: つなぎ直しの面は、タブも帯も出さない", () => {
  for (const r of [tab("talk"), push("look")]) {
    const { tree, calls } = shellOf({ gate: true, band: "再起動中です", route: r });
    assert.equal(tree.length, 1);
    const gate = tree[0] as El;
    assert.equal(gate.type, "main");
    assert.deepEqual(classOf(gate), ["n-gate"]);
    for (const cls of ["n-shell", "n-tabs", "n-tab", "n-band", "n-push", "n-main", "n-view"]) assert.deepEqual(find(tree, cls), [], cls);
    assert.deepEqual(find(gate, "n-gate-title").map((e) => [e.type, textOf(e)]), [["h1", "つなぎ直してください"]]);
    assert.equal(textOf(find(gate, "n-gate-text")), "この端末の確認が切れました。開き直すと戻ります。");
    const btn = find(gate, "n-gate-btn");
    assert.deepEqual(btn.map((e) => [e.type, e.props.type, textOf(e)]), [["button", "button", "開き直す"]]);
    press(btn[0]);
    assert.deepEqual(calls, ["reopen"]);
  }
  // 真のときだけ
  assert.equal(find(shellOf({ gate: 1 }).tree, "n-gate").length, 0);
  // 手が無くても投げない
  press(find(expand(Gate({})), "n-gate-btn")[0]);
});

test("web n-shell: 押して入る画面が出ている間、下の面とタブは inert", () => {
  // タブ: 帯（在れば）→ 面 → タブ。押して入る画面は無い
  const plain = shellOf({ band: "再起動中です", route: tab("turn"), base: tab("turn") });
  const root = one(plain.tree as unknown);
  assert.deepEqual(classOf(root), ["n-shell"]);
  assert.deepEqual(root.children.map((c) => (typeof c === "string" ? c : classOf(c)[0])), ["n-band", "n-main", "n-tabs"]);
  const main = find(root, "n-main")[0] as El;
  assert.equal(main.type, "main");
  assert.equal(main.props.inert, false);
  assert.equal(find(root, "n-tabs")[0]?.props.inert, false);
  assert.deepEqual(byType(root, "section").filter((s) => s.props.role === "dialog"), []);
  // 面の題は下のタブの名前、中身はその面（あなたの番。§4.6 の N3a で仮の面のタブは無くなった）
  assert.equal(textOf(find(main, "n-view-title")), "あなたの番");
  assert.deepEqual(find(root, "n-tab").map((b) => b.props["aria-current"] ?? null), [null, null, "page", null, null]);
  assert.equal(find(main, "n-turns").length, 1);
  assert.deepEqual(find(main, "n-soon"), []);
  press(find(root, "n-tab")[1]);
  assert.deepEqual(plain.calls, ["tab topics"]);
  // 帯が無ければ出さない
  assert.deepEqual(one(shellOf({}).tree as unknown).children.map((c) => (typeof c === "string" ? c : classOf(c)[0])), ["n-main", "n-tabs"]);
  // 題は 5 つのタブで違う（あなたの番は 0 件でも「あなたの番」）
  assert.deepEqual(TAB_TITLE, { talk: "会話", topics: "話題", turn: "あなたの番", tasks: "タスク", notices: "通知" });
  const titles: Record<string, string> = TAB_TITLE;
  for (const id of MAIN) assert.equal(textOf(find(shellOf({ route: tab(id), base: tab(id) }).tree, "n-view-title")), titles[id], id);
  // 知らない base は会話
  assert.equal(textOf(find(shellOf({ base: { kind: "tab", tab: "x", id: null } }).tree, "n-view-title")), "会話");
  // 押して入る画面（設定）: 裏の面とタブが inert、下のタブは base のまま
  const look = shellOf({ route: push("look"), base: tab("notices"), pref: { theme: "dark", color: "kaki" } });
  const lroot = one(look.tree as unknown);
  assert.equal(find(lroot, "n-main")[0]?.props.inert, true);
  assert.equal(find(lroot, "n-tabs")[0]?.props.inert, true);
  assert.equal(textOf(find(find(lroot, "n-main"), "n-view-title")), "通知");
  assert.deepEqual(find(lroot, "n-tab").map((b) => b.props["aria-current"] ?? null), [null, null, null, null, "page"]);
  const dialog = find(lroot, "n-push");
  assert.equal(dialog.length, 1);
  assert.equal(dialog[0]?.props.role, "dialog");
  assert.deepEqual(classOf(dialog[0] as El), ["n-push"]);
  assert.equal(textOf(byType(dialog, "h1")), "設定");
  assert.deepEqual(byType(dialog, "input").filter((e) => e.props.checked === true).map((e) => e.props.value), ["dark", "kaki"]);
  press(find(dialog, "n-back")[0]);
  for (const input of byType(dialog, "input")) press(input, "onChange");
  assert.deepEqual(look.calls, ["back", "theme system", "theme light", "theme dark", "color ai", "color wakatake", "color kaki", "color nezumi"]);
  // 出の最中はクラスが付き、出の動きが終わると on.gone
  const leaving = shellOf({ route: push("look"), leaving: true });
  const out = find(leaving.tree, "n-push");
  assert.deepEqual(out.map(classOf), [["n-push", "n-push-out"]]);
  const self = {};
  press(out[0], "onAnimationEnd", { target: self, currentTarget: self });
  assert.deepEqual(leaving.calls, ["gone"]);
  // 話題を始める・場所を替える: 題と「準備中」の文だけ
  for (const [r, title] of [[push("new"), "話題を始める"], [push("place", "3"), "場所を替える"]] as const) {
    const s = one(shellOf({ route: r, base: tab("talk") }).tree as unknown);
    const d = find(s, "n-push");
    assert.equal(textOf(byType(d, "h1")), title);
    assert.equal(textOf(find(d, "n-view-in")), "この画面は準備中です。");
    assert.deepEqual(byType(d, "input"), []);
    assert.equal(find(s, "n-main")[0]?.props.inert, true);
    assert.equal(find(s, "n-tabs")[0]?.props.inert, true);
  }
  // 知らない押して入る画面・legacy は出さない
  for (const r of [push("x"), LEGACY]) {
    const s = one(shellOf({ route: r }).tree as unknown);
    assert.deepEqual(find(s, "n-push"), [], JSON.stringify(r));
    assert.equal(find(s, "n-main")[0]?.props.inert, false);
  }
});

// ===== 会話の面（n-conv.js。§4.6 の N1a-4） =====
type View = Record<string, unknown>;
/** 読めた会話の面の形（talkView の返す形。行は呼ぶ側が渡す） */
const ready = (o: View = {}): View => ({ id: "5", state: "ready", title: "月ごとの集計", hand: false, canHand: false, intro: null, older: "none", rows: [], names: {}, empty: false, below: false, ...o });
const end = (tone: string, text: string, steps: string[] = []): View => ({ tone, text, steps });
/** Conv を木にし、on の呼ばれた記録と一緒に返す */
function convOf(view: unknown): { tree: Tree[]; calls: string[] } {
  const calls: string[] = [];
  const on = {
    open: (id: string) => calls.push(`open ${id}`),
    hand: () => calls.push("hand"),
    older: () => calls.push("older"),
    end: () => calls.push("end"),
    scroll: (box: unknown) => calls.push(`scroll ${JSON.stringify(box)}`),
  };
  return { tree: expand(Conv({ view, on })), calls };
}

test("n-conv: 行は ol と li で、自分の行に「あなた」、返事に見えない「返事」", () => {
  const rows = [
    { key: 1, kind: "me", text: "**そのまま**\n2 行目" },
    { key: 2, kind: "ai", blocks: [{ type: "paragraph", text: "返事の本文" }], end: null, refs: [] },
    { key: 3, kind: "note", text: "1 行の知らせ", time: "11:30", block: false, refs: [] },
    { key: 4, kind: "note", text: "まとめ\n2 行目", time: "11:31", block: true, refs: [] },
    { key: 5, kind: "cut", text: "会話を新しくしました" },
  ];
  const { tree } = convOf(ready({ rows }));
  // 面の題は View の題
  assert.deepEqual(find(tree, "n-view-title").map((e) => [e.type, textOf(e)]), [["h1", "月ごとの集計"]]);
  const ol = find(tree, "n-conv-rows");
  assert.deepEqual(ol.map((e) => e.type), ["ol"]);
  const items = (ol[0] as El).children.filter((c): c is El => typeof c !== "string");
  assert.deepEqual(items.map((e) => [e.type, classOf(e).join(" ")]), [
    ["li", "n-conv-me"],
    ["li", "n-conv-ai"],
    ["li", "n-conv-note"],
    ["li", "n-conv-note n-conv-nb"],
    ["li", "n-conv-cut"],
  ]);
  // 自分の行: 見える字の「あなた」と、字そのままの本文（解析しない）
  const me = items[0] as El;
  assert.equal(textOf(find(me, "n-conv-who")), "あなた");
  assert.equal(me.props["aria-label"], undefined);
  assert.deepEqual(find(me, "n-conv-mt").map((e) => [e.type, textOf(e)]), [["p", "**そのまま**\n2 行目"]]);
  assert.deepEqual(find(me, "n-md"), []);
  // 返事: 見えない「返事」と文の木
  const ai = items[1] as El;
  assert.deepEqual(find(ai, "n-vh").map(textOf), ["返事"]);
  assert.equal(textOf(find(ai, "n-md")), "返事の本文");
  // 知らせは字と時刻、区切りは字そのまま
  assert.equal(textOf(find(items[2] as El, "n-conv-nt")), "1 行の知らせ11:30");
  assert.equal(textOf(find(items[2] as El, "n-conv-time")), "11:30");
  assert.equal(textOf(find(items[3] as El, "n-conv-nt")), "まとめ\n2 行目11:31");
  assert.equal(textOf(items[4] as El), "会話を新しくしました");
  // 時刻が空なら時刻の節を出さない
  const bare = convOf(ready({ rows: [{ key: 9, kind: "note", text: "x", time: "", block: false, refs: [] }] })).tree;
  assert.deepEqual(find(bare, "n-conv-time"), []);
  // 本文の無い返事は木を描かない（終わり方だけ）
  const only = convOf(ready({ rows: [{ key: 9, kind: "ai", blocks: [], end: end("stop", "止まりました"), refs: [] }] })).tree;
  assert.deepEqual(find(only, "n-md"), []);
  assert.equal(textOf(find(only, "n-conv-end")), "止まりました");
  // 知らない kind の行は描かない
  const odd = convOf(ready({ rows: [{ key: 9, kind: "x", text: "x" }] })).tree;
  assert.equal(textOf(find(odd, "n-conv-rows")), "");
  // 頭: 右腕は印・名前・1 文、話題は 1 行目と題
  const hand = convOf(ready({ intro: { kind: "hand", name: "右腕", text: "右腕。ほかの話題の様子を、ここでまとめて伝えます。" } })).tree;
  assert.deepEqual(find(hand, "n-conv-av").map((e) => [textOf(e), e.props["aria-hidden"]]), [["右", "true"]]);
  assert.deepEqual(find(hand, "n-conv-name").map((e) => [e.type, textOf(e)]), [["h2", "右腕"]]);
  assert.equal(textOf(find(hand, "n-conv-about")), "右腕。ほかの話題の様子を、ここでまとめて伝えます。");
  const topic = convOf(ready({ intro: { kind: "topic", meta: "kakeibo · 11/27(金)", title: "月ごとの集計" } })).tree;
  assert.equal(textOf(find(topic, "n-conv-meta")), "kakeibo · 11/27(金)");
  assert.deepEqual(find(topic, "n-conv-title").map((e) => [e.type, textOf(e)]), [["h2", "月ごとの集計"]]);
  assert.deepEqual(find(convOf(ready({ intro: { kind: "topic", meta: null, title: "題" } })).tree, "n-conv-meta"), []);
  assert.deepEqual(find(convOf(ready()).tree, "n-conv-intro"), []);
});

test("n-conv: 止まった印は failed と max_turns だけ", () => {
  // talkView が tone を決める（stop = failed・max_turns）。部品は tone が stop の時だけ印を描く
  const rows = [
    { key: 1, kind: "ai", blocks: [], end: end("stop", "止まりました"), refs: [] },
    { key: 2, kind: "ai", blocks: [], end: end("stop", "手順の上限で止まりました", ["a"]), refs: [] },
    { key: 3, kind: "ai", blocks: [], end: end("plain", "中断しました"), refs: [] },
    { key: 4, kind: "ai", blocks: [], end: end("plain", "完了", ["a"]), refs: [] },
  ];
  const marks = find(convOf(ready({ rows })).tree, "n-conv-mk");
  assert.equal(marks.length, 2);
  for (const m of marks) assert.equal(m.props["aria-hidden"], "true");
  assert.equal(textOf(marks), "");
});

test("n-conv: 手順は details、無ければ p", () => {
  const steps = ["Read a", "Grep b", "Edit c", "Bash d"];
  const { tree } = convOf(ready({ rows: [{ key: 1, kind: "ai", blocks: [], end: end("plain", "完了（1 分 23 秒・ツール 4 回）", steps), refs: [] }] }));
  const details = find(tree, "n-conv-steps");
  assert.deepEqual(details.map((e) => [e.type, e.props.open]), [["details", undefined]]);
  const summary = byType(details, "summary");
  assert.equal(summary.length, 1);
  assert.equal(textOf(summary), "完了（1 分 23 秒・ツール 4 回） · 手順 4");
  assert.deepEqual(find(details, "n-conv-sl").map((e) => e.type), ["ol"]);
  assert.deepEqual(byType(find(details, "n-conv-sl"), "li").map(textOf), steps);
  // 手順が無ければ p で文だけ
  const plain = convOf(ready({ rows: [{ key: 1, kind: "ai", blocks: [], end: end("plain", "中断しました"), refs: [] }] })).tree;
  assert.deepEqual(find(plain, "n-conv-steps"), []);
  assert.deepEqual(find(plain, "n-conv-end").map((e) => [e.type, textOf(e)]), [["p", "中断しました"]]);
});

test("n-conv: 札はボタンで、押すと番号を渡す", () => {
  const refs = [
    { id: "7", title: "庭の水やり", meta: "なし・あなたの番" },
    { id: "100", title: "右腕", meta: "" },
  ];
  const rows = [
    { key: 1, kind: "ai", blocks: [{ type: "paragraph", text: "x" }], end: null, refs },
    { key: 2, kind: "note", text: "まとめ", time: "", block: true, refs: [{ id: "8", title: "RSS", meta: "rss・作業中" }] },
  ];
  const { tree, calls } = convOf(ready({ rows }));
  const btns = find(tree, "n-ref");
  assert.deepEqual(btns.map((b) => [b.type, b.props.type]), [["button", "button"], ["button", "button"], ["button", "button"]]);
  assert.deepEqual(btns.map((b) => textOf(find(b, "n-ref-t"))), ["庭の水やり", "右腕", "RSS"]);
  assert.deepEqual(btns.map((b) => textOf(find(b, "n-ref-m"))), ["なし・あなたの番", "", "rss・作業中"]);
  // meta が空なら下の行を出さない。「›」は読み上げに出さない
  assert.deepEqual(find(btns[1] as El, "n-ref-m"), []);
  for (const b of btns) assert.deepEqual(find(b, "n-ref-go").map((e) => [textOf(e), e.props["aria-hidden"]]), [["›", "true"]]);
  for (const b of btns) press(b);
  assert.deepEqual(calls, ["open 7", "open 100", "open 8"]);
  assert.deepEqual(find(tree, "n-conv-refs").map((e) => e.type), ["ul", "ul"]);
  // 札が無ければ並びを出さない。手が無くても投げない
  assert.deepEqual(find(convOf(ready({ rows: [{ ...rows[0], refs: [] }] })).tree, "n-conv-refs"), []);
  press(find(expand(Conv({ view: ready({ rows }) })), "n-ref")[0]);
});

test("n-conv: 読み込み中・消えた話題・空 の面", () => {
  // 読み込み中（view が無い時も）: 1 文と aria-busy
  for (const view of [{ id: "5", state: "wait", title: "月ごとの集計" }, undefined]) {
    const { tree } = convOf(view);
    const msg = find(tree, "n-conv-msg");
    assert.deepEqual(msg.map((e) => [textOf(e), e.props["aria-busy"]]), [["読み込み中", "true"]]);
    assert.deepEqual(find(tree, "n-conv-rows"), []);
  }
  assert.equal(textOf(find(convOf(undefined).tree, "n-view-title")), "会話");
  assert.equal(textOf(find(convOf({ id: "5", state: "wait", title: "月ごとの集計" }).tree, "n-view-title")), "月ごとの集計");
  // 消えた話題: 文と［右腕を開く］（canHand の時だけ）
  const gone = convOf({ id: "5", state: "missing", title: "会話", canHand: true });
  assert.equal(textOf(find(gone.tree, "n-conv-msg")), "この話題は開けません。");
  assert.equal(find(gone.tree, "n-conv-msg")[0]?.props["aria-busy"], undefined);
  const btn = find(gone.tree, "n-conv-btn");
  assert.deepEqual(btn.map((b) => [b.type, b.props.type, textOf(b)]), [["button", "button", "右腕を開く"]]);
  press(btn[0]);
  assert.deepEqual(gone.calls, ["hand"]);
  assert.deepEqual(find(convOf({ id: "5", state: "missing", title: "会話", canHand: false }).tree, "n-conv-btn"), []);
  // 開ける会話が無い（id が null）: 別の文でボタンなし
  const none = convOf({ id: null, state: "missing", title: "会話", canHand: false }).tree;
  assert.equal(textOf(find(none, "n-conv-msg")), "開ける会話がありません。");
  assert.deepEqual(find(none, "n-conv-btn"), []);
  // 空: 頭 + 文
  const empty = convOf(ready({ empty: true, intro: { kind: "topic", meta: null, title: "題" } })).tree;
  assert.equal(textOf(find(empty, "n-conv-msg")), "まだ何も書かれていません。");
  assert.equal(find(empty, "n-conv-intro").length, 1);
  assert.deepEqual(find(empty, "n-conv-rows"), []);
  // 手が無くても投げない
  press(find(expand(Conv({ view: { id: "5", state: "missing", title: "会話", canHand: true } })), "n-conv-btn")[0]);
});

/** 要素の木の形（型・children のほかの props・子）。関数は "fn" に */
function shapeOf(t: Tree | Tree[]): unknown {
  if (Array.isArray(t)) return t.map(shapeOf);
  if (typeof t === "string") return t;
  const props = Object.fromEntries(Object.entries(t.props).filter(([k]) => k !== "children").map(([k, v]) => [k, typeof v === "function" ? "fn" : v]));
  return [t.type, props, shapeOf(t.children)];
}

test("n-view: onScroll・over を渡さない時の木は 頭と包みと箱だけ。渡すと箱に onScroll、over は包みの中・箱の後ろ", () => {
  // 渡さない: 頭と、包み（.n-view-main）の中の箱だけ（箱の props は class だけ）
  const bare = expand(View({ title: "会話", children: "x" }));
  assert.deepEqual(shapeOf(bare), [
    ["section", { class: "n-view" }, [
      ["header", { class: "n-view-head" }, [["h1", { class: "n-view-title" }, ["会話"]]]],
      ["div", { class: "n-view-main" }, [["div", { class: "n-view-body" }, [["div", { class: "n-view-in" }, ["x"]]]]]],
    ]],
  ]);
  // 関数でない onScroll・空の over・空の foot は渡さないのと同じ
  for (const extra of [{ onScroll: "x" }, { over: null }, { over: false }, { foot: null }, { foot: false }, { onScroll: undefined, over: undefined, foot: undefined }]) {
    assert.deepEqual(shapeOf(expand(View({ title: "会話", children: "x", ...extra }))), shapeOf(bare), JSON.stringify(extra));
  }
  // 渡す: 箱の scroll で onScroll（event をそのまま）、over は包みの中・箱の後ろ
  const got: unknown[] = [];
  const over = { type: "button", props: { class: "o", children: "o" } };
  const sec = one(View({ title: "会話", onScroll: (e: unknown) => got.push(e), over, children: "x" }));
  const kids = sec.children.filter((c): c is El => typeof c !== "string");
  assert.deepEqual(kids.map((e) => classOf(e).join(" ")), ["n-view-head", "n-view-main"]);
  const main = kids[1] as El;
  assert.deepEqual(main.children.filter((c): c is El => typeof c !== "string").map((e) => classOf(e).join(" ")), ["n-view-body", "o"]);
  const body = find(main, "n-view-body")[0] as El;
  press(body, "onScroll", "ev");
  assert.deepEqual(got, ["ev"]);
  // over だけ: 箱に onScroll は付かない（undefined）。onScroll だけ: 包みの中に箱のほかは無い
  const onlyOver = one(View({ over, children: "x" }));
  assert.equal(find(onlyOver, "n-view-body")[0]?.props.onScroll, undefined);
  assert.equal(find(onlyOver, "o").length, 1);
  const onlyScroll = one(View({ onScroll: () => undefined, children: "x" }));
  assert.deepEqual(onlyScroll.children.filter((c): c is El => typeof c !== "string").map((e) => classOf(e).join(" ")), ["n-view-main"]);
  assert.deepEqual(find(onlyScroll, "n-view-main")[0]?.children.filter((c): c is El => typeof c !== "string").map((e) => classOf(e).join(" ")), ["n-view-body"]);
});

test("n-view: foot は箱の外、over は箱と同じ包みの中", () => {
  const over = { type: "button", props: { class: "o", children: "o" } };
  const foot = { type: "div", props: { class: "f", children: "f" } };
  const sec = one(View({ title: "会話", onScroll: () => undefined, over, foot, children: "x" }));
  const kids = sec.children.filter((c): c is El => typeof c !== "string");
  // 頭・包み・foot の順。foot は包みの後ろ（箱の外・包みの外）
  assert.deepEqual(kids.map((e) => classOf(e).join(" ")), ["n-view-head", "n-view-main", "f"]);
  const main = kids[1] as El;
  assert.deepEqual(main.children.filter((c): c is El => typeof c !== "string").map((e) => classOf(e).join(" ")), ["n-view-body", "o"]);
  assert.deepEqual(find(main, "f"), []);
  assert.deepEqual(find(find(sec, "n-view-body"), "o"), []);
  // 頭が無くても foot は包みの後ろ
  const bare = one(View({ foot, children: "x" }));
  assert.deepEqual(bare.children.filter((c): c is El => typeof c !== "string").map((e) => classOf(e).join(" ")), ["n-view-main", "f"]);
  // foot が無ければ包みのほかに何も無い（今と同じ）
  const none = one(View({ title: "会話", over, children: "x" }));
  assert.deepEqual(none.children.filter((c): c is El => typeof c !== "string").map((e) => classOf(e).join(" ")), ["n-view-head", "n-view-main"]);
});

test("n-conv: 上端の行は more でボタン・busy で読み込み中・none で出さない", () => {
  const rows = [{ key: 1, kind: "ai", blocks: [{ type: "paragraph", text: "x" }], end: null, refs: [] }];
  const more = convOf(ready({ older: "more", rows }));
  const top = find(more.tree, "n-conv-top");
  assert.equal(top.length, 1);
  const btn = find(top, "n-conv-btn");
  assert.deepEqual(btn.map((b) => [b.type, b.props.type, textOf(b)]), [["button", "button", "前の会話を読む"]]);
  press(btn[0]);
  assert.deepEqual(more.calls, ["older"]);
  // 上端の行は面の中の最初（頭・行より前）
  const conv = find(more.tree, "n-conv")[0] as El;
  assert.deepEqual(classOf(conv.children.find((c): c is El => typeof c !== "string") as El), ["n-conv-top"]);
  // more のボタンの形（type・class・押す口だけ）
  assert.deepEqual(shapeOf(btn), [["button", { type: "button", class: "n-conv-btn", onClick: "fn" }, ["前の会話を読む"]]]);
  // busy: 同じ button のまま（焦点を保つ）字を「読み込み中」にし、aria-disabled（disabled は付けない）。押す口は無い
  const busy = convOf(ready({ older: "busy", rows }));
  assert.deepEqual(find(busy.tree, "n-conv-top").length, 1);
  const wait = find(find(busy.tree, "n-conv-top"), "n-conv-btn");
  assert.deepEqual(shapeOf(wait), [["button", { type: "button", class: "n-conv-btn n-conv-wait", "aria-disabled": "true" }, ["読み込み中"]]]);
  assert.equal(wait[0]?.props.disabled, undefined);
  assert.equal(wait[0]?.props.onClick, undefined);
  assert.deepEqual(busy.calls, []);
  assert.deepEqual(find(busy.tree, "n-conv-msg"), []);
  // 同じ要素を使い回す（more と busy で同じ key）
  const keyOf = (o: string): unknown => {
    const top = Conv({ view: ready({ older: o, rows }), on: {} }) as { props: { children: unknown } };
    const found: unknown[] = [];
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (n && typeof n === "object" && "props" in n) {
        const v = n as { type: unknown; key?: unknown; props: Record<string, unknown> };
        if (v.type === "button" && String(v.props.class ?? "").includes("n-conv-btn")) found.push(v.key);
        if (typeof v.type === "function") walk((v.type as (p: unknown) => unknown)(v.props));
        else walk(v.props.children);
      }
    };
    walk(top);
    return found;
  };
  assert.deepEqual(keyOf("more"), ["older"]);
  assert.deepEqual(keyOf("busy"), ["older"]);
  for (const older of ["none", undefined, "x"]) assert.deepEqual(find(convOf(ready({ older, rows })).tree, "n-conv-top"), [], String(older));
  // 手が無くても投げない
  press(find(expand(Conv({ view: ready({ older: "more", rows }) })), "n-conv-btn")[0]);
});

test("n-conv: 「↓ 新しい返事」は below の時だけ箱の後ろに出て、押すと on.end。箱の scroll は on.scroll に箱を渡す", () => {
  const rows = [{ key: 1, kind: "ai", blocks: [{ type: "paragraph", text: "x" }], end: null, refs: [] }];
  const on = convOf(ready({ below: true, rows }));
  const btn = find(on.tree, "n-conv-new");
  assert.deepEqual(btn.map((b) => [b.type, b.props.type, textOf(b)]), [["button", "button", "↓ 新しい返事"]]);
  // 「↓」は字（アイコンを足さない）で、読み上げには出さない
  assert.deepEqual(byType(btn, "span").map((e) => [textOf(e), e.props["aria-hidden"]]), [["↓", "true"]]);
  assert.deepEqual(byType(btn, "svg"), []);
  // 箱の後ろ・箱と同じ包み（.n-view-main）の中（箱と一緒に送られない）
  const sec = find(on.tree, "n-view")[0] as El;
  const kids = sec.children.filter((c): c is El => typeof c !== "string");
  assert.deepEqual(kids.map((e) => classOf(e).join(" ")), ["n-view-head", "n-view-main"]);
  const main = kids[1] as El;
  assert.deepEqual(main.children.filter((c): c is El => typeof c !== "string").map((e) => classOf(e).join(" ")), ["n-view-body", "n-conv-new"]);
  assert.deepEqual(find(find(sec, "n-view-body"), "n-conv-new"), []);
  press(btn[0]);
  assert.deepEqual(on.calls, ["end"]);
  for (const below of [false, undefined, 1]) assert.deepEqual(find(convOf(ready({ below, rows })).tree, "n-conv-new"), [], String(below));
  // scroll: event の currentTarget の 3 つの数だけを渡す
  const body = find(on.tree, "n-view-body")[0];
  press(body, "onScroll", { currentTarget: { scrollTop: 10, clientHeight: 600, scrollHeight: 2000, other: 1 } });
  assert.deepEqual(on.calls, ["end", `scroll ${JSON.stringify({ scrollTop: 10, clientHeight: 600, scrollHeight: 2000 })}`]);
  // 読み込み中・消えた話題の面の箱には付けない（N1a-4 のまま）
  for (const view of [{ id: "5", state: "wait", title: "x" }, { id: "5", state: "missing", title: "会話", canHand: false }]) {
    assert.equal(find(convOf(view).tree, "n-view-body")[0]?.props.onScroll, undefined, view.state);
  }
  // 手が無くても投げない
  const bare = expand(Conv({ view: ready({ below: true, rows }) }));
  press(find(bare, "n-conv-new")[0]);
  press(find(bare, "n-view-body")[0], "onScroll", {});
});

test("n-shell: 会話のタブは会話の面、話題のタブは話題の面、タスクのタブはタスクの面、通知のタブは通知の面、あなたの番のタブはあなたの番の面", () => {
  const talk = ready({ rows: [{ key: 1, kind: "ai", blocks: [], end: null, refs: [{ id: "7", title: "庭", meta: "" }] }] });
  const s = shellOf({ talk });
  const main = find(s.tree, "n-main")[0] as El;
  assert.equal(textOf(find(main, "n-view-title")), "月ごとの集計");
  assert.equal(find(main, "n-conv").length, 1);
  assert.deepEqual(find(main, "n-soon"), []);
  // 札を押すと on.open、［右腕を開く］は on.hand
  press(find(main, "n-ref")[0]);
  assert.deepEqual(s.calls, ["open 7"]);
  const h = shellOf({ talk: { id: "5", state: "missing", title: "会話", canHand: true } });
  press(find(h.tree, "n-conv-btn")[0]);
  assert.deepEqual(h.calls, ["hand"]);
  // ［前の会話を読む］は on.older、「↓ 新しい返事」は on.end、箱の scroll は on.scroll（箱の 3 つの数）
  const r = shellOf({ talk: ready({ older: "more", below: true, rows: talk.rows }) });
  press(find(r.tree, "n-conv-btn")[0]);
  press(find(r.tree, "n-conv-new")[0]);
  press(find(r.tree, "n-view-body")[0], "onScroll", { currentTarget: { scrollTop: 5, clientHeight: 600, scrollHeight: 900 } });
  assert.deepEqual(r.calls, ["older", "end", `scroll ${JSON.stringify({ scrollTop: 5, clientHeight: 600, scrollHeight: 900 })}`]);
  // talk が無い時は読み込み中で、題は「会話」
  const bare = find(shellOf({ talk: null }).tree, "n-main");
  assert.equal(textOf(find(bare, "n-view-title")), "会話");
  assert.equal(textOf(find(bare, "n-conv-msg")), "読み込み中");
  // タスクのタブはタスクの面（talk を渡しても会話は出さない。tasks が無ければ読み込み中）
  const tm = find(shellOf({ route: tab("tasks"), base: tab("tasks"), talk }).tree, "n-main");
  assert.deepEqual(find(tm, "n-conv"), []);
  assert.deepEqual(find(tm, "n-soon"), []);
  assert.equal(textOf(find(tm, "n-view-title")), "タスク");
  assert.equal(textOf(find(tm, "n-tasks-msg")), "読み込み中");
  // 話題のタブは話題の面（topics が無ければ読み込み中）
  const pm = find(shellOf({ route: tab("topics"), base: tab("topics"), talk }).tree, "n-main");
  assert.deepEqual(find(pm, "n-conv"), []);
  assert.deepEqual(find(pm, "n-soon"), []);
  assert.equal(textOf(find(pm, "n-view-title")), "話題");
  assert.equal(textOf(find(pm, "n-tp-msg")), "読み込み中");
  // 通知のタブは通知の面（notices が無ければ読み込み中）
  const nm = find(shellOf({ route: tab("notices"), base: tab("notices"), talk }).tree, "n-main");
  assert.deepEqual(find(nm, "n-conv"), []);
  assert.deepEqual(find(nm, "n-soon"), []);
  assert.equal(textOf(find(nm, "n-view-title")), "通知");
  assert.equal(textOf(find(nm, "n-tasks-msg")), "読み込み中");
  // あなたの番のタブはあなたの番の面（turn が無ければ読み込み中。§4.6 の N3a）
  const um = find(shellOf({ route: tab("turn"), base: tab("turn"), talk }).tree, "n-main");
  assert.deepEqual(find(um, "n-conv"), []);
  assert.deepEqual(find(um, "n-soon"), []);
  assert.equal(textOf(find(um, "n-view-title")), "あなたの番");
  assert.equal(textOf(find(um, "n-tasks-msg")), "読み込み中");
  // 準備中のタブは残っていない（どのタブも面を持つ）
  for (const id of MAIN) assert.deepEqual(find(shellOf({ route: tab(id), base: tab(id), talk }).tree, "n-soon"), [], id);
  // 設定が重なっていても、下の会話の面はそのまま（inert）
  const lookMain = find(one(shellOf({ route: push("look"), base: tab("talk"), talk }).tree as unknown), "n-main")[0] as El;
  assert.equal(find(lookMain, "n-conv").length, 1);
  assert.equal(lookMain.props.inert, true);
  // つなぎ直しの間は面だけ
  const gate = shellOf({ gate: true, talk }).tree;
  assert.deepEqual(find(gate, "n-conv"), []);
  assert.equal(find(gate, "n-gate").length, 1);
});
test("Conv: 仮の行に「送っています」、入力欄は箱の外", () => {
  const rows = [
    { key: 1, kind: "me", text: "届いた" },
    { key: "s:1", kind: "me", text: "送っている\n2 行目", pending: true },
  ];
  const compose = composeView({ view: ready({ chan: "session" }), draft: "", sending: true, note: null, touch: false });
  const { tree, calls } = shellOf({ talk: ready({ rows, compose }) });
  const items = find(tree, "n-conv-me");
  // 仮の行: 「あなた」の後ろに「送っています」。文はそのまま（同じ class）。届いた行には無い
  assert.deepEqual(items.map((e) => [classOf(e).join(" "), textOf(find(e, "n-conv-who")), textOf(find(e, "n-conv-mt"))]), [
    ["n-conv-me", "あなた", "届いた"],
    ["n-conv-me", "あなた送っています", "送っている\n2 行目"],
  ]);
  assert.deepEqual(find(items[1] as El, "n-conv-state").map((e) => [e.type, textOf(e)]), [["span", "送っています"]]);
  assert.deepEqual(find(items[0] as El, "n-conv-state"), []);
  // 入力欄は面（section）の子で、包み（箱と「↓」）の後ろ。箱の中には無い
  const sec = find(tree, "n-view")[0] as El;
  assert.deepEqual(sec.children.filter((c): c is El => typeof c !== "string").map((e) => classOf(e).join(" ")), ["n-view-head", "n-view-main", "n-compose"]);
  assert.deepEqual(find(find(sec, "n-view-main"), "n-compose"), []);
  // 送っている最中は［送る］が押せない（title「送っています」）
  const btn = find(tree, "n-compose-send")[0] as El;
  assert.deepEqual([btn.props["aria-disabled"], btn.props.title], ["true", "送っています"]);
  // 打つ・押す・鍵は、会話の id を付けて Shell の口へ。鍵の戻り値（送った = 真）で改行を止める
  const ta = find(tree, "n-compose-ta")[0] as El;
  press(ta, "onInput", { currentTarget: { value: "打った" } });
  press(btn);
  const enter = { key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, isComposing: false, keyCode: 13, prevented: 0, preventDefault() { this.prevented++; } };
  press(ta, "onKeyDown", enter);
  const other = { ...enter, key: "a", prevented: 0, preventDefault() { this.prevented++; } };
  press(ta, "onKeyDown", other);
  assert.deepEqual(calls, ["input 5 打った", "send 5", "key 5 Enter", "key 5 a"]);
  assert.deepEqual([enter.prevented, other.prevented], [1, 0]);
  // Claude Code のチャンネルは入力欄の代わりに今の殻へのリンク
  const cc = shellOf({ talk: ready({ id: "42", rows, compose: composeView({ view: ready({ id: "42", chan: "cc" }), draft: "x" }) }) }).tree;
  assert.deepEqual(find(cc, "n-compose-ta"), []);
  assert.deepEqual(find(cc, "n-compose-link").map((e) => [e.type, e.props.href, textOf(e)]), [["a", "/static/v3.html#/ch/42", "今までの画面で開く"]]);
  assert.equal(textOf(find(cc, "n-compose-old")), "このセッションへは、今までの画面から送れます。今までの画面で開く");
  // compose が無い（読み込み中・消えた話題・配線が足していない）は入力欄を出さない
  for (const talk of [ready({ rows }), ready({ rows, compose: null }), { id: "5", state: "wait", title: "x", compose }, { id: "5", state: "missing", title: "会話", canHand: false, compose }]) {
    assert.deepEqual(find(shellOf({ talk }).tree, "n-compose"), [], JSON.stringify(talk));
  }
  // 手が無くても投げない（鍵は偽を返し、改行を止めない）
  const bare = expand(Conv({ view: ready({ rows, compose: composeView({ view: ready(), draft: "x" }) }) }));
  press(find(bare, "n-compose-ta")[0], "onInput", { currentTarget: { value: "y" } });
  press(find(bare, "n-compose-send")[0]);
  const lone = { ...enter, prevented: 0, preventDefault() { this.prevented++; } };
  press(find(bare, "n-compose-ta")[0], "onKeyDown", lone);
  assert.equal(lone.prevented, 0);
  const none = expand(Shell({ route: tab("talk"), base: tab("talk"), talk: ready({ rows, compose: composeView({ view: ready(), draft: "x" }) }) }));
  const lone2 = { ...enter, prevented: 0, preventDefault() { this.prevented++; } };
  press(find(none, "n-compose-ta")[0], "onKeyDown", lone2);
  assert.equal(lone2.prevented, 0);
});

test("Conv: 入力欄の焦点の出入りを on.focus・on.blur へ渡す", () => {
  const compose = composeView({ view: ready({ chan: "session" }), draft: "", sending: false, note: null, touch: true });
  // Conv だけ: 入力欄の onFocus・onBlur が Conv の口へ
  const calls: string[] = [];
  const conv = expand(Conv({ view: ready({ compose }), on: { focus: () => calls.push("focus"), blur: () => calls.push("blur") } }));
  const ta = find(conv, "n-compose-ta")[0] as El;
  press(ta, "onFocus");
  press(ta, "onBlur");
  assert.deepEqual(calls, ["focus", "blur"]);
  // Shell を通しても、配線の口へ届く
  const s = shellOf({ talk: ready({ compose }) });
  const sta = find(s.tree, "n-compose-ta")[0] as El;
  press(sta, "onFocus");
  press(sta, "onBlur");
  assert.deepEqual(s.calls, ["focus", "blur"]);
  // 手が無くても投げない
  const bare = expand(Conv({ view: ready({ compose }) }));
  press(find(bare, "n-compose-ta")[0], "onFocus");
  press(find(bare, "n-compose-ta")[0], "onBlur");
  const none = expand(Shell({ route: tab("talk"), base: tab("talk"), talk: ready({ compose }) }));
  press(find(none, "n-compose-ta")[0], "onFocus");
  press(find(none, "n-compose-ta")[0], "onBlur");
});

test("Shell: typing の時は下のタブが無く、クラスが付く", () => {
  const compose = composeView({ view: ready({ chan: "session" }), draft: "", sending: false, note: null, touch: true });
  const kids = (t: Tree[]): string[] => one(t as unknown).children.map((c) => (typeof c === "string" ? c : classOf(c)[0] ?? ""));
  const typing = one(shellOf({ talk: ready({ compose }), typing: true, band: "再起動中です" }).tree as unknown);
  assert.deepEqual(classOf(typing), ["n-shell", "n-shell-typing"]);
  assert.deepEqual(kids([typing]), ["n-band", "n-main"]);
  assert.deepEqual(find(typing, "n-tabs"), []);
  // 会話の面と入力欄はそのまま
  assert.equal(find(typing, "n-compose-ta").length, 1);
  // 真の時だけ（偽・無い・真でない値はタブを描く）
  for (const v of [false, undefined, 1, "true"]) {
    const root = one(shellOf({ talk: ready({ compose }), typing: v }).tree as unknown);
    assert.deepEqual(classOf(root), ["n-shell"], String(v));
    assert.equal(find(root, "n-tabs").length, 1, String(v));
  }
  // 押して入る画面が出ていても、打っている間はタブを描かない（配線は押して入る画面の間 typing を偽にする）
  const pushed = one(shellOf({ route: push("look"), base: tab("talk"), typing: true }).tree as unknown);
  assert.deepEqual(kids([pushed]), ["n-main", "n-push"]);
  // n-shell-typing の帯の下の余白は n-compose.css に在る
  assert.match(read("n-compose.css"), /\.n-shell-typing \.n-compose \{\s*padding-bottom: calc\(var\(--s2\) \+ var\(--safe-b\)\);/);
});

test("web n-shell: アイコンの id の表と n-icons.svg の symbol が同じ集まり", () => {
  const svg = read("n-icons.svg");
  const ids = [...svg.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1] ?? "");
  assert.deepEqual([...ids].sort(), [...ICON_NAMES].sort());
  assert.equal(new Set(ids).size, ids.length, "同じ id が 2 つ");
  assert.deepEqual([...ICON_NAMES], ["conv", "list", "next", "task", "bell", "back", "check", "send", "down", "search", "pin", "plus", "more", "out"]);
  // 中身: symbol は 24 の格子で、色と太さを書かない。script・on…=・外を指す href が無い
  assert.equal(svg.match(/<symbol\b/g)?.length, ids.length);
  for (const m of svg.matchAll(/<symbol\b[^>]*>/g)) assert.match(m[0], /^<symbol id="[a-z]+" viewBox="0 0 24 24">$/, m[0]);
  assert.doesNotMatch(svg, /<script|\son[a-z]+=|href="http|xlink:href|\b(?:fill|stroke|stroke-width|style)=/i);
  assert.match(svg, /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg">/);
  // Icon: 表に無い名前は描かない。大きさは決まったクラスだけ（知らない字は無しと同じ）
  for (const name of [...ICON_NAMES]) {
    const el = one(Icon({ name }));
    assert.equal(el.type, "svg");
    assert.equal(el.props["aria-hidden"], "true");
    assert.equal(el.props.focusable, "false");
    assert.deepEqual(classOf(el), ["n-ic"]);
    assert.deepEqual(useHref(el), [`/static/n-icons.svg#${name}`]);
  }
  for (const name of ["x", "", undefined, "toString", "constructor"]) assert.deepEqual(expand(Icon({ name })), [], String(name));
  const sizes: Array<[unknown, string[]]> = [
    [undefined, ["n-ic"]], ["tab", ["n-ic", "n-ic-tab"]], ["back", ["n-ic", "n-ic-back"]], ["s", ["n-ic", "n-ic-s"]], ["xs", ["n-ic", "n-ic-xs"]],
    ["m", ["n-ic"]], ["xl", ["n-ic"]], ["toString", ["n-ic"]], [1, ["n-ic"]],
  ];
  for (const [size, want] of sizes) assert.deepEqual(classOf(one(Icon({ name: "bell", size }))), want, String(size));
});

/** JS の字の部分（"…"・'…'・テンプレートの ${…} の外の字）。${…} の中は JS として読み直す（入れ子のテンプレートも）。コメントは先に剥がす */
function literalTexts(js: string): string[] {
  const src = stripJsComments(js);
  const out: string[] = [];
  /** ${ に入った時の、波括弧の深さ */
  const holes: number[] = [];
  let depth = 0;
  /** テンプレートの字を、閉じの ` か ${ まで読む。返すのは続きの位置 */
  const template = (from: number): number => {
    let buf = "";
    for (let j = from; j < src.length; j++) {
      const ch = src[j];
      if (ch === "\\") {
        buf += src[j + 1] ?? "";
        j++;
      } else if (ch === "`") {
        out.push(buf);
        return j + 1;
      } else if (ch === "$" && src[j + 1] === "{") {
        out.push(buf);
        holes.push(depth);
        depth++;
        return j + 2;
      } else buf += ch;
    }
    out.push(buf);
    return src.length;
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      let buf = "";
      let j = i + 1;
      for (; j < src.length && src[j] !== ch; j++) {
        if (src[j] === "\\") {
          buf += src[j + 1] ?? "";
          j++;
        } else buf += src[j];
      }
      out.push(buf);
      i = j + 1;
    } else if (ch === "`") i = template(i + 1);
    else if (ch === "{") {
      depth++;
      i++;
    } else if (ch === "}") {
      depth--;
      if (holes.length > 0 && holes[holes.length - 1] === depth) {
        holes.pop();
        i = template(i + 1);
      } else i++;
    } else i++;
  }
  return out;
}

test("web n-shell: 部品は hook を使わず、画面の語に「！」と英語の決まり文句が無い", () => {
  const N_JS = readdirSync(STATIC_DIR).filter((n) => /^n-.*\.js$/.test(n)).sort();
  const HOOK = /\buse(?:State|Effect|LayoutEffect|Ref|Memo|Callback|Reducer|Context|Id|ImperativeHandle|DebugValue|ErrorBoundary)\b/;
  // test/web-static.test.ts の画面の言葉の見張り（二重引用符だけを見る）と同じ語を、一重引用符・テンプレートの字にも当てる
  const TOOL_NAME = /\b[a-z]+_(add|list|complete|update|report|open|save|search|get|delete|forget|files|set|cancel)\b/;
  const HTTP_STATUS = /^[1-5]\d\d\s*[:：]|[（(][1-5]\d\d[）)]|\bHTTP\b/;
  const AVOID = /送信|キャンセル|クローズ|\bOK\b|--json|SELF_AGENT_|settings\.json/;
  for (const name of N_JS) assert.doesNotMatch(stripJsComments(read(name)), HOOK, name);
  // 字を見るのは画面を描く物（c-lib.js を読む n-*.js = 部品と入口）。計算とデータ層（n-calc・n-text・n-store）は画面の語を持たない（正規表現の ` も読み違える）
  const DRAW = N_JS.filter((name) => /from "\.\/c-lib\.js"/.test(read(name)));
  assert.deepEqual(DRAW.filter((name) => ["n-calc.js", "n-text.js", "n-store.js", "n-boot.js", "n-route.js", "n-pref.js"].includes(name)), []);
  for (const name of ["n-app.js", "n-tabs.js", "n-view.js", "n-pick.js", "n-look.js", "n-band.js", "n-gate.js", "n-shell.js", "n-icon.js", "n-conv.js", "n-tasks.js"]) assert.ok(DRAW.includes(name), name);
  for (const name of DRAW) {
    const js = read(name);
    for (const text of literalTexts(js)) {
      assert.doesNotMatch(text, /[！!]/, `${name}: ${text}`);
      assert.doesNotMatch(text, TOOL_NAME, `${name}: ${text}`);
      assert.doesNotMatch(text, HTTP_STATUS, `${name}: ${text}`);
      assert.doesNotMatch(text, AVOID, `${name}: ${text}`);
    }
  }
  // 部品の画面の語は literalTexts が拾う（拾えていなければ見張りが空回りする）
  const texts = (name: string): string => literalTexts(read(name)).join("\n");
  assert.match(texts("n-shell.js"), /この画面は準備中です。/);
  assert.match(texts("n-view.js"), /aria-label="戻る"/);
  assert.match(texts("n-band.js"), /再起動中です/);
  // 見張りが効く事: 一重引用符・テンプレートの字・入れ子のテンプレートを拾い、${…} の中の JS とコメントは拾わない
  const sample = "// 'コメント！'\nconst a = 'はい！';\nconst b = html`<p>${x ? \"OK\" : html`<i>あ!</i>`}</p>${!y && { k: 1 }}末尾`;\nif (!z) {}";
  assert.deepEqual(literalTexts(sample), ["はい！", "<p>", "OK", "<i>あ!</i>", "</p>", "末尾"]);
  assert.match("useState(0)", HOOK);
});

test("Shell: wide（1024px 以上。§4.6 の N6a）は 左 = 話題と足元の 通知・タスク、真ん中 = base の面、右 = あなたの番。下のタブは無い", () => {
  const calls: string[] = [];
  const on = Object.fromEntries(["tab", "talkBack", "open", "start"].map((k) => [k, (...args: unknown[]) => calls.push([k, ...args].join(" "))]));
  const badges = { turn: { count: 2 }, tasks: { count: 3 }, notices: { count: 0 } };
  const root = one(shellOf({ wide: true, badges, on }).tree as unknown);
  assert.deepEqual(classOf(root), ["n-shell", "n-shell-wide"]);
  assert.deepEqual(root.children.map((c) => (typeof c === "string" ? c : classOf(c).join("."))), ["n-col.n-col-l", "n-main", "n-col.n-col-r"]);
  assert.deepEqual(find(root, "n-tabs"), []);
  const [left, main, right] = root.children as El[];
  assert.equal(left?.type, "aside");
  assert.equal(right?.type, "aside");
  assert.equal(textOf(find(left as El, "n-view-title")), "話題");
  assert.equal(textOf(find(main as El, "n-view-title")), "会話");
  assert.equal(textOf(find(right as El, "n-view-title")), "あなたの番");
  // 会話の真ん中に「‹ 会話」は無い
  assert.deepEqual(find(root, "n-col-back"), []);
  // 足元: 通知・タスク の順で、数は 1 以上だけ（aria-label にも）。押すと tab(id)
  const go = find(left as El, "n-col-go");
  assert.deepEqual(go.map((b) => textOf(b)), ["通知", "タスク3"]);
  assert.deepEqual(go.map((b) => b.props["aria-label"] ?? null), [null, "タスク 3 件"]);
  assert.deepEqual(go.map((b) => b.props["aria-current"] ?? null), [null, null]);
  press(go[0]);
  press(go[1]);
  assert.deepEqual(calls, ["tab notices", "tab tasks"]);
  // 真ん中がタスク・通知: 頭の題の左に「‹ 会話」（押すと talkBack）。足元の今の行に aria-current
  for (const id of ["tasks", "notices"]) {
    calls.length = 0;
    const w = one(shellOf({ wide: true, route: tab(id), base: tab(id), on }).tree as unknown);
    const m = find(w, "n-main")[0] as El;
    assert.equal(textOf(find(m, "n-view-title")), TAB_TITLE[id]);
    const head = find(m, "n-view-head")[0] as El;
    assert.deepEqual(head.children.map((c) => (typeof c === "string" ? c : classOf(c)[0])), ["n-col-back", "n-view-title"]);
    assert.equal(textOf(find(m, "n-col-back")), "会話");
    press(find(m, "n-col-back")[0]);
    assert.deepEqual(calls, ["talkBack"]);
    assert.deepEqual(find(w, "n-col-go").map((b) => b.props["aria-current"] ?? null), id === "notices" ? ["page", null] : [null, "page"]);
  }
  // 押して入る画面: 3 本とも inert で、画面は根の最後
  const look = one(shellOf({ wide: true, route: push("look"), base: tab("talk"), on }).tree as unknown);
  const kids = look.children as El[];
  assert.deepEqual(kids.map((c) => c.props.inert ?? null), [true, true, true, null]);
  assert.deepEqual(classOf(kids[3] as El), ["n-push"]);
  // wide でない時は今までどおり（柱は無い）
  assert.deepEqual(find(shellOf({}).tree, "n-col"), []);
});

test("Shell: wide の右の柱は、あなたの番の面の下（同じ縦に送る箱の中）に動いている札（§4.6 の N6b）。札の口は liveStop・liveInput・liveSend・liveKey と open", () => {
  const calls: string[] = [];
  const on = Object.fromEntries(["open", "liveStop", "liveInput", "liveSend"].map((k) => [k, (...args: unknown[]) => calls.push([k, ...args].join(" "))]));
  const form = { kind: "input", id: "7", label: "庭の水やり に送る", placeholder: "この話題に送る", hint: "send", gate: "ok", title: null, count: null, note: null };
  const lives = { run: 1, wait: 0, cards: [{ id: "7", title: "庭の水やり", lines: [], now: "考えています", elapsed: "0:03", stop: { busy: false }, form }], waits: [] };
  const turn = { state: "ready", cards: [], replies: [], count: 0 };
  const root = one(shellOf({ wide: true, turn, lives, on }).tree as unknown);
  const right = find(root, "n-col-r")[0] as El;
  assert.equal(right.props["aria-label"], "あなたの番と動いている話題");
  const inner = find(right, "n-view-in")[0] as El;
  assert.deepEqual(inner.children.map((c) => (typeof c === "string" ? c : classOf(c)[0])), ["n-turns", "n-lv"]);
  press(find(right, "n-lv-t")[0]);
  press(find(right, "n-live-stop")[0]);
  (find(right, "n-lv-ta")[0]?.props.onInput as (e: unknown) => void)({ currentTarget: { value: "あ" } });
  press(find(right, "n-lv-send")[0]);
  assert.deepEqual(calls, ["open 7", "liveStop 7", "liveInput 7 あ", "liveSend 7"]);
  // 真ん中の会話（スマホの形も）には札を出さない
  assert.deepEqual(find(find(root, "n-main")[0] as El, "n-lv"), []);
  assert.deepEqual(find(shellOf({ turn, lives, route: tab("turn"), base: tab("turn"), on }).tree, "n-lv"), []);
});
