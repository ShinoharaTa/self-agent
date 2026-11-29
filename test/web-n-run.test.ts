import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { stripJsComments } from "./helpers/css.ts";
import { fakeEnv, flush, shellOf, type Mark } from "./helpers/n-env.ts";
import { find, textOf, type El } from "./helpers/vnode.ts";

// 新しい入口の配線（src/web/static/n-run.js の createApp。docs/plan/web-ui-home.md §4.6 の N1a-2）を、本物のデータ層と偽の通信・時計・履歴・保存・画面の上で動かす。
// 見るのは呼ばれた口と、env.draw に渡った props（木にするのは Shell）。時間は測らない（予約は鳴らすか、時刻を進めて鳴らす）
const STATIC_DIR = fileURLToPath(new URL("../src/web/static/", import.meta.url));
const read = (name: string): string => readFileSync(join(STATIC_DIR, name), "utf8");

// 状態と props は形がまちまちなので any で受ける
type Obj = Record<string, any>;
type App = {
  start(): boolean;
  on: Record<string, (...args: any[]) => void>;
  routeChanged(): void;
  keyDown(key: string): boolean;
  kept(key: string | null): void;
  shown(): void;
  schemeChanged(): void;
};
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const { createApp, PUSH_LEAVE_MS } = (await load("n-run.js")) as { createApp(env: Obj): App; PUSH_LEAVE_MS: number };
const { BAND_HOLD_MS } = (await load("n-band.js")) as { BAND_HOLD_MS: number };
const { THEME_KEY, COLOR_KEY } = (await load("n-pref.js")) as { THEME_KEY: string; COLOR_KEY: string };
const { POLL } = (await load("n-store.js")) as { POLL: Record<string, number> };

const tab = (name: string, id: string | null = null): Obj => ({ kind: "tab", tab: name, id });
const push = (name: string, id: string | null = null): Obj => ({ kind: "push", name, id });

/** 偽の env で createApp を作り、start する */
function boot(o: { hash?: string; mark?: Mark; kept?: Record<string, string>; visible?: boolean } = {}, routes: Record<string, unknown> = {}) {
  const f = fakeEnv(o);
  for (const [path, r] of Object.entries(routes)) f.http.routes.set(path, r as never);
  const app = createApp(f.env);
  const started = app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  return { ...f, app, started, last };
}

test("n-run: 起動すると 1 回描き、status を読む", async () => {
  const t = boot();
  assert.equal(t.started, true);
  assert.equal(t.draws.length, 1);
  assert.equal(t.http.gets("/api/status"), 1);
  assert.equal(t.page.paints.length, 1);
  assert.deepEqual(t.page.paints[0], { theme: null, color: null });
  assert.deepEqual(t.last().route, tab("talk"));
  // status が届いたら描き直す（status の購読）
  t.http.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: false }, bots: [{ isDefault: true, connected: false }] } });
  await t.clock.advance(POLL.STATUS);
  assert.equal(t.http.gets("/api/status"), 2);
  assert.equal(t.last().band, "Discord につながっていません");
  // 読むのは status だけ（ほかの種類を need に入れない）
  assert.deepEqual(t.http.calls.map((c) => `${c.method} ${c.path}`), ["GET /api/status", "GET /api/status"]);
});

test("n-run: 表に無い経路は今の入口へ送り、描かない", async () => {
  const t = boot({ hash: "#/settings" });
  await flush();
  assert.equal(t.started, false);
  assert.equal(t.nav.toOlds, 1);
  assert.equal(t.draws.length, 0);
  assert.equal(t.http.calls.length, 0);
  // 起動の後に hash を打ち替えても同じ
  const u = boot();
  u.nav.type("#/cc/1");
  u.app.routeChanged();
  assert.equal(u.nav.toOlds, 1);
  assert.equal(u.draws.length, 1);
});

