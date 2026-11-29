import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import vm from "node:vm";

// 新しい入口の骨（docs/plan/web-ui-home.md §4.5 の N0b）: 経路・明るさと色・状態の帯の字。部品は import して呼び、要素の木にして見る。
// 入口（n-app.js）は画面に触るので Node では動かさない（動きは scripts/ui-shots.ts の新しい入口の段が見る）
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
    ["#/look", push("look")],
    ["#/ch/42/place", push("place", "42")],
    ...[
      "#/settings", "#/usage", "#/files/x", "#/cc/1", "#/knowledge", "#/memories", "#/devlog", "#/status", "#/reminders", "#/github",
      "#/ch/abc", "#/ch/", "#/ch/1/x", "#/ch/1/", "#/ch/1/place/", "#/ch/12345678901234567890123456", "#/ch/-1", "#/ch/1.5",
      "#/topics/", "#/TOPICS", "#/Look", "#/new?x", "#/look#", "#/talk", "#/place", "#topics", "##/topics", "#//topics", "#/ ", " #/topics",
    ].map((h): [string, Route] => [h, LEGACY]),
  ];
  for (const [hash, want] of cases) {
    assert.deepEqual(route.parseRoute(hash), want, hash);
    // # 無しでも同じ答え
    if (hash.startsWith("#") && !hash.startsWith("##")) assert.deepEqual(route.parseRoute(hash.slice(1)), want, `${hash} の # 無し`);
  }
  // 字でない物
  for (const v of [null, undefined, 1, {}, ["#/topics"]]) assert.deepEqual(route.parseRoute(v), LEGACY, String(v));
  assert.deepEqual(route.PUSH_TITLE, { new: "話題を始める", look: "設定", place: "場所を替える" });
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
    [push("look"), "#/look"],
    [push("place", "9"), "#/ch/9/place"],
  ];
  for (const [r, hash] of cases) {
    assert.equal(route.hashOf(r), hash, JSON.stringify(r));
    assert.deepEqual(route.parseRoute(route.hashOf(r)), r, JSON.stringify(r));
  }
  // legacy と形の違う値は空の字（会話へ）
  for (const r of [LEGACY, null, undefined, {}, tab("x"), tab("topics", "1"), tab("talk", "abc"), push("x"), push("new", "1"), push("place"), push("place", "a")]) {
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
});