test("n-run: 401 でつなぎ直しの面だけになり、Esc を聞かない", async () => {
  const t = boot({}, { "/api/status": { status: 401, body: { error: "unauthorized" } } });
  await flush();
  assert.equal(t.last().gate, true);
  const tree = shellOf(t.last());
  assert.equal(find(tree, "n-tabs").length, 0);
  assert.equal(find(tree, "n-band").length, 0);
  const btn = find(tree, "n-gate-btn")[0] as El;
  (btn.props.onClick as () => void)();
  assert.equal(t.nav.reopens, 1);

  // 設定を開いたまま 401: Esc は聞かず、経路も履歴も変わらない
  const u = boot({ hash: "#/look" });
  await flush();
  assert.equal(u.last().gate, false);
  u.http.routes.set("/api/status", { status: 401, body: { error: "unauthorized" } });
  await u.clock.advance(POLL.STATUS);
  assert.equal(u.last().gate, true);
  const drawn = u.draws.length;
  assert.equal(u.app.keyDown("Escape"), false);
  assert.deepEqual(u.last().route, push("look"));
  assert.equal(u.draws.length, drawn);
  assert.deepEqual([u.nav.backs, u.nav.replaces.length, u.nav.pushes.length], [0, 0, 0]);

  // つながっている間の Esc は閉じに行く（ほかのキー・タブの上では聞かない）
  const w = boot({ hash: "#/look" });
  await flush();
  assert.equal(w.app.keyDown("Enter"), false);
  assert.equal(w.app.keyDown("Escape"), true);
  assert.deepEqual(w.nav.replaces, [{ mark: null, hash: "" }]);
  const x = boot();
  assert.equal(x.app.keyDown("Escape"), false);
});

test("n-run: つながらない状態が 5 秒続いたら帯、戻ったら消す", async () => {
  const t = boot({}, { "/api/status": "throw" });
  await flush();
  assert.equal(t.store.get().conn, "offline");
  assert.equal(t.last().band, null);
  const job = t.clock.app.lastOf(BAND_HOLD_MS);
  assert.ok(job !== undefined, "帯のタイマーが無い");
  // 時刻は進めずにタイマーだけ鳴らす（鳴ったら時計によらず帯）
  await t.clock.ring(job.id);
  assert.equal(t.last().band, "サーバーにつながりません");
  assert.equal(textOf(find(shellOf(t.last()), "n-band")), "サーバーにつながりません");
  t.http.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: false } } });
  await t.clock.advance(POLL.RESTART_PROBE);
  assert.equal(t.store.get().conn, "ok");
  assert.equal(t.last().band, null);
  assert.ok(t.clock.app.clears.includes(job.id), "帯のタイマーの札で clear していない");
  // もう一度落ちたら、新しいタイマーから数え直す
  t.http.routes.set("/api/status", "throw");
  await t.clock.advance(POLL.STATUS);
  assert.equal(t.last().band, null);
  assert.notEqual(t.clock.app.lastOf(BAND_HOLD_MS)?.id, job.id);

  // 5 秒の前に戻った: 後でタイマーの時刻を過ぎても帯は出ない
  const u = boot({}, { "/api/status": "throw" });
  await flush();
  const early = u.clock.app.lastOf(BAND_HOLD_MS);
  assert.ok(early !== undefined);
  u.http.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: false } } });
  await u.clock.advance(POLL.RESTART_PROBE);
  assert.equal(u.store.get().conn, "ok");
  assert.equal(u.clock.pending(early.id), false);
  await u.clock.advance(BAND_HOLD_MS * 2);
  assert.deepEqual(u.draws.map((p) => p.band).filter((b) => b !== null), []);
});

test("n-run: 表に戻ったら読み直す", async () => {
  const t = boot();
  await flush();
  const before = t.http.gets("/api/status");
  t.page.shown = false;
  t.app.shown();
  await flush();
  assert.equal(t.counter.wakes, 0);
  assert.equal(t.http.gets("/api/status"), before);
  t.page.shown = true;
  t.app.shown();
  await flush();
  assert.equal(t.counter.wakes, 1);
  assert.equal(t.http.gets("/api/status"), before + 1);
});

test("n-run: ほかの窓が明るさ・色を替えたら付け直す", async () => {
  const t = boot({ kept: { [THEME_KEY]: "light" } });
  await flush();
  assert.deepEqual(t.last().pref, { theme: "light", color: "ai" });
  assert.deepEqual(t.page.paints.at(-1), { theme: "light", color: null });
  t.keep.map.set(THEME_KEY, "dark");
  t.app.kept(THEME_KEY);
  assert.deepEqual(t.page.paints.at(-1), { theme: "dark", color: null });
  assert.deepEqual(t.last().pref, { theme: "dark", color: "ai" });
  // 関わりの無い鍵では描かない・塗らない
  const drawn = t.draws.length;
  const painted = t.page.paints.length;
  t.keep.map.set(COLOR_KEY, "kaki");
  t.app.kept("self-agent-web:other");
  assert.equal(t.draws.length, drawn);
  assert.equal(t.page.paints.length, painted);
  // null（全部消した）は読み直す
  t.app.kept(null);
  assert.deepEqual(t.last().pref, { theme: "dark", color: "kaki" });
  assert.deepEqual(t.page.paints.at(-1), { theme: "dark", color: "kaki" });
  t.keep.map.clear();
  t.app.kept(COLOR_KEY);
  assert.deepEqual(t.last().pref, { theme: "system", color: "ai" });
  // OS の明暗が変わった: 塗り直すだけで描かない
  const drawn2 = t.draws.length;
  const painted2 = t.page.paints.length;
  t.app.schemeChanged();
  assert.equal(t.page.paints.length, painted2 + 1);
  assert.deepEqual(t.page.paints.at(-1), { theme: null, color: null });
  assert.equal(t.draws.length, drawn2);
});

test("n-run: 出の最中に来た 2 つ目の知らせは何もしない", async () => {
  const t = boot();
  await flush();
  t.last().on.look();
  assert.equal(t.page.holds, 1);
  assert.deepEqual(t.nav.pushes, [{ mark: { n: 1, under: tab("talk") }, hash: "#/look" }]);
  assert.deepEqual(t.last().route, push("look"));
  t.last().on.back();
  assert.equal(t.nav.backs, 1);
  const drawn = t.draws.length;
  // popstate と hashchange
  t.app.routeChanged();
  t.app.routeChanged();
  assert.equal(t.draws.length, drawn + 1);
  assert.equal(t.last().leaving, true);
  assert.deepEqual(t.last().route, push("look"));
  assert.equal(PUSH_LEAVE_MS, 400);
  const leave = t.clock.app.lastOf(PUSH_LEAVE_MS);
  assert.ok(leave !== undefined, "保険のタイマーが無い");
  // 出の最中は閉じに行かない: 戻るも Esc も、履歴に触らず描き直さない（Esc は聞いた事にして true）
  const during = t.draws.length;
  t.last().on.back();
  assert.equal(t.app.keyDown("Escape"), true);
  assert.deepEqual([t.nav.backs, t.nav.replaces.length, t.draws.length], [1, 0, during]);
  // 出の動きの終わりで終える（保険のタイマーは消す）
  t.last().on.gone();
  assert.ok(t.clock.app.clears.includes(leave.id), "保険のタイマーの札で clear していない");
  assert.equal(t.clock.pending(leave.id), false);
  assert.equal(t.last().leaving, false);
  assert.deepEqual(t.last().route, tab("talk"));
  assert.equal(t.page.backFocuses, 1);
  // 2 回目の終わりは何もしない
  const after = t.draws.length;
  t.last().on.gone();
  assert.equal(t.draws.length, after);
  assert.equal(t.page.backFocuses, 1);

  // 出の動きの終わりが来ない: 保険のタイマーで終える
  const u = boot();
  await flush();
  u.last().on.look();
  u.last().on.back();
  u.app.routeChanged();
  assert.equal(u.last().leaving, true);
  const timer = u.clock.app.lastOf(PUSH_LEAVE_MS);
  assert.ok(timer !== undefined);
  await u.clock.ring(timer.id);
  assert.equal(u.last().leaving, false);
  assert.deepEqual(u.last().route, tab("talk"));
  assert.equal(u.page.backFocuses, 1);
});

test("n-run: 出の最中に別の経路へ移ると、出を先に終える", async () => {
  const t = boot();
  await flush();
  t.last().on.look();
  t.last().on.back();
  t.app.routeChanged();
  assert.equal(t.last().leaving, true);
  t.nav.type("#/topics");
  t.app.routeChanged();
  assert.deepEqual(t.last().route, tab("topics"));
  assert.equal(t.last().leaving, false);
  assert.equal(t.page.backFocuses, 1);
});

test("n-run: タブは履歴を置き換え、押して入る画面は積む", async () => {
  const t = boot();
  await flush();
  const on = t.last().on;
  on.tab("topics");
  assert.deepEqual(t.nav.replaces.at(-1), { mark: null, hash: "#/topics" });
  assert.deepEqual(t.last().route, tab("topics"));
  // 同じタブ・知らないタブは何もしない
  const drawn = t.draws.length;
  on.tab("topics");
  on.tab("zzz");
  assert.equal(t.draws.length, drawn);
  assert.equal(t.nav.replaces.length, 1);
  on.tab("talk");
  assert.deepEqual(t.nav.replaces.at(-1), { mark: null, hash: "" });
  assert.deepEqual(t.last().route, tab("talk"));
  on.look();
  assert.deepEqual(t.nav.pushes, [{ mark: { n: 1, under: tab("talk") }, hash: "#/look" }]);
  assert.equal(t.page.focusPushes, 1);
  // 押して入る画面の間のタブ・もう一度開くは何もしない
  const drawn2 = t.draws.length;
  on.tab("tasks");
  on.look();
  assert.equal(t.draws.length, drawn2);
  assert.equal(t.nav.replaces.length, 2);
  assert.equal(t.nav.pushes.length, 1);
});

test("n-run: タブから hash を打って開いた画面は、来た元のタブへ帰る", async () => {
  const t = boot({ hash: "#/turn" });
  await flush();
  t.nav.type("#/look");
  t.app.routeChanged();
  assert.deepEqual(t.nav.replaces, [{ mark: { n: 1, under: tab("turn") }, hash: "#/look" }]);
  assert.deepEqual(t.last().route, push("look"));
  assert.deepEqual(t.last().base, tab("turn"));
  assert.equal(t.page.focusPushes, 1);
  t.last().on.back();
  assert.equal(t.nav.backs, 1);
  t.app.routeChanged();
  t.last().on.gone();
  assert.deepEqual(t.last().route, tab("turn"));

  // 印の在る履歴で起動した（読み直した）時も、下は来た元のタブ
  const u = boot({ hash: "#/look", mark: { n: 1, under: tab("tasks") } });
  assert.deepEqual(u.last().base, tab("tasks"));
  u.last().on.back();
  assert.equal(u.nav.backs, 1);
  assert.equal(u.nav.replaces.length, 0);
});

test("n-run: 直に開いた押して入る画面は、閉じると下のタブへ置き換える", async () => {
  const t = boot({ hash: "#/look" });
  await flush();
  assert.equal(t.page.focusPushes, 1);
  assert.deepEqual(t.last().base, tab("talk"));
  t.last().on.back();
  assert.equal(t.nav.backs, 0);
  assert.deepEqual(t.nav.replaces, [{ mark: null, hash: "" }]);
  assert.equal(t.last().leaving, true);
  t.last().on.gone();
  assert.deepEqual(t.last().route, tab("talk"));
  assert.equal(t.last().leaving, false);
});

test("n-run: 描き・焦点・履歴は決まった順に呼ぶ（開く・hash で移る・出の終わり）", async () => {
  // ［設定］を開く: 焦点を覚える → 履歴に積む → 描く → 戻るへ
  const t = boot();
  await flush();
  let from = t.log.length;
  t.last().on.look();
  assert.deepEqual(t.log.slice(from), ["holdFocus", "push", "draw", "focusPush"]);
  // 出の終わり: 描く → 焦点を戻す
  t.last().on.back();
  t.app.routeChanged();
  from = t.log.length;
  t.last().on.gone();
  assert.deepEqual(t.log.slice(from), ["draw", "backFocus"]);
  // 保険のタイマーで終わる時も同じ
  t.last().on.look();
  t.last().on.back();
  t.app.routeChanged();
  const timer = t.clock.app.lastOf(PUSH_LEAVE_MS);
  assert.ok(timer !== undefined);
  from = t.log.length;
  await t.clock.ring(timer.id);
  assert.deepEqual(t.log.slice(from), ["draw", "backFocus"]);
  // hash で押して入る画面へ移る: （印を付ける →）描く → 戻るへ
  from = t.log.length;
  t.nav.type("#/look");
  t.app.routeChanged();
  assert.deepEqual(t.log.slice(from), ["replace", "draw", "focusPush"]);
  const u = boot({ hash: "#/turn" });
  await flush();
  from = u.log.length;
  u.nav.go("#/look", { n: 1, under: tab("turn") });
  u.app.routeChanged();
  assert.deepEqual(u.log.slice(from), ["draw", "focusPush"]);
});

test("n-run: ［設定］をほかのタブから開くと、下はそのタブ", async () => {
  const t = boot();
  await flush();
  t.last().on.tab("topics");
  t.last().on.look();
  assert.deepEqual(t.last().base, tab("topics"));
  assert.deepEqual(t.nav.pushes, [{ mark: { n: 1, under: tab("topics") }, hash: "#/look" }]);
});

test("n-run: 押して入る画面から hash で別の押して入る画面へ移ると、出を挟まず、下は会話のタブで印を付けない", async () => {
  const t = boot();
  await flush();
  t.last().on.tab("topics");
  t.last().on.look();
  assert.deepEqual(t.last().base, tab("topics"));
  const replaces = t.nav.replaces.length;
  t.nav.type("#/new");
  t.app.routeChanged();
  assert.deepEqual(t.last().route, push("new"));
  assert.equal(t.last().leaving, false);
  assert.deepEqual(t.last().base, tab("talk"));
  assert.equal(t.nav.replaces.length, replaces);
  // 印が無いので、閉じると下の会話のタブへ置き換える
  t.last().on.back();
  assert.equal(t.nav.backs, 0);
  assert.deepEqual(t.nav.replaces.at(-1), { mark: null, hash: "" });
});

test("n-run: 印の在る履歴の項へ進むと、下は印の under", async () => {
  const t = boot({ hash: "#/turn" });
  await flush();
  t.nav.go("#/look", { n: 1, under: tab("tasks") });
  t.app.routeChanged();
  assert.deepEqual(t.last().route, push("look"));
  assert.deepEqual(t.last().base, tab("tasks"));
  assert.equal(t.nav.replaces.length, 0);
  t.last().on.back();
  assert.equal(t.nav.backs, 1);
});

test("n-run: 出の最中の下のタブは、出た後のタブ", async () => {
  const t = boot();
  await flush();
  t.last().on.look();
  t.nav.type("#/topics");
  t.app.routeChanged();
  assert.equal(t.last().leaving, true);
  assert.deepEqual(t.last().route, push("look"));
  assert.deepEqual(t.last().base, tab("topics"));
  t.last().on.gone();
  assert.deepEqual(t.last().route, tab("topics"));
});

test("n-run: 出の最中でない時、同じ経路の知らせは描き直さない", async () => {
  const t = boot({ hash: "#/topics" });
  await flush();
  const drawn = t.draws.length;
  t.app.routeChanged();
  t.app.routeChanged();
  assert.equal(t.draws.length, drawn);
  assert.equal(t.page.focusPushes, 0);
});

test("n-run: n が 1 でない印は、この入口の印として読まない", async () => {
  const t = boot({ hash: "#/look", mark: { n: 2, under: tab("tasks") } });
  await flush();
  assert.deepEqual(t.last().base, tab("talk"));
  t.last().on.back();
  assert.equal(t.nav.backs, 0);
  assert.deepEqual(t.nav.replaces, [{ mark: null, hash: "" }]);
});

test("n-run: 帯のタイマーより先に描き直した時は、つながらない長さで帯を決める", async () => {
  const t = boot({}, { "/api/status": "throw" });
  await flush();
  const job = t.clock.app.lastOf(BAND_HOLD_MS);
  assert.ok(job !== undefined);
  // タイマーが遅れて、まだ鳴っていない端末: ほかの理由の描き直しでも、5 秒に届けば帯
  t.clock.late(BAND_HOLD_MS - 1);
  t.app.kept(null);
  assert.equal(t.last().band, null);
  t.clock.late(1);
  t.app.kept(null);
  assert.equal(t.last().band, "サーバーにつながりません");
  assert.equal(t.clock.pending(job.id), true);
});

test("n-run: 覚えられない端末でも、その画面の間は替わる", async () => {
  const t = boot();
  await flush();
  t.keep.fail = true;
  assert.doesNotThrow(() => t.last().on.theme("dark"));
  assert.deepEqual(t.last().pref, { theme: "dark", color: "ai" });
  assert.deepEqual(t.page.paints.at(-1), { theme: "dark", color: null });
  t.last().on.color("wakatake");
  assert.deepEqual(t.last().pref, { theme: "dark", color: "wakatake" });
  assert.equal(t.keep.map.size, 0);
  // 覚えられる端末では覚える（知らない字は既定に直して）
  t.keep.fail = false;
  t.last().on.theme("purple");
  assert.equal(t.keep.map.get(THEME_KEY), "system");
  assert.deepEqual(t.last().pref, { theme: "system", color: "wakatake" });
});

test("n-run: 購読者（描き直し）が投げても読み直しは止まらない", async () => {
  let n = 0;
  const t = boot({}, { "/api/status": () => ({ status: 200, body: { stopping: false, github: { enabled: false }, n: ++n } }) });
  await flush();
  const drawn = t.draws.length;
  t.drawFail.left = 1;
  await t.clock.advance(POLL.STATUS);
  assert.equal(t.errors.length, 1);
  assert.equal(t.draws.length, drawn);
  await t.clock.advance(POLL.STATUS);
  assert.equal(t.draws.length, drawn + 1);
  assert.equal(t.http.gets("/api/status"), 3);
});

test("n-run: 画面の語が無く、読むのは 帯・設定・経路 の 3 つだけ", () => {
  const src = read("n-run.js");
  const js = stripJsComments(src);
  assert.deepEqual([...js.matchAll(/\bfrom\s*(["'])([^"']+)\1/g)].map((m) => m[2]), ["./n-band.js", "./n-pref.js", "./n-route.js"]);
  assert.doesNotMatch(js, /\bimport\s*\(/);
  assert.doesNotMatch(js, /\b(document|window|globalThis|location|history|localStorage|sessionStorage|navigator|matchMedia|fetch|setTimeout|setInterval|requestAnimationFrame|Date)\b/);
  // 頭の階層は コメント・import・export・const・function だけ（読み込んだだけで何も起きない）
  const top = src.split("\n").filter((line) => /^\S/.test(line) && !/^\}/.test(line));
  assert.deepEqual(top.filter((line) => !/^(\/\/|\/\*\*|\s*\*|import |export (const|function) |const |function )/.test(line)), []);
  // 描くのは n-app.js（部品・描く道具を読まない）
  assert.doesNotMatch(js, /\b(html|render|Shell)\b/);
});
