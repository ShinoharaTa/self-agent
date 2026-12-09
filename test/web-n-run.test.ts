import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { stripJsComments } from "./helpers/css.ts";
import { fakeEnv, flush, shellOf, type Box, type Fit, type Mark } from "./helpers/n-env.ts";
import { find, textOf, type El } from "./helpers/vnode.ts";

// 新しい入口の配線（src/web/static/n-run.js の createApp。docs/plan/web-ui-home.md §4.6 の N1a-2）を、本物のデータ層と偽の通信・時計・履歴・保存・画面の上で動かす。
// 見るのは呼ばれた口と、env.draw に渡った props（木にするのは Shell）。時間は測らない（予約は鳴らすか、時刻を進めて鳴らす）
const STATIC_DIR = fileURLToPath(new URL("../src/web/static/", import.meta.url));
const read = (name: string): string => readFileSync(join(STATIC_DIR, name), "utf8");

// 状態と props は形がまちまちなので any で受ける
type Obj = Record<string, any>;
type App = {
  start(): boolean;
  on: Record<string, (...args: any[]) => any>;
  routeChanged(): void;
  keyDown(key: string, composing?: boolean, mods?: unknown): boolean;
  kept(key: string | null): void;
  shown(): void;
  schemeChanged(): void;
  resized(): void;
  viewport(): void;
  widened(): void;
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
function boot(o: { hash?: string; mark?: Mark; kept?: Record<string, string>; visible?: boolean; touch?: boolean; wide?: boolean; mac?: boolean } = {}, routes: Record<string, unknown> = {}) {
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
  // 読むのは status と一覧と、下のタブの数のための開いているタスクと日付・知らせだけ（空の経路は、一覧が届いて右腕が決まるまで会話を読まない。§4.6 の N4a・N4b。GitHub は無効なので読まない）
  assert.deepEqual(t.http.calls.slice(0, 2).map((c) => `${c.method} ${c.path}`), ["GET /api/status", "GET /api/topics"]);
  assert.deepEqual([...new Set(t.http.calls.map((c) => `${c.method} ${c.path.split("?")[0]}`))].sort(), ["GET /api/notices", "GET /api/reminders/fired", "GET /api/status", "GET /api/tasks", "GET /api/topics", "GET /api/usage"]);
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

test("n-run: 入れ替え S の後の今までのリンク: #/ch/<id> は新しい入口でその会話、今の殻だけの道は /static/v3.html の同じ hash へ（web-ui-home.md §4.7）", async () => {
  const R = (await load("n-route.js")) as { parseRoute(hash: string): Obj; oldHref(hash: string): string };
  assert.deepEqual(R.parseRoute("#/ch/123"), tab("talk", "123"));
  for (const hash of ["#/settings", "#/reminders", "#/memories", "#/github", "#/knowledge", "#/usage", "#/status", "#/devlog", "#/ch/5/x"]) {
    assert.deepEqual(R.parseRoute(hash), { kind: "legacy" }, hash);
    assert.equal(R.oldHref(hash), "/static/v3.html" + hash, hash);
  }
  // 送るのは今の hash を付けた置き換え（履歴に新しい入口を残さない）
  assert.match(stripJsComments(read("n-app.js")), /toOld: \(\) => location\.replace\(oldHref\(location\.hash\)\)/);
  const t = boot({ hash: "#/settings" });
  await flush();
  assert.deepEqual([t.nav.toOlds, t.started], [1, false]);
  const u = boot({ hash: "#/ch/123" });
  assert.deepEqual([u.nav.toOlds, u.last().route], [0, tab("talk", "123")]);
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

test("n-run: 画面の語が無く、読むのは カード・帯・計算・動いている・通知の面の形・「この話題」の形・`⋯` の行と場所を替えるの形・設定の場所の担当の形・設定・経路・送る・話題を始めるの形・取り込みの形・会話の面の形・タスクの面の形・時刻・話題の面の形・あなたの番の面の形・あなたの番で答える・1 段の形 の 20 だけ", () => {
  const src = read("n-run.js");
  const js = stripJsComments(src);
  assert.deepEqual([...js.matchAll(/\bfrom\s*(["'])([^"']+)\1/g)].map((m) => m[2]), ["./n-ask.js", "./n-band.js", "./n-calc.js", "./n-live.js", "./n-notice.js", "./n-op.js", "./n-place.js", "./n-place-set.js", "./n-pref.js", "./n-route.js", "./n-send.js", "./n-start.js", "./n-strip.js", "./n-take.js", "./n-talk.js", "./n-task.js", "./n-time.js", "./n-topic.js", "./n-turn.js", "./n-turn-ask.js"]);
  assert.doesNotMatch(js, /\bimport\s*\(/);
  assert.doesNotMatch(js, /\b(document|window|globalThis|location|history|localStorage|sessionStorage|navigator|matchMedia|fetch|setTimeout|setInterval|requestAnimationFrame|Date)\b/);
  // 頭の階層は コメント・import・export・const・function だけ（読み込んだだけで何も起きない）
  const top = src.split("\n").filter((line) => /^\S/.test(line) && !/^\}/.test(line));
  assert.deepEqual(top.filter((line) => !/^(\/\/|\/\*\*|\s*\*|import |export (const|function) |const |function )/.test(line)), []);
  // 描くのは n-app.js（部品・描く道具を読まない）
  assert.doesNotMatch(js, /\b(html|render|Shell)\b/);
});

// ===== 会話のタブ（§4.6 の N1a-4）。右腕は "100"、話題は "5"・"7"、開けない会話は "404"（ID・本文は作り物） =====
const HAND = "100";
const topicsBody = (): Obj => ({
  groups: [],
  topics: [
    { id: "ch:5", title: "月ごとの集計", group: "project", place: { dir: "kakeibo" }, persona: null, mark: null, state: "active" },
    { id: "ch:7", title: "庭の水やり", group: "general", place: { dir: null }, persona: null, mark: "turn", state: "waiting" },
  ],
  turnIds: [],
  rightHands: [{ id: `ch:${HAND}`, title: "右腕" }],
  reads: {},
});
const row = (id: number, kind: string, text: string, o: Obj = {}): Obj => ({ id, at: "2026-11-28T01:00:00.000Z", kind, source: null, persona: null, text, outcome: null, steps: null, toolCalls: null, durationMs: null, messageId: null, link: null, ...o });

/** 会話の作り物（チャンネル → 行）と、開けない会話の集まり。道の表（boot の routes）を返す */
function talkWorld() {
  const db: Record<string, Obj[]> = {
    [HAND]: [row(1, "owner", "庭の話はどこまで？"), row(2, "agent", "<#7> で、あなたの番です。", { outcome: "done", steps: ["topic_list"], toolCalls: 1, durationMs: 4000 })],
    "5": [row(20, "owner", "合計がずれる"), row(21, "agent", "調べます。")],
    "7": [row(10, "owner", "水やりの記録を見せて"), row(11, "agent", "見せます。")],
  };
  const turnsOf = (id: string) => (path: string) => {
    if (!Object.hasOwn(db, id)) return { status: 404, body: { error: "not_found" } };
    const q = new URLSearchParams(path.split("?")[1] ?? "");
    const all = db[id] ?? [];
    const after = q.get("after");
    const before = q.get("before");
    // before= は前の 50 件と、まだ前が在るか（サーバーの hasMore は before の時だけ意味が在る）
    const older = before !== null ? all.filter((r) => r.id < Number(before)) : [];
    const turns = before !== null ? older.slice(-50) : after !== null ? all.filter((r) => r.id > Number(after)) : all.slice(-50);
    return { status: 200, body: { channel: { id, kind: "session", name: `ch-${id}`, title: "" }, turns, hasMore: before !== null && older.length > 50 } };
  };
  const routes: Record<string, unknown> = { "/api/topics": { status: 200, body: topicsBody() } };
  for (const id of [HAND, "5", "7", "404"]) {
    routes[`/api/channels/${id}/turns`] = turnsOf(id);
    // 既読（§4.6 の N1a-5）: 送った値はサーバーの応答に入れない（手元の見た行は進んだまま）
    routes[`/api/topics/ch:${id}/read`] = { status: 200, body: { ok: true } };
  }
  return { db, routes };
}
/** その会話の行の GET の数 */
const turnGets = (t: { http: { gets(path: string): number } }, id: string): number => t.http.gets(`/api/channels/${id}/turns`);
/** 最後の props の会話の面で、class が cls の要素を押す */
function pressIn(t: { last(): Obj }, cls: string, i = 0): void {
  const el = find(shellOf(t.last()), cls)[i];
  assert.ok(el !== undefined, `${cls} が無い`);
  (el.props.onClick as () => void)();
}

test("n-run: #/ch/5 で起動すると、その会話と一覧を読む", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/5" }, w.routes);
  const paths = t.http.calls.map((c) => `${c.method} ${c.path}`);
  assert.ok(paths.includes("GET /api/channels/5/turns?limit=50"), paths.join(","));
  assert.ok(paths.includes("GET /api/topics"), paths.join(","));
  // 届く前は読み込み中
  assert.equal(t.draws[0]?.talk.state, "wait");
  await flush();
  const talk = t.last().talk;
  assert.deepEqual([talk.id, talk.state, talk.title, talk.rows.length], ["5", "ready", "月ごとの集計", 2]);
  assert.equal(turnGets(t, HAND), 0);
  // 経路はそのまま（置き換えない）
  assert.deepEqual([t.nav.replaces.length, t.nav.pushes.length], [0, 0]);
});

test("n-run: 空の経路は、一覧が届いてから右腕を読む", async () => {
  const w = talkWorld();
  let up = false;
  w.routes["/api/topics"] = () => (up ? { status: 200, body: topicsBody() } : { status: 503, body: { error: "x" } });
  const t = boot({}, w.routes);
  await flush();
  assert.equal(t.last().talk.state, "wait");
  assert.equal(t.http.calls.filter((c) => c.path.includes("/turns")).length, 0);
  up = true;
  // 表に戻った合図で一覧を読み直す（前の一覧の読みから TOPICS_GAP 空ける）
  t.app.shown();
  await t.clock.advance(POLL.TOPICS_GAP);
  assert.equal(turnGets(t, HAND), 1);
  const talk = t.last().talk;
  assert.deepEqual([talk.id, talk.state, talk.hand, talk.intro?.kind], [HAND, "ready", true, "hand"]);
  // 右腕の id は URL に書かない
  assert.equal(t.nav.hash(), "");
  assert.deepEqual([t.nav.replaces.length, t.nav.pushes.length], [0, 0]);
});

test("n-run: 新しい行が届くと描き直す", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  assert.equal(t.last().talk.rows.length, 2);
  w.db["7"]?.push(row(12, "agent", "もう 1 つ。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.ok(t.http.calls.some((c) => c.path === "/api/channels/7/turns?after=11&limit=50"));
  assert.equal(t.last().talk.rows.length, 3);
});

test("n-run: 会話を替えると前の会話を読まず、前の会話の変化では描かない", async () => {
  const w = talkWorld();
  // 右腕は前の行が残っている会話（前の 50 件を読める）
  const many = Array.from({ length: 60 }, (_, i) => row(i + 1, "owner", `${i + 1} 番目`));
  w.db[HAND] = [...many, row(61, "agent", "<#7> です。")];
  w.routes[`/api/channels/${HAND}/turns`] = (path: string) => {
    const q = new URLSearchParams(path.split("?")[1] ?? "");
    const all = w.db[HAND] ?? [];
    const before = q.get("before");
    const after = q.get("after");
    const turns = before !== null ? all.filter((r) => r.id < Number(before)).slice(-50) : after !== null ? all.filter((r) => r.id > Number(after)) : all.slice(-50);
    return { status: 200, body: { channel: null, turns, hasMore: before !== null && all.filter((r) => r.id < Number(before)).length > 50 } };
  };
  const t = boot({}, w.routes);
  await flush();
  assert.equal(t.last().talk.id, HAND);
  pressIn(t, "n-ref");
  assert.deepEqual(t.nav.pushes, [{ mark: null, hash: "#/ch/7" }]);
  await flush();
  assert.equal(t.last().talk.id, "7");
  const hand = turnGets(t, HAND);
  const seven = turnGets(t, "7");
  await t.clock.advance(POLL.TURNS_IDLE * 2);
  assert.equal(turnGets(t, HAND), hand);
  assert.ok(turnGets(t, "7") > seven);
  // 残した右腕の行が変わっても描かない（購読を外した）
  const drawn = t.draws.length;
  await t.store.older(HAND);
  await flush();
  assert.equal(t.store.get().turns[HAND].turns.length, 61);
  assert.equal(t.draws.length, drawn);
});

test("n-run: 札は履歴に積み、戻ると前の会話", async () => {
  const t = boot({}, talkWorld().routes);
  await flush();
  pressIn(t, "n-ref");
  await flush();
  assert.deepEqual(t.nav.pushes, [{ mark: null, hash: "#/ch/7" }]);
  assert.equal(t.nav.replaces.length, 0);
  assert.equal(t.last().talk.id, "7");
  const from = t.draws.length;
  t.nav.back();
  t.app.routeChanged();
  // 戻った最初の描きから読めた右腕（読み込み中を挟まない）
  assert.deepEqual(t.draws.slice(from).map((p) => [p.talk.id, p.talk.state]), [[HAND, "ready"]]);
  assert.equal(t.nav.hash(), "");
  // 今開いている会話そのものを指す札は何もしない
  const pushes = t.nav.pushes.length;
  t.last().on.open(HAND);
  t.last().on.open("x");
  assert.equal(t.nav.pushes.length, pushes);
});

test("n-run: ほかのタブに居る間は会話を読まず、帰ると読んでいた会話", async () => {
  const t = boot({}, talkWorld().routes);
  await flush();
  pressIn(t, "n-ref");
  await flush();
  t.last().on.tab("tasks");
  assert.equal(t.last().talk, null);
  const seven = turnGets(t, "7");
  await t.clock.advance(POLL.TURNS_IDLE * 2);
  assert.equal(turnGets(t, "7"), seven);
  t.last().on.tab("talk");
  assert.deepEqual(t.nav.replaces.at(-1), { mark: null, hash: "#/ch/7" });
  assert.deepEqual(t.last().route, tab("talk", "7"));
  await flush();
  assert.equal(turnGets(t, "7"), seven + 1);
  assert.deepEqual([t.last().talk.id, t.last().talk.state], ["7", "ready"]);
});

test("n-run: 押して入る画面が重なっていても会話は読み続ける", async () => {
  const t = boot({ hash: "#/ch/7" }, talkWorld().routes);
  await flush();
  t.last().on.look();
  const seven = turnGets(t, "7");
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(turnGets(t, "7"), seven + 1);
  assert.equal(t.last().talk.id, "7");
});

test("n-run: 右腕の会話を会話のタブで見ている時に「会話」を押しても何も起きない（ほかの会話なら右腕へ。test/web-n-strip.test.ts）", async () => {
  const t = boot({ hash: "" }, talkWorld().routes);
  await flush();
  const log = t.log.length;
  const calls = t.http.calls.length;
  t.last().on.tab("talk");
  assert.equal(t.log.length, log);
  assert.equal(t.http.calls.length, calls);
});

test("n-run: 消えた話題は面を出し、空の経路に戻ると右腕", async () => {
  const t = boot({ hash: "#/ch/404" }, talkWorld().routes);
  await flush();
  const gone = t.last().talk;
  assert.deepEqual([gone.id, gone.state, gone.canHand], ["404", "missing", true]);
  // ［右腕を開く］: 右腕の id で積む
  pressIn(t, "n-conv-btn");
  assert.deepEqual(t.nav.pushes, [{ mark: null, hash: `#/ch/${HAND}` }]);
  await flush();
  assert.deepEqual([t.last().talk.id, t.last().talk.state], [HAND, "ready"]);

  // 札で消えた話題へ → 戻ると右腕。もう消えた話題に貼り付かない（ほかのタブから帰っても右腕）
  const w = talkWorld();
  w.db[HAND] = [row(2, "agent", "<#7> です。")];
  delete w.db["7"];
  const u = boot({}, w.routes);
  await flush();
  pressIn(u, "n-ref");
  await flush();
  assert.deepEqual([u.last().talk.id, u.last().talk.state], ["7", "missing"]);
  u.nav.back();
  u.app.routeChanged();
  await flush();
  assert.deepEqual([u.last().talk.id, u.last().talk.state], [HAND, "ready"]);
  u.last().on.tab("tasks");
  u.last().on.tab("talk");
  assert.deepEqual(u.nav.replaces.at(-1), { mark: null, hash: "" });
  assert.equal(u.last().talk.id, HAND);
  // 右腕が無い: 開ける会話が無い面（ボタンなし）
  const x = talkWorld();
  x.routes["/api/topics"] = { status: 200, body: { ...topicsBody(), rightHands: [] } };
  const v = boot({}, x.routes);
  await flush();
  assert.deepEqual([v.last().talk.id, v.last().talk.state, v.last().talk.canHand], [null, "missing", false]);
  v.last().on.hand();
  assert.equal(v.nav.pushes.length, 0);
});

test("n-run: 会話を替えたら題へ焦点、タブを移った時は動かさない", async () => {
  const t = boot({}, talkWorld().routes);
  await flush();
  // 起動・一覧が届いて右腕に決まった時は動かさない
  assert.equal(t.page.focusTitles, 0);
  const from = t.log.length;
  pressIn(t, "n-ref");
  assert.deepEqual(t.log.slice(from), ["push", "draw", "focusTitle"]);
  await flush();
  t.nav.back();
  t.app.routeChanged();
  assert.equal(t.page.focusTitles, 2);
  // タブを移る・帰る、押して入る画面を開いて閉じる時は動かさない
  t.last().on.tab("tasks");
  t.last().on.tab("talk");
  t.last().on.look();
  t.last().on.back();
  t.app.routeChanged();
  t.last().on.gone();
  assert.equal(t.page.focusTitles, 2);
  // hash を打って会話を替えた時も題へ
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  assert.equal(t.page.focusTitles, 3);
});

test("n-run: 401 の後は会話を読まない", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.http.routes.set("/api/status", { status: 401, body: { error: "unauthorized" } });
  await t.clock.advance(POLL.STATUS);
  assert.equal(t.last().gate, true);
  const calls = t.http.calls.length;
  await t.clock.advance(POLL.TURNS_IDLE * 3);
  t.app.shown();
  t.last().on.open("5");
  await flush();
  assert.equal(t.http.calls.length, calls);
});

test("n-run: 同じ入力なら面の形を作り直さない", async () => {
  const w = talkWorld();
  let n = 0;
  w.routes["/api/status"] = () => ({ status: 200, body: { stopping: false, github: { enabled: false }, timeZone: "Asia/Tokyo", n: ++n } });
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  const talk = t.last().talk;
  assert.equal(talk.state, "ready");
  const drawn = t.draws.length;
  await t.clock.advance(POLL.STATUS);
  // status だけが変わった描き直し（描きに渡す面は below を足した新しい object なので、行の形の配列で比べる）
  assert.ok(t.draws.length > drawn);
  assert.equal(t.last().talk.rows, talk.rows);
  // 行が変わると作り直す
  w.db["7"]?.push(row(12, "agent", "足しました。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.notEqual(t.last().talk.rows, talk.rows);
  assert.equal(t.last().talk.rows.length, 3);
});

test("n-run: 面の形は、ゾーンが届いた・日付が替わった・会話が替わった時に作り直す", async () => {
  // 知らせの時刻はゾーンと今の日付で字が替わる
  const w = talkWorld();
  w.db["7"] = [row(10, "notice", "記録を読み直しました", { at: "2026-11-29T00:00:00.000Z" })];
  let zone: string | null = null;
  w.routes["/api/status"] = () => ({ status: 200, body: { stopping: false, github: { enabled: false }, ...(zone === null ? {} : { timeZone: zone }) } });
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  const first = t.last().talk;
  assert.equal(first.state, "ready");
  // ゾーンが後から届いた（届く前のブラウザの既定と同じ日付でも、時刻の字が替わるので作り直す）
  zone = "Asia/Tokyo";
  await t.clock.advance(POLL.STATUS);
  const zoned = t.last().talk;
  assert.notEqual(zoned, first);
  assert.equal(zoned.rows[0].time, "09:00");
  // 日付が替わった（予約は鳴らさずに時刻だけ進め、ほかの理由で描き直す）
  t.clock.late(24 * 3600 * 1000);
  t.app.kept(null);
  const later = t.last().talk;
  assert.notEqual(later, zoned);
  assert.equal(later.rows[0].time, "11/29(日) 09:00");

  // 会話が替わった: どちらも読めていない 2 つを続けて開くと、前の題が残らない
  const u = talkWorld();
  u.routes["/api/channels/5/turns"] = { status: 503, body: { error: "x" } };
  u.routes["/api/channels/7/turns"] = { status: 503, body: { error: "x" } };
  const v = boot({ hash: "#/ch/5" }, u.routes);
  await flush();
  assert.deepEqual([v.last().talk.state, v.last().talk.title], ["wait", "月ごとの集計"]);
  v.nav.type("#/ch/7");
  v.app.routeChanged();
  assert.deepEqual([v.last().talk.id, v.last().talk.state, v.last().talk.title], ["7", "wait", "庭の水やり"]);
});

test("n-run: 設定を閉じながら別の会話へ移る時は、題へ焦点を動かさない", async () => {
  const t = boot({ hash: "#/ch/5" }, talkWorld().routes);
  await flush();
  t.last().on.look();
  // 設定が出ている間に hash で別の会話へ: 出の動きを挟み、終わったら焦点は戻る（題へは動かさない）
  t.nav.type("#/ch/7");
  t.app.routeChanged();
  assert.equal(t.last().leaving, true);
  assert.equal(t.last().talk.id, "7");
  t.last().on.gone();
  assert.deepEqual(t.last().route, tab("talk", "7"));
  assert.equal(t.page.focusTitles, 0);
  assert.equal(t.page.backFocuses, 1);
});

test("n-run: 消えた話題は最後に開いていた話題として覚えない", async () => {
  // 開いた後に消えた話題と分かった: そのままほかのタブへ行って帰ると右腕
  const u = boot({ hash: "#/ch/404" }, talkWorld().routes);
  await flush();
  assert.equal(u.last().talk.state, "missing");
  u.last().on.tab("tasks");
  u.last().on.tab("talk");
  assert.deepEqual(u.nav.replaces.at(-1), { mark: null, hash: "" });
  await flush();
  assert.deepEqual([u.last().talk.id, u.last().talk.state], [HAND, "ready"]);
  const t = boot({ hash: "#/ch/404" }, talkWorld().routes);
  await flush();
  assert.equal(t.last().talk.state, "missing");
  // 設定を開いて閉じても（経路が #/ch/404 のまま読み直されても）覚えない
  t.last().on.look();
  t.last().on.back();
  t.app.routeChanged();
  t.last().on.gone();
  assert.deepEqual(t.last().route, tab("talk", "404"));
  t.last().on.tab("tasks");
  t.last().on.tab("talk");
  assert.deepEqual(t.nav.replaces.at(-1), { mark: null, hash: "" });
  await flush();
  assert.deepEqual([t.last().talk.id, t.last().talk.state], [HAND, "ready"]);
});

test("n-run: 空の経路の右腕へ戻った後は、ほかのタブから帰っても右腕", async () => {
  const t = boot({}, talkWorld().routes);
  await flush();
  // 札で話題へ → 戻るで空の経路（右腕）→ ほかのタブ → 会話のタブ: 最後に開いていたのは右腕
  pressIn(t, "n-ref");
  await flush();
  t.nav.back();
  t.app.routeChanged();
  await flush();
  assert.equal(t.last().talk.id, HAND);
  t.last().on.tab("tasks");
  t.last().on.tab("talk");
  assert.deepEqual(t.nav.replaces.at(-1), { mark: null, hash: "" });
  assert.equal(t.last().talk.id, HAND);
});

// ===== 会話を読む（§4.6 の N1a-5）: 下端への付き方・読み足し・既読・「↓ 新しい返事」。箱は page.box（検査が決める）、送った先は page.tos =====
/** 下端の近くの箱（中身が枠に収まる）・上を読み返している箱・上端の近くの箱 */
const NEAR = (): Box => ({ scrollTop: 1400, clientHeight: 600, scrollHeight: 2000 });
const FAR = (): Box => ({ scrollTop: 300, clientHeight: 600, scrollHeight: 2000 });
/** その会話の既読の POST の数 */
const readPosts = (t: { http: { calls: Array<{ method: string; path: string }> } }, id: string): number => t.http.calls.filter((c) => c.method === "POST" && c.path === `/api/topics/ch:${id}/read`).length;
/** "5" を 60 行の会話にした作り物（最初に読むのは後ろの 50 行で、前の 10 行が残る） */
function longWorld() {
  const w = talkWorld();
  w.db["5"] = Array.from({ length: 60 }, (_, i) => row(i + 1, i % 2 === 0 ? "owner" : "agent", `${i + 1} 番目`));
  return w;
}
/** log の中に items がこの順で現れるか（間に別の物が在っても良い） */
function inOrder(log: string[], items: string[]): boolean {
  let at = 0;
  for (const item of items) {
    const i = log.indexOf(item, at);
    if (i < 0) return false;
    at = i + 1;
  }
  return true;
}

test("n-run: 開いて行が出たら下端へ送る", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  // 読み込み中の間は送らない
  assert.equal(t.last().talk.state, "wait");
  assert.deepEqual(t.page.tos, []);
  await flush();
  assert.equal(t.last().talk.state, "ready");
  assert.deepEqual(t.page.tos, ["end"]);
  // 行の変わらない描き直し（status・一覧）では送らない
  await t.clock.advance(POLL.STATUS);
  assert.deepEqual(t.page.tos, ["end"]);
  // 会話が替わった: 読めたら下端。前に読んだ会話（残っている）へ戻っても、最初の描きの後に下端
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  assert.deepEqual(t.page.tos, ["end"]);
  await flush();
  assert.deepEqual(t.page.tos, ["end", "end"]);
  t.nav.back();
  t.app.routeChanged();
  assert.equal(t.last().talk.state, "ready");
  assert.deepEqual(t.page.tos, ["end", "end", "end"]);
});

test("n-run: 下端の近くに居る時だけ、新しい行で下端へ付く", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.page.box = NEAR();
  const tos = t.page.tos.length;
  const from = t.log.length;
  w.db["7"]?.push(row(12, "agent", "もう 1 つ。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.rows.length, 3);
  assert.deepEqual(t.page.tos.slice(tos), ["end"]);
  // 描く直前に測り、描いた後に送り、既読を送る
  assert.ok(inOrder(t.log.slice(from), ["talkBox", "draw", "talkTo end", "POST /api/topics/ch:7/read"]), t.log.slice(from).join(","));
  // 上を読み返している箱: 届いても動かさない
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  w.db["7"]?.push(row(13, "agent", "さらに 1 つ。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.rows.length, 4);
  assert.deepEqual(t.page.tos.slice(tos), ["end"]);
});

test("n-run: 上まで送ると前の 50 行を読み、見ていた位置を保つ", async () => {
  const w = longWorld();
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  const talk = t.last().talk;
  assert.deepEqual([talk.rows.length, talk.older, talk.intro], [50, "more", null]);
  // 箱の高さは、描いた行が 50 を超えると 2000 → 3500（測るのは描く直前と描いた後）
  t.page.box = () => ({ scrollTop: 10, clientHeight: 600, scrollHeight: (t.draws.at(-1)?.talk?.rows.length ?? 0) > 50 ? 3500 : 2000 });
  const from = t.log.length;
  t.last().on.scroll({ scrollTop: 10, clientHeight: 600, scrollHeight: 2000 });
  assert.deepEqual(t.http.calls.filter((c) => c.path.includes("before=")).map((c) => c.path), ["/api/channels/5/turns?before=11&limit=50"]);
  assert.equal(t.last().talk.older, "busy");
  await flush();
  // 描く直前（2000）と描いた後（3500）の差だけ下げる: 10 + 1500
  assert.equal(t.page.tos.at(-1), 1510);
  assert.ok(inOrder(t.log.slice(from), ["talkBox", "draw", "talkBox", "talkTo 1510"]), t.log.slice(from).join(","));
  const done = t.last().talk;
  assert.deepEqual([done.rows.length, done.older, done.intro?.kind], [60, "none", "topic"]);
  // 上端に居るので既読は送らない（下端の近くでない）
  assert.equal(readPosts(t, "5"), 1);
});

test("n-run: 読み足しは同時に 1 つで、前が無ければ読まない", async () => {
  const w = longWorld();
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  const top = { scrollTop: 10, clientHeight: 600, scrollHeight: 2000 };
  const drawn = t.draws.length;
  for (let i = 0; i < 3; i++) t.last().on.scroll(top);
  assert.equal(t.http.calls.filter((c) => c.path.includes("before=")).length, 1);
  // 描いたのは読み足しを始めた 1 回だけ
  assert.equal(t.draws.length, drawn + 1);
  await flush();
  assert.equal(t.last().talk.older, "none");
  // もう前が無い: 上端まで送っても、ボタンの口を呼んでも読まない
  t.last().on.scroll(top);
  t.last().on.older();
  await flush();
  assert.equal(t.http.calls.filter((c) => c.path.includes("before=")).length, 1);
  // 前の無い会話（2 行）でも読まない
  const u = boot({ hash: "#/ch/7" }, talkWorld().routes);
  await flush();
  u.last().on.scroll({ scrollTop: 0, clientHeight: 600, scrollHeight: 600 });
  u.last().on.older();
  await flush();
  assert.equal(u.http.calls.filter((c) => c.path.includes("before=")).length, 0);
});

test("n-run: ［前の会話を読む］でも読む。失敗したらボタンに戻る", async () => {
  const w = longWorld();
  const ok = w.routes["/api/channels/5/turns"] as (path: string) => unknown;
  let fail = true;
  w.routes["/api/channels/5/turns"] = (path: string) => (fail && path.includes("before=") ? { status: 500, body: { error: "x" } } : ok(path));
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  pressIn(t, "n-conv-btn");
  assert.equal(t.last().talk.older, "busy");
  await flush();
  assert.equal(t.http.calls.filter((c) => c.path.includes("before=")).length, 1);
  assert.deepEqual([t.last().talk.older, t.last().talk.rows.length], ["more", 50]);
  // もう一度押せる
  fail = false;
  pressIn(t, "n-conv-btn");
  await flush();
  assert.equal(t.http.calls.filter((c) => c.path.includes("before=")).length, 2);
  assert.deepEqual([t.last().talk.older, t.last().talk.rows.length], ["none", 60]);
});

test("n-run: scroll のたびには描かない", async () => {
  const t = boot({ hash: "#/ch/7" }, talkWorld().routes);
  await flush();
  const drawn = t.draws.length;
  for (let i = 0; i < 10; i++) t.last().on.scroll(NEAR());
  assert.equal(t.draws.length, drawn);
  // 近い → 遠い で 1 回、遠いままなら描かない、遠い → 近い でまた 1 回
  t.last().on.scroll(FAR());
  assert.equal(t.draws.length, drawn + 1);
  for (let i = 0; i < 10; i++) t.last().on.scroll({ ...FAR(), scrollTop: 200 + i });
  assert.equal(t.draws.length, drawn + 1);
  t.last().on.scroll(NEAR());
  assert.equal(t.draws.length, drawn + 2);
});

test("n-run: 下端で読んでいる時だけ既読を送る", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  // 下端で開いた: 最後の行まで見たことにして 1 つ送る（描いた後に下端へ送ってから）
  assert.equal(readPosts(t, "7"), 1);
  assert.equal(t.store.get().seen["7"], 11);
  assert.ok(inOrder(t.log, ["draw", "talkTo end", "POST /api/topics/ch:7/read"]), t.log.join(","));
  // 同じ行では 2 つ目を送らない（描き直し・表に戻る・scroll）
  await t.clock.advance(POLL.STATUS);
  t.app.shown();
  await flush();
  t.last().on.scroll(FAR());
  t.last().on.scroll(NEAR());
  await flush();
  assert.equal(readPosts(t, "7"), 1);
  // 右腕の会話も同じ
  const u = boot({}, talkWorld().routes);
  await flush();
  assert.equal(readPosts(u, HAND), 1);
  assert.equal(u.store.get().seen[HAND], 2);
});

test("n-run: ほかのタブに居る間は既読を送らない", async () => {
  const w = talkWorld();
  let leave = false;
  const t = boot({ hash: "#/ch/7" }, w.routes);
  const ok = w.routes["/api/channels/7/turns"] as (path: string) => unknown;
  // 読んでいる最中にタスクのタブへ移った（応答はタブを移った後に届く）
  t.http.routes.set("/api/channels/7/turns", ((path: string) => {
    if (leave && path.includes("after=")) {
      leave = false;
      t.last().on.tab("tasks");
    }
    return ok(path);
  }) as never);
  await flush();
  assert.equal(readPosts(t, "7"), 1);
  w.db["7"]?.push(row(12, "agent", "タブの外で届いた。"));
  leave = true;
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk, null);
  assert.equal(t.store.get().turns["7"].turns.length, 3);
  t.app.shown();
  await flush();
  assert.equal(readPosts(t, "7"), 1);
  assert.equal(t.store.get().seen["7"], 11);
  // 帰って下端に居れば送る
  t.last().on.tab("talk");
  await flush();
  assert.equal(readPosts(t, "7"), 2);
  assert.equal(t.store.get().seen["7"], 12);
});

test("n-run: 押して入る画面が重なっている間は既読を送らない", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  assert.equal(readPosts(t, "7"), 1);
  t.last().on.look();
  w.db["7"]?.push(row(12, "agent", "設定の裏で届いた。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.rows.length, 3);
  assert.equal(readPosts(t, "7"), 1);
  // 閉じる動きの最中も重なっている
  t.last().on.back();
  t.app.routeChanged();
  assert.equal(t.last().leaving, true);
  t.app.shown();
  await flush();
  assert.equal(readPosts(t, "7"), 1);
  assert.equal(t.store.get().seen["7"], 11);
  // 閉じ終えたら送る
  t.last().on.gone();
  await flush();
  assert.equal(readPosts(t, "7"), 2);
  assert.equal(t.store.get().seen["7"], 12);
});

test("n-run: 上を読み返している間は既読を送らず「↓ 新しい返事」を出す", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  assert.equal(t.last().talk.below, false);
  const tos = t.page.tos.length;
  w.db["7"]?.push(row(12, "agent", "上に居る間に届いた。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(readPosts(t, "7"), 1);
  assert.equal(t.last().talk.below, true);
  assert.equal(t.page.tos.length, tos);
  // 押すとすぐ下端へ行き、近いにして描き直すので、既読が進んでボタンが消える。着いた後の scroll では何も増えない
  pressIn(t, "n-conv-new");
  assert.deepEqual(t.page.tos.slice(tos), ["end"]);
  await flush();
  assert.equal(readPosts(t, "7"), 2);
  assert.equal(t.last().talk.below, false);
  assert.deepEqual(find(shellOf(t.last()), "n-conv-new"), []);
  t.last().on.scroll(t.page.box as Box);
  await flush();
  assert.equal(readPosts(t, "7"), 2);
});

test("n-run: 「↓ 新しい返事」は、もう下端に居て scroll が来なくても既読を進めて消える", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  w.db["7"]?.push(row(12, "agent", "届いた。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.below, true);
  // 枠が伸びて下端に着いた（scroll は来ない。下端へ送っても位置は替わらない）
  t.page.box = { scrollTop: 300, clientHeight: 1700, scrollHeight: 2000 };
  pressIn(t, "n-conv-new");
  await flush();
  assert.equal(t.last().talk.below, false);
  assert.equal(readPosts(t, "7"), 2);
  assert.equal(t.store.get().seen["7"], 12);
});

test("n-run: scroll が来ないまま箱が下端から離れた時は、描く直前に測った箱で決める", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  // 下端で読んでいた（近い scroll）。その後 <details> を開いた・枠が縮んだので、scroll 無しで下端から離れた
  t.page.box = NEAR();
  t.last().on.scroll(NEAR());
  assert.equal(readPosts(t, "7"), 1);
  t.page.box = FAR();
  const tos = t.page.tos.length;
  w.db["7"]?.push(row(12, "agent", "見えていない返事。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.rows.length, 3);
  // 下端へ付かず、既読も進めず、「↓ 新しい返事」を出す
  assert.deepEqual(t.page.tos.slice(tos), []);
  assert.equal(readPosts(t, "7"), 1);
  assert.equal(t.store.get().seen["7"], 11);
  assert.equal(t.last().talk.below, true);
  // 逆: 遠い scroll の後に scroll 無しで下端へ戻っていた（枠が伸びた）: 届いた行で下端へ付き、既読を送る
  t.page.box = { scrollTop: 300, clientHeight: 1700, scrollHeight: 2000 };
  w.db["7"]?.push(row(13, "agent", "下端で届いた返事。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.deepEqual(t.page.tos.slice(tos), ["end"]);
  assert.equal(readPosts(t, "7"), 2);
  assert.equal(t.last().talk.below, false);
});

test("n-run: ほかのタブに居る間に前の行が足されていたら、帰った時に見ていた行の位置を保つ", async () => {
  const w = longWorld();
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  // 上端で読み足しを始め、応答の前にタスクのタブへ（離れる時の箱: 上から 10・高さ 2000）
  t.page.box = { scrollTop: 10, clientHeight: 600, scrollHeight: 2000 };
  t.last().on.scroll({ scrollTop: 10, clientHeight: 600, scrollHeight: 2000 });
  assert.equal(t.last().talk.older, "busy");
  t.last().on.tab("tasks");
  await flush();
  assert.equal(t.store.get().turns["5"].turns.length, 60);
  // 帰ると箱は 10 行ぶん高い（2000 → 3500）。覚えた 10 のままでなく、足された分だけ下げる
  t.page.box = { scrollTop: 0, clientHeight: 600, scrollHeight: 3500 };
  const tos = t.page.tos.length;
  t.last().on.tab("talk");
  assert.deepEqual(t.page.tos.slice(tos), [1510]);
  assert.equal(t.last().talk.older, "none");
  // 足されていなければ、覚えた位置そのまま
  t.page.box = { scrollTop: 300, clientHeight: 600, scrollHeight: 3500 };
  t.last().on.scroll(t.page.box as Box);
  t.last().on.tab("tasks");
  t.page.box = { scrollTop: 0, clientHeight: 600, scrollHeight: 3500 };
  t.last().on.tab("talk");
  assert.deepEqual(t.page.tos.slice(tos), [1510, 300]);
});

test("n-run: 読み足しの最中は会話ごと。ほかの会話へ移ると、そこでも読み足せる", async () => {
  const w = longWorld();
  w.db["7"] = Array.from({ length: 60 }, (_, i) => row(100 + i, i % 2 === 0 ? "owner" : "agent", `${100 + i} 番目`));
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  await flush();
  // 5 の読み足しは、検査が放すまで終わらない（データ層の older を包む。配線は env.store の口を呼ぶ）
  let release: () => void = () => undefined;
  const pending = new Promise<void>((done) => {
    release = done;
  });
  const store = t.env.store as Obj;
  const older = store.older as (id: string) => Promise<void>;
  store.older = (id: string) => (id === "5" ? pending.then(() => older(id)) : older(id));
  t.page.box = { scrollTop: 10, clientHeight: 600, scrollHeight: 2000 };
  t.last().on.scroll(t.page.box as Box);
  assert.equal(t.last().talk.older, "busy");
  // 7 へ移る: 7 は busy でなく、［前の会話を読む］で 7 の前の行を読む
  t.last().on.open("7");
  await flush();
  assert.deepEqual([t.last().talk.id, t.last().talk.older], ["7", "more"]);
  pressIn(t, "n-conv-btn");
  assert.equal(t.last().talk.older, "busy");
  await flush();
  assert.ok(t.http.calls.some((c) => c.path === "/api/channels/7/turns?before=110&limit=50"), t.http.calls.map((c) => c.path).join(","));
  assert.equal(t.last().talk.older, "none");
  // 5 の応答が後から届いても、7 の面（行の形）と箱は替わらない
  const view = t.last().talk;
  const tos = t.page.tos.length;
  release();
  await flush();
  assert.ok(t.http.calls.some((c) => c.path === "/api/channels/5/turns?before=11&limit=50"));
  assert.equal(t.last().talk.id, "7");
  assert.equal(t.last().talk.rows, view.rows);
  assert.equal(t.page.tos.length, tos);
});

test("n-run: 上端から 64px 未満で読み足し、64px では読まない", async () => {
  const t = boot({ hash: "#/ch/5" }, longWorld().routes);
  await flush();
  const befores = (): number => t.http.calls.filter((c) => c.path.includes("before=")).length;
  t.last().on.scroll({ scrollTop: 64, clientHeight: 600, scrollHeight: 2000 });
  await flush();
  assert.equal(befores(), 0);
  t.last().on.scroll({ scrollTop: 63, clientHeight: 600, scrollHeight: 2000 });
  await flush();
  assert.equal(befores(), 1);
});

test("n-run: 読み返していた所へ帰った後は、scroll が来るまで下端の近くとみない", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  w.db["7"]?.push(row(12, "agent", "上に居る間に届いた。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.below, true);
  t.last().on.tab("tasks");
  // 帰った時の箱は測れない（null）: 離れた時の近さのまま
  t.page.box = null;
  t.last().on.tab("talk");
  await flush();
  assert.equal(readPosts(t, "7"), 1);
  assert.equal(t.last().talk.below, true);
  // scroll 無しで行が足されても（箱は測れない）既読を送らない
  w.db["7"]?.push(row(13, "agent", "もう 1 つ。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.rows.length, 4);
  assert.equal(readPosts(t, "7"), 1);
  assert.equal(t.last().talk.below, true);
});

test("n-run: 読み返していた位置は、ほかの会話では使わない", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  // 5 を読んだ後に 7 を開き、7 で読み返したままタスクのタブへ
  t.nav.type("#/ch/7");
  t.app.routeChanged();
  await flush();
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  t.last().on.tab("tasks");
  // 読めている 5 を経路で開く: 7 で覚えた位置へは送らず、下端へ
  const tos = t.page.tos.length;
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  assert.deepEqual([t.last().talk.id, t.last().talk.state], ["5", "ready"]);
  assert.deepEqual(t.page.tos.slice(tos), ["end"]);
});

test("n-run: 画面が隠れている間は既読を送らず、表に戻ると送る", async () => {
  const w = talkWorld();
  let hide = false;
  const ok = w.routes["/api/channels/7/turns"] as (path: string) => unknown;
  const t = boot({ hash: "#/ch/7" }, { ...w.routes, "/api/channels/7/turns": (path: string) => {
    // 読んでいる最中に画面が隠れた（応答は隠れた後に届く）
    if (hide && path.includes("after=")) {
      hide = false;
      t.page.shown = false;
    }
    return ok(path);
  } });
  await flush();
  assert.equal(readPosts(t, "7"), 1);
  w.db["7"]?.push(row(12, "agent", "隠れている間に届いた。"));
  hide = true;
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.rows.length, 3);
  assert.equal(readPosts(t, "7"), 1);
  assert.equal(t.store.get().seen["7"], 11);
  // 隠れたままの合図では送らない
  t.app.shown();
  await flush();
  assert.equal(readPosts(t, "7"), 1);
  t.page.shown = true;
  t.app.shown();
  await flush();
  assert.equal(readPosts(t, "7"), 2);
  assert.equal(t.store.get().seen["7"], 12);
});

test("n-run: つなぎ直しの面の間は既読を送らない", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  w.db["7"]?.push(row(12, "agent", "つなぎ直しの前に届いた。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.below, true);
  t.http.routes.set("/api/status", { status: 401, body: { error: "unauthorized" } });
  await t.clock.advance(POLL.STATUS);
  assert.equal(t.last().gate, true);
  // 箱が下端へ動いても・表に戻っても、見た行を進めない
  t.last().on.scroll(NEAR());
  t.app.shown();
  await flush();
  assert.equal(readPosts(t, "7"), 1);
  assert.equal(t.store.get().seen["7"], 11);
});

test("n-run: 自分の行が最後なら「↓ 新しい返事」を出さない", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  w.db["7"]?.push(row(12, "owner", "ほかの窓から送った。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.rows.length, 3);
  assert.equal(t.last().talk.below, false);
  // その後に返事が届けば出す
  w.db["7"]?.push(row(13, "agent", "返事です。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.below, true);
});

test("n-run: ほかのタブから帰ると、読み返していた位置に戻る", async () => {
  const t = boot({ hash: "#/ch/7" }, talkWorld().routes);
  await flush();
  // 読み返していた（箱の上から 300）: 離れる前に覚え、帰って描いた後にそこへ
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  t.last().on.tab("tasks");
  // 帰った時の箱はブラウザが 0 に戻したとする（位置が残るかに頼らない）
  t.page.box = { ...FAR(), scrollTop: 0 };
  const tos = t.page.tos.length;
  t.last().on.tab("talk");
  assert.deepEqual(t.page.tos.slice(tos), [300]);
  // 読み返している間のままなので、既読は送らない
  assert.equal(t.last().talk.below, false);
  // 下端に居た: 帰ると下端
  t.page.box = NEAR();
  t.last().on.scroll(NEAR());
  t.last().on.tab("tasks");
  t.page.box = { ...NEAR(), scrollTop: 0 };
  t.last().on.tab("talk");
  assert.deepEqual(t.page.tos.slice(tos), [300, "end"]);
  // 読み返したまま離れ、ほかのタブから hash で別の会話へ: 下端から（覚えた位置は使わない）
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  t.last().on.tab("tasks");
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  await flush();
  assert.equal(t.last().talk.id, "5");
  assert.deepEqual(t.page.tos.slice(tos), [300, "end", "end"]);
});

test("n-run: 面の形は読み足しの最中に作り直し、下端の近さ・見た行が替わると「↓ 新しい返事」が替わる", async () => {
  // 読み足しの最中（olderBusy）
  const t = boot({ hash: "#/ch/5" }, longWorld().routes);
  await flush();
  const more = t.last().talk;
  t.last().on.older();
  assert.notEqual(t.last().talk, more);
  assert.equal(t.last().talk.older, "busy");
  await flush();

  // 下端の近さ（near）: 上に居る間に届いた返事の後、下端へ送った最初の描きで「↓ 新しい返事」が消える
  const w = talkWorld();
  const u = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  u.page.box = FAR();
  u.last().on.scroll(FAR());
  w.db["7"]?.push(row(12, "agent", "届いた。"));
  await u.clock.advance(POLL.TURNS_IDLE);
  assert.equal(u.last().talk.below, true);
  const from = u.draws.length;
  u.last().on.scroll(NEAR());
  assert.equal(u.draws[from]?.talk.below, false);

  // 見た行（seenId）: ほかの窓で読んだ（一覧の reads が進んだ）ら「↓ 新しい返事」が消える
  const x = talkWorld();
  const v = boot({ hash: "#/ch/7" }, x.routes);
  await flush();
  v.page.box = FAR();
  v.last().on.scroll(FAR());
  x.db["7"]?.push(row(12, "agent", "届いた。"));
  await v.clock.advance(POLL.TURNS_IDLE);
  assert.equal(v.last().talk.below, true);
  v.http.routes.set("/api/topics", { status: 200, body: { ...topicsBody(), reads: { "7": 12 } } });
  await v.clock.advance(POLL.TOPICS_IDLE);
  assert.equal(v.store.get().seen["7"], 12);
  assert.equal(v.last().talk.below, false);
  assert.equal(readPosts(v, "7"), 1);
});

test("n-run: 既読が進んでも・近さが替わっても、行の形を作り直さない", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  w.db["7"]?.push(row(12, "agent", "上に居る間に届いた。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  const shown = t.last().talk;
  assert.equal(shown.below, true);
  // 下端へ戻った: 近さが替わって描き、既読が進んでもう一度描く（どちらも同じ時に。読み直しの前に見る）
  const drawn = t.draws.length;
  const from = t.log.length;
  t.page.box = NEAR();
  t.last().on.scroll(NEAR());
  const after = t.draws.slice(drawn);
  assert.equal(after.length, 2);
  assert.equal(t.store.get().seen["7"], 12);
  // 行の形は同じ配列のまま、below だけが替わる。描きに渡す面は新しい object
  for (const p of after) assert.equal(p.talk.rows, shown.rows);
  assert.deepEqual(after.map((p) => p.talk.below), [false, false]);
  assert.notEqual(t.last().talk, shown);
  // 行が替わっていないので、箱を測らず・送らない
  assert.deepEqual(t.log.slice(from).filter((item) => item === "talkBox" || item.startsWith("talkTo")), []);
  // 上へ戻っても同じ（もう見た行なので below は出ない）
  const drawn2 = t.draws.length;
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  assert.equal(t.draws.length, drawn2 + 1);
  assert.equal(t.last().talk.rows, shown.rows);
  assert.equal(t.last().talk.below, false);
  assert.deepEqual(t.log.slice(from).filter((item) => item === "talkBox" || item.startsWith("talkTo")), []);
});

/** #/ch/7 で起動し、最初の行の応答と同時に画面が隠れる（既読を送らない。隠れている間は読み直さない）。返す物は boot と同じ */
function hiddenBoot(routes: Record<string, unknown>) {
  const f = fakeEnv({ hash: "#/ch/7" });
  for (const [path, r] of Object.entries(routes)) f.http.routes.set(path, r as never);
  const ok = routes["/api/channels/7/turns"] as (path: string) => unknown;
  f.http.routes.set("/api/channels/7/turns", ((path: string) => {
    f.page.shown = false;
    return ok(path);
  }) as never);
  const app = createApp(f.env);
  const started = app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  return { ...f, app, started, last };
}

test("n-run: 「↓ 新しい返事」は 下端の近くでない・最後の本物の行が返事・見た行より新しい が揃った時だけ", async () => {
  // 読んでいる最中に画面が隠れた（既読を送らないので、見た印が無い）: 近い間は出さず、遠いと出る
  const w = talkWorld();
  const t = hiddenBoot(w.routes);
  await flush();
  assert.equal(t.store.get().seen["7"], undefined);
  assert.equal(t.last().talk.below, false, "下端の近く");
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  assert.equal(t.last().talk.below, true, "見た印が無い");
  t.last().on.scroll(NEAR());
  assert.equal(t.last().talk.below, false, "下端の近くへ戻った");
  t.last().on.scroll(FAR());
  assert.equal(t.last().talk.below, true);
  // 最後の返事まで見た（ほかの口で既読が進んだ）
  t.store.markSeen("7", 11);
  assert.equal(t.last().talk.below, false, "もう見た");

  // 仮の行（送った直後の自分の行）は数えない
  const u = talkWorld();
  const v = boot({ hash: "#/ch/7" }, { ...u.routes, "/api/channels/7/messages": { status: 202, body: { turnId: 50, link: null } } });
  await flush();
  v.page.box = FAR();
  v.last().on.scroll(FAR());
  u.db["7"]?.push(row(12, "agent", "返事です。"));
  await v.clock.advance(POLL.TURNS_IDLE);
  assert.equal(v.last().talk.below, true);
  await v.store.send("7", "仮の行");
  await flush();
  assert.equal(v.store.get().turns["7"].turns.at(-1).optimistic, true);
  assert.equal(v.last().talk.rows.at(-1).kind, "me");
  assert.equal(v.last().talk.below, true, "仮の行");
  // 本物の自分の行が最後なら出さない
  u.db["7"]?.push(row(51, "owner", "ほかの窓から送った。"));
  await v.clock.advance(POLL.TURNS_IDLE);
  assert.equal(v.last().talk.below, false, "最後が自分の行");

  // 壊れた行が混じっても投げない
  const x = talkWorld();
  x.db["7"] = [row(10, "owner", "質問"), null as unknown as Obj, row(11, "agent", "返事")];
  const y = hiddenBoot(x.routes);
  await flush();
  assert.equal(y.last().talk.state, "ready");
  y.page.box = FAR();
  y.last().on.scroll(FAR());
  assert.equal(y.last().talk.below, true, "壊れた行");

  // 読み込み中・消えた話題の面には below を足さない
  const z = boot({ hash: "#/ch/404" }, talkWorld().routes);
  assert.equal(z.draws[0]?.talk.state, "wait");
  assert.equal("below" in z.draws[0]?.talk, false);
  await flush();
  assert.equal(z.last().talk.state, "missing");
  assert.equal("below" in z.last().talk, false);
});

// ===== 「↓ 新しい返事」は今の会話で決まる（N1b-1 のレビューから） =====
test("n-run: 「↓ 新しい返事」は今の会話の既読と行で決まり、ほかの会話の既読で引かない", async () => {
  // 今の会話（7）は古い既読・ほかの会話（5）は新しい既読: 7 の最後の返事はまだ見ていないので出る
  const w = talkWorld();
  w.routes["/api/topics"] = { status: 200, body: { ...topicsBody(), reads: { "7": 10, "5": 999 } } };
  const t = hiddenBoot(w.routes);
  await flush();
  assert.deepEqual([t.store.get().seen["7"], t.store.get().seen["5"]], [10, 999]);
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  assert.equal(t.last().talk.below, true);
  // 逆（今の会話は見終えていて、ほかの会話が古い）: 出ない
  const x = talkWorld();
  x.routes["/api/topics"] = { status: 200, body: { ...topicsBody(), reads: { "7": 11, "5": 1 } } };
  const u = hiddenBoot(x.routes);
  await flush();
  u.page.box = FAR();
  u.last().on.scroll(FAR());
  assert.equal(u.last().talk.below, false);

  // 会話を替えた直後・ほかのタブから帰った最初の描きは、前に描いた会話の id で引かない
  const y = talkWorld();
  y.routes["/api/topics"] = { status: 200, body: { ...topicsBody(), reads: { "5": 1 } } };
  const v = boot({ hash: "#/ch/7" }, y.routes);
  await flush();
  assert.equal(v.store.get().seen["7"], 11);
  v.page.box = FAR();
  v.last().on.scroll(FAR());
  assert.equal(v.last().talk.below, false);
  // 読み返したままタスクのタブへ行って帰る: 帰った最初の描きは読み返していた所（近くない）で、7 は見終えているので出ない
  v.last().on.tab("tasks");
  assert.equal(v.last().talk, null);
  const drawn = v.draws.length;
  v.last().on.tab("talk");
  const back = v.draws[drawn]?.talk;
  assert.deepEqual([back?.id, back?.state, back?.below], ["7", "ready", false]);
  // 5（見ていない返事が在る）へ替えた最初の描き: 5 の行と 5 の既読で決まる（替えた会話は下端の近くから）
  v.nav.type("#/ch/5");
  v.app.routeChanged();
  await flush();
  const five = v.draws.find((p) => p.talk && p.talk.id === "5" && p.talk.state === "ready")?.talk;
  assert.deepEqual([five?.id, five?.below], ["5", false]);
});

// ===== 送る（§4.6 の N1b-2）。POST の応答は道の表で決める（遅らせる時は held）。本文は作り物 =====
const { DRAFTS_KEY } = (await load("n-send.js")) as { DRAFTS_KEY: string };
/** その会話への POST（送った物） */
const sent = (t: { http: { calls: Array<{ method: string; path: string; body: any }> } }, id: string) => t.http.calls.filter((c) => c.method === "POST" && c.path === `/api/channels/${id}/messages`);
/** 覚えている下書き（JSON を解いた物。無ければ null） */
const savedDrafts = (t: { keep: { map: Map<string, string> } }): unknown => {
  const raw = t.keep.map.get(DRAFTS_KEY);
  return raw === undefined ? null : JSON.parse(raw);
};
/** 検査が決めるまで応答を返さない道（release で古い順に 1 つ返す） */
function held() {
  const waits: Array<(r: unknown) => void> = [];
  return {
    route: () => new Promise((resolve) => waits.push(resolve)),
    async release(r: unknown): Promise<void> {
      const next = waits.shift();
      assert.ok(next !== undefined, "待っている要求が無い");
      next(r);
      await flush();
    },
    get waiting(): number {
      return waits.length;
    },
  };
}
/** 送る口の在る作り物: 202 でサーバーの行（自分の行。id は 501 から）を足す */
function sendWorld() {
  const w = talkWorld();
  let seq = 500;
  for (const id of [HAND, "5", "7"]) {
    w.routes[`/api/channels/${id}/messages`] = (_path: string, body: { text?: unknown } | null) => {
      const turnId = ++seq;
      w.db[id]?.push(row(turnId, "owner", String(body?.text)));
      return { status: 202, body: { turnId, link: null } };
    };
  }
  return w;
}
/** 最後に描いた入力欄の形 */
const formOf = (t: { last(): Obj }): Obj => t.last().talk.compose;
const ENTER = { key: "Enter", shift: false, ctrl: false, meta: false, composing: false };
const fail503 = { status: 503, body: { error: "bot_disconnected" } };

test("n-run: 読めた会話にだけ入力欄を出す", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  // 読み込み中は無い（欄の字も書かない）
  assert.equal(t.draws[0]?.talk.state, "wait");
  assert.equal(t.draws[0]?.talk.compose, null);
  assert.deepEqual(t.log.filter((x) => x.startsWith("draft")), []);
  await flush();
  assert.deepEqual([formOf(t).kind, formOf(t).id, formOf(t).placeholder, formOf(t).gate, formOf(t).hint], ["input", "7", "この話題に送る", "empty", "send"]);
  // 消えた話題は無い
  const z = boot({ hash: "#/ch/404" }, talkWorld().routes);
  await flush();
  assert.deepEqual([z.last().talk.state, z.last().talk.compose], ["missing", null]);
  // Claude Code のチャンネルは今の殻への 1 行（欄は無いので字を書かない）
  const c = talkWorld();
  const base = c.routes["/api/channels/5/turns"] as (path: string) => { status: number; body: Obj };
  c.routes["/api/channels/5/turns"] = (path: string) => {
    const r = base(path);
    return { ...r, body: { ...r.body, channel: { ...r.body.channel, kind: "cc" } } };
  };
  const u = boot({ hash: "#/ch/5" }, c.routes);
  await flush();
  assert.deepEqual(formOf(u), { kind: "old", text: "このセッションへは、今までの画面から送れます。", link: "今までの画面で開く", href: "/static/v3.html#/ch/5" });
  assert.deepEqual(u.log.filter((x) => x.startsWith("draft")), []);
  // 右腕は「右腕に頼む」
  const h = boot({}, talkWorld().routes);
  await flush();
  assert.deepEqual([formOf(h).id, formOf(h).placeholder], [HAND, "右腕に頼む"]);
  // ほかのタブでは会話の面ごと無い
  h.last().on.tab("tasks");
  assert.equal(h.last().talk, null);
});

test("n-run: 欄が出るたび・会話が替わるたびに、欄の字をその会話の下書きに書き直す（読み込み中・消えた話題・Claude Code を挟んでも）", async () => {
  const w = talkWorld();
  const slow = held();
  const base5 = w.routes["/api/channels/5/turns"] as (path: string) => unknown;
  let hold5 = true;
  w.routes["/api/channels/5/turns"] = (path: string) => (hold5 ? slow.route() : base5(path));
  const cc = talkWorld().routes["/api/channels/7/turns"] as (path: string) => { status: number; body: Obj };
  w.routes["/api/channels/404/turns"] = { status: 404, body: { error: "not_found" } };
  w.routes[`/api/channels/${HAND}/turns`] = (path: string) => {
    const r = cc(path);
    return { ...r, body: { ...r.body, channel: { ...r.body.channel, id: HAND, kind: "cc" } } };
  };
  const t = boot({ hash: "#/ch/7", kept: { [DRAFTS_KEY]: JSON.stringify({ "7": "七の字" }) } }, w.routes);
  await flush();
  assert.equal(t.page.field, "七の字");
  /** 7 を開き直して、欄の字が 7 の下書きに戻るか */
  const backTo7 = async (where: string): Promise<void> => {
    t.page.field = "前の字";
    t.nav.type("#/ch/7");
    t.app.routeChanged();
    await flush();
    assert.equal(t.page.field, "七の字", where);
  };
  // 読み込み中（5）を挟む
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  assert.equal(t.last().talk.state, "wait");
  await backTo7("読み込み中");
  // 消えた話題を挟む
  t.nav.type("#/ch/404");
  t.app.routeChanged();
  await flush();
  assert.equal(t.last().talk.state, "missing");
  await backTo7("消えた話題");
  // Claude Code のチャンネル（今の殻への 1 行）を挟む
  t.nav.type(`#/ch/${HAND}`);
  t.app.routeChanged();
  await flush();
  assert.equal(formOf(t).kind, "old");
  await backTo7("Claude Code");
  // ほかのタブを挟む
  t.last().on.tab("tasks");
  t.page.field = "前の字";
  t.last().on.tab("talk");
  assert.equal(t.page.field, "七の字", "ほかのタブ");
  hold5 = false;
  await slow.release({ status: 503, body: { error: "x" } });
});

test("n-run: 打つと下書きを覚えて保存し、形が替わった時だけ描く", async () => {
  const t = boot({ hash: "#/ch/7", kept: { [DRAFTS_KEY]: JSON.stringify({ "5": "五" }) } }, talkWorld().routes);
  await flush();
  const draws = t.draws.length;
  const from = t.log.length;
  // 空 → 字: 押せるようになるので 1 回描く。ほかの会話の分は保つ
  t.last().on.input("7", "あ");
  assert.equal(t.draws.length, draws + 1);
  assert.equal(formOf(t).gate, "ok");
  assert.deepEqual(savedDrafts(t), { "5": "五", "7": "あ" });
  // 2 文字目: 形は同じなので描かない（写しは書く・欄の字は書かない）
  t.last().on.input("7", "あい");
  assert.equal(t.draws.length, draws + 1);
  assert.deepEqual(savedDrafts(t), { "5": "五", "7": "あい" });
  assert.deepEqual(t.log.slice(from).filter((x) => x.startsWith("grow") || x.startsWith("draft") || x === "draw"), ["grow 1", "draw", "grow 2"]);
  assert.deepEqual([t.page.mirror, t.page.field], ["あい", ""]);
  // 字数が出る所（残り 200 未満）からは、字数の字が替わるたびに描く
  t.last().on.input("7", "あ".repeat(1700));
  assert.equal(t.draws.length, draws + 1);
  t.last().on.input("7", "あ".repeat(1701));
  assert.equal(t.draws.length, draws + 2);
  assert.deepEqual(formOf(t).count, { text: "1,701 / 1,900", over: false });
  t.last().on.input("7", "あ".repeat(1702));
  assert.equal(t.draws.length, draws + 3);
  // 字 → 空: 押せなくなるので描き、保存から消える
  t.last().on.input("7", "");
  assert.equal(t.draws.length, draws + 4);
  assert.equal(formOf(t).gate, "empty");
  assert.deepEqual(savedDrafts(t), { "5": "五" });
  // 空白だけも下書き（押せないまま）
  t.last().on.input("7", "  ");
  assert.equal(t.draws.length, draws + 4);
  assert.deepEqual(savedDrafts(t), { "5": "五", "7": "  " });
  // 字でない・id の無い物は聞かない
  t.last().on.input("7", 5);
  t.last().on.input(null, "x");
  assert.deepEqual(savedDrafts(t), { "5": "五", "7": "  " });
});

test("n-run: 送ると欄を空にし、仮の行を出し、下端へ送る", async () => {
  const w = talkWorld();
  const post = held();
  w.routes["/api/channels/7/messages"] = post.route;
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.last().on.input("7", "  送る文\n2 行目 \n");
  const from = t.log.length;
  t.last().on.send("7");
  // 欄を空に → POST → 下端へ（この順）。送るのは trim した下書き
  assert.ok(inOrder(t.log.slice(from), ["draft 0", "POST /api/channels/7/messages", "talkTo end"]), t.log.slice(from).join(","));
  assert.deepEqual(sent(t, "7").map((c) => c.body), [{ text: "送る文\n2 行目" }]);
  assert.deepEqual([t.page.field, t.page.mirror], ["", ""]);
  // 行の末尾に仮の行。押せない（送っている）。保存から消える
  const rows = t.last().talk.rows;
  assert.equal(rows.length, 3);
  assert.deepEqual([rows.at(-1).kind, rows.at(-1).text, rows.at(-1).pending], ["me", "送る文\n2 行目", true]);
  assert.deepEqual([formOf(t).gate, formOf(t).title], ["sending", "送っています"]);
  assert.deepEqual(savedDrafts(t), {});
  await post.release({ status: 202, body: { turnId: 50, link: null } });

  // 最後の行が替わったかは仮の行も数える: 下端の近くに居て、データ層に送っている行が足されただけでも（この画面の［送る］を通らなくても）下端へ付く
  const u = boot({ hash: "#/ch/7" }, { ...talkWorld().routes, "/api/channels/7/messages": held().route });
  await flush();
  u.page.box = NEAR();
  const from2 = u.log.length;
  void u.store.send("7", "データ層から");
  assert.equal(u.last().talk.rows.at(-1).pending, true);
  assert.ok(inOrder(u.log.slice(from2), ["talkBox", "draw", "talkTo end"]), u.log.slice(from2).join(","));
  // 既読は turn だけを見る（仮の行で既読を進めない）
  assert.equal(u.store.get().seen["7"], 11);
});

test("n-run: 読み返している最中に送っても下端へ送る", async () => {
  const w = sendWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  // 上を読み返している間に返事が届いた（「↓ 新しい返事」）
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  w.db["7"]?.push(row(12, "agent", "上に居る間に届いた。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.below, true);
  const tos = t.page.tos.length;
  t.last().on.input("7", "送る");
  t.last().on.send("7");
  // 下端へ送り、近いにして描き直す（「↓ 新しい返事」が残らない・既読が進む）
  assert.deepEqual(t.page.tos.slice(tos), ["end"]);
  assert.equal(t.last().talk.below, false);
  assert.equal(t.store.get().seen["7"], 12);
  await flush();
  // 下端の近くとみている（次に届いた返事で下端へ付く）
  t.page.box = NEAR();
  const tos2 = t.page.tos.length;
  w.db["7"]?.push(row(600, "agent", "返事です。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.deepEqual(t.page.tos.slice(tos2), ["end"]);
});

test("n-run: 202 で仮の行が本物の行に替わり、読み直しでサーバーの行になる", async () => {
  const w = sendWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  const drawn = t.draws.length;
  t.last().on.input("7", "送る");
  t.last().on.send("7");
  await flush();
  const after = t.draws.slice(drawn).map((p) => p.talk.rows.at(-1));
  // 仮の行（s:）→ 仮の turn（202 の turnId）→ サーバーの行（同じ id）。行の数は増えたまま 3
  assert.equal(after.some((r) => r.pending === true), true);
  const last = t.last().talk.rows;
  assert.equal(last.length, 3);
  assert.deepEqual([last.at(-1).key, last.at(-1).kind, last.at(-1).text, "pending" in last.at(-1)], [501, "me", "送る", false]);
  assert.equal(t.store.get().turns["7"].turns.at(-1).optimistic, undefined);
  assert.equal(t.store.get().sends["7"], undefined);
  // 送れる状態に戻る（欄は空）
  assert.equal(formOf(t).gate, "empty");
  assert.equal(t.page.field, "");
});

test("n-run: 送れなかったら文を欄に戻し、知らせを出す", async () => {
  const w = talkWorld();
  w.routes["/api/channels/7/messages"] = fail503;
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.last().on.input("7", "送る文");
  t.last().on.send("7");
  await flush();
  assert.deepEqual([t.page.field, t.page.mirror], ["送る文", "送る文"]);
  assert.deepEqual([formOf(t).note, formOf(t).gate], ["送れませんでした。Bot が Discord につながっていません", "ok"]);
  // 仮の行は消える（送れなかった行も描かない）・データ層にも残らない・保存に戻る
  assert.deepEqual(t.last().talk.rows.map((r: Obj) => r.pending === true), [false, false]);
  assert.equal(t.store.get().sends["7"], undefined);
  assert.deepEqual(savedDrafts(t), { "7": "送る文" });
  // 打つと知らせが消える
  t.last().on.input("7", "送る文。");
  assert.equal(formOf(t).note, null);
  // つながらない（通信の失敗）でも同じ。送ると知らせは消えてから出直す
  w.routes["/api/channels/7/messages"] = "throw";
  t.http.routes.set("/api/channels/7/messages", "throw");
  t.last().on.send("7");
  assert.equal(formOf(t).note, null);
  await flush();
  assert.deepEqual([t.page.field, formOf(t).note], ["送る文。", "送れませんでした。サーバーにつながりません"]);
});

test("n-run: 送っている最中に打った字は、戻した文の後ろに残る", async () => {
  const w = talkWorld();
  const post = held();
  w.routes["/api/channels/7/messages"] = post.route;
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.last().on.input("7", "元の文");
  t.last().on.send("7");
  t.last().on.input("7", "打った字");
  assert.deepEqual(savedDrafts(t), { "7": "打った字" });
  await post.release(fail503);
  assert.equal(t.page.field, "元の文\n打った字");
  assert.deepEqual(savedDrafts(t), { "7": "元の文\n打った字" });
});

test("n-run: 送っている最中の 2 回目は送らない", async () => {
  const w = talkWorld();
  const post = held();
  w.routes["/api/channels/7/messages"] = post.route;
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.last().on.input("7", "一");
  t.last().on.send("7");
  // 押した直後の連打・送っている間に打った字の［送る］と Enter
  t.last().on.send("7");
  t.last().on.input("7", "二");
  assert.equal(formOf(t).gate, "sending");
  t.last().on.send("7");
  assert.equal(t.last().on.key("7", ENTER), true);
  assert.equal(sent(t, "7").length, 1);
  assert.equal(post.waiting, 1);
  // 返ったら送れる
  await post.release({ status: 202, body: { turnId: 50, link: null } });
  assert.equal(formOf(t).gate, "ok");
  t.last().on.send("7");
  assert.deepEqual(sent(t, "7").map((c) => c.body.text), ["一", "二"]);
  await post.release({ status: 202, body: { turnId: 51, link: null } });
});

test("n-run: 1,900 字を超えた文・空の文は送らない", async () => {
  const w = sendWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.last().on.input("7", "あ".repeat(1901));
  assert.deepEqual([formOf(t).gate, formOf(t).count], ["over", { text: "1,901 / 1,900", over: true }]);
  t.last().on.send("7");
  assert.equal(t.last().on.key("7", ENTER), true);
  t.last().on.input("7", "   \n ");
  assert.equal(formOf(t).gate, "empty");
  t.last().on.send("7");
  assert.equal(t.last().on.key("7", ENTER), true);
  assert.equal(sent(t, "7").length, 0);
  // 前後の空白は数えない（1,900 字は送れる）。欄も保存もそのまま
  assert.equal(t.page.field, "");
  assert.deepEqual(savedDrafts(t), { "7": "   \n " });
  t.last().on.input("7", " " + "あ".repeat(1900) + "\n");
  t.last().on.send("7");
  assert.deepEqual(sent(t, "7").map((c) => c.body.text.length), [1900]);
  await flush();
});

test("n-run: Enter はタッチが主でなければ送り、変換中は送らない", async () => {
  const w = sendWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  const cases: Array<[boolean, Obj, boolean]> = [
    // [タッチが主, 鍵, 送るか]
    [false, {}, true],
    [false, { composing: true }, false],
    [false, { shift: true }, false],
    [false, { composing: true, ctrl: true }, false],
    [true, {}, false],
    [true, { composing: true }, false],
    [true, { ctrl: true }, true],
    [true, { meta: true }, true],
  ];
  for (const [touch, k, want] of cases) {
    t.page.touching = touch;
    t.last().on.input("7", "文");
    const n = sent(t, "7").length;
    assert.equal(t.last().on.key("7", { ...ENTER, ...k }), want, JSON.stringify([touch, k]));
    assert.equal(sent(t, "7").length, n + (want ? 1 : 0), JSON.stringify([touch, k]));
    await flush();
    t.last().on.input("7", "");
  }
  // Enter のほかの鍵は聞かない。形の変な鍵も
  t.last().on.input("7", "文");
  for (const k of [{ ...ENTER, key: "a" }, null, "Enter"]) assert.equal(t.last().on.key("7", k), false, JSON.stringify(k));
  assert.equal(sent(t, "7").length, 3);
  // enterkeyhint は描いた時のタッチで決まる
  t.page.touching = true;
  t.last().on.input("7", "");
  assert.equal(formOf(t).hint, "enter");
  t.page.touching = false;
  t.last().on.input("7", "x");
  assert.equal(formOf(t).hint, "send");
});

test("n-run: 会話を替えた後に届いた「送る」は送らない", async () => {
  const w = sendWorld();
  const slow = held();
  const base5 = w.routes["/api/channels/5/turns"] as (path: string) => unknown;
  let hold5 = true;
  w.routes["/api/channels/5/turns"] = (path: string) => (hold5 ? slow.route() : base5(path));
  const t = boot({ hash: "#/ch/7", kept: { [DRAFTS_KEY]: JSON.stringify({ "5": "五の下書き", "404": "消えた所" }) } }, w.routes);
  await flush();
  t.last().on.input("7", "七");
  // 5 を開いた（読み込み中）: 前の会話（7）からの「送る」・打つは聞かない。読み込み中の 5 の「送る」も送らない（欄が無い）
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  assert.equal(t.last().talk.state, "wait");
  t.last().on.send("7");
  assert.equal(t.last().on.key("7", ENTER), true);
  t.last().on.send("5");
  t.last().on.input("7", "七に足した");
  t.last().on.input("5", "五に打った");
  assert.deepEqual(savedDrafts(t), { "5": "五の下書き", "404": "消えた所", "7": "七" });
  // 読めた後: 7 からの物は聞かない
  hold5 = false;
  await slow.release(base5("/api/channels/5/turns?limit=50"));
  assert.equal(t.last().talk.state, "ready");
  assert.equal(t.page.field, "五の下書き");
  t.last().on.send("7");
  t.last().on.input("7", "七にまた");
  assert.deepEqual(savedDrafts(t), { "5": "五の下書き", "404": "消えた所", "7": "七" });
  // 消えた話題の下書きも送らない
  t.nav.type("#/ch/404");
  t.app.routeChanged();
  await flush();
  assert.equal(t.last().talk.state, "missing");
  t.last().on.send("404");
  assert.equal(t.http.calls.filter((c) => c.method === "POST" && c.path.endsWith("/messages")).length, 0);
  // 開いている 5 には送れる
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  t.last().on.send("5");
  assert.deepEqual(sent(t, "5").map((c) => c.body.text), ["五の下書き"]);
  await flush();
});

test("n-run: Claude Code のチャンネルには、覚えた下書きが在っても送らない", async () => {
  const c = talkWorld();
  const base = c.routes["/api/channels/5/turns"] as (path: string) => { status: number; body: Obj };
  c.routes["/api/channels/5/turns"] = (path: string) => {
    const r = base(path);
    return { ...r, body: { ...r.body, channel: { ...r.body.channel, kind: "cc" } } };
  };
  const t = boot({ hash: "#/ch/5", kept: { [DRAFTS_KEY]: JSON.stringify({ "5": "端末へ" }) } }, c.routes);
  await flush();
  assert.equal(formOf(t).kind, "old");
  t.last().on.send("5");
  t.last().on.input("5", "x");
  assert.equal(t.http.calls.filter((call) => call.method === "POST" && call.path.endsWith("/messages")).length, 0);
  assert.deepEqual(savedDrafts(t), { "5": "端末へ" });
});

test("n-run: 会話を替えると、同じ描きの中で欄の字を入れ替える", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7", kept: { [DRAFTS_KEY]: JSON.stringify({ "7": "七の字", "5": "五の下書きだよ" }) } }, w.routes);
  await flush();
  /** 欄の字を書いた直前が描きか（同じ描きの中で、箱を送る前に書いた） */
  const rightAfterDraw = (from: number, n: number): boolean => {
    const items = t.log.slice(from);
    const i = items.indexOf(`draft ${n}`);
    return i > 0 && items[i - 1] === "draw" && items.slice(i).some((x) => x === "talkTo end");
  };
  assert.ok(rightAfterDraw(0, 3), t.log.join(","));
  assert.equal(t.page.field, "七の字");
  let from = t.log.length;
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  await flush();
  assert.ok(rightAfterDraw(from, 7), t.log.slice(from).join(","));
  assert.equal(t.page.field, "五の下書きだよ");
  // 読んである 7 へ戻る: 最初の描きの直後に 7 の字
  from = t.log.length;
  t.nav.back();
  t.app.routeChanged();
  assert.ok(rightAfterDraw(from, 3), t.log.slice(from).join(","));
  assert.equal(t.page.field, "七の字");
  // 同じ会話を描き直しても書かない（打っている字を壊さない）
  from = t.log.length;
  t.last().on.input("7", "七の字に足す");
  await t.clock.advance(POLL.STATUS);
  assert.deepEqual(t.log.slice(from).filter((x) => x.startsWith("draft")), []);
  // 下書きの無い会話へ替えると空にする
  t.nav.type(`#/ch/${HAND}`);
  t.app.routeChanged();
  await flush();
  assert.equal(t.page.field, "");
});

test("n-run: 送っている最中に会話を替えて失敗しても、開いている会話の欄は触らない", async () => {
  const w = talkWorld();
  const post = held();
  w.routes["/api/channels/7/messages"] = post.route;
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.last().on.input("7", "七を送る");
  t.last().on.send("7");
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  await flush();
  t.last().on.input("5", "五を打つ");
  const from = t.log.length;
  await post.release(fail503);
  // 5 の欄には書かない・知らせも出ない
  assert.deepEqual(t.log.slice(from).filter((x) => x.startsWith("draft")), []);
  assert.equal(t.page.field, "");
  assert.deepEqual([formOf(t).id, formOf(t).note, formOf(t).gate], ["5", null, "ok"]);
  assert.deepEqual(savedDrafts(t), { "7": "七を送る", "5": "五を打つ" });
  // 7 に戻ると文と知らせが在る
  t.nav.back();
  t.app.routeChanged();
  assert.equal(t.page.field, "七を送る");
  assert.deepEqual([formOf(t).id, formOf(t).note], ["7", "送れませんでした。Bot が Discord につながっていません"]);
});

test("n-run: 起動の時に保存の下書きを読む、ほかの窓が替えた分は開いていない会話だけ取り込む", async () => {
  const t = boot({ hash: "#/ch/7", kept: { [DRAFTS_KEY]: JSON.stringify({ "7": "七", "5": "五" }) } }, talkWorld().routes);
  await flush();
  assert.deepEqual([t.page.field, formOf(t).gate], ["七", "ok"]);
  // ほかの窓が両方替えた: 開いている 7 の欄は替えない・描かない
  t.keep.map.set(DRAFTS_KEY, JSON.stringify({ "7": "別の窓の七", "5": "別の窓の五", "100": "右腕へ" }));
  const draws = t.draws.length;
  const from = t.log.length;
  t.app.kept(DRAFTS_KEY);
  assert.equal(t.draws.length, draws);
  assert.deepEqual(t.log.slice(from), []);
  assert.equal(t.page.field, "七");
  // 開いていない会話は取り込んだ物
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  await flush();
  assert.equal(t.page.field, "別の窓の五");
  t.nav.type(`#/ch/${HAND}`);
  t.app.routeChanged();
  await flush();
  assert.equal(t.page.field, "右腕へ");
  // 7 はこの窓の字のまま
  t.nav.type("#/ch/7");
  t.app.routeChanged();
  assert.equal(t.page.field, "七");
  // 全部消された（key が null）: 開いている会話（5）のほかは無くなる。ほかの鍵では取り込まない
  t.keep.map.clear();
  t.app.kept("other");
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  assert.equal(t.page.field, "別の窓の五");
  t.app.kept(null);
  t.nav.type("#/ch/7");
  t.app.routeChanged();
  assert.equal(t.page.field, "");
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  assert.equal(t.page.field, "別の窓の五");
  // 壊れた保存の字は空として読む
  const u = boot({ hash: "#/ch/7", kept: { [DRAFTS_KEY]: "{" } }, talkWorld().routes);
  await flush();
  assert.deepEqual([u.page.field, formOf(u).gate], ["", "empty"]);
});

test("n-run: 変換中の Esc は押して入る画面を閉じない", async () => {
  const t = boot({ hash: "#/look" });
  await flush();
  assert.equal(t.app.keyDown("Escape", true), false);
  assert.deepEqual([t.nav.backs, t.nav.replaces.length], [0, 0]);
  assert.deepEqual(t.last().route, push("look"));
  assert.equal(t.app.keyDown("Escape", false), true);
  assert.deepEqual(t.nav.replaces, [{ mark: null, hash: "" }]);
});

test("n-run: 401 で落ちたら文は戻し、知らせは出さない", async () => {
  const w = talkWorld();
  w.routes["/api/channels/7/messages"] = { status: 401, body: { error: "unauthorized" } };
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.last().on.input("7", "送る文");
  t.last().on.send("7");
  await flush();
  assert.equal(t.last().gate, true);
  // つなぎ直しの面の間は欄が無い（本物の page.draft は何も書かない）ので、欄の字ではなく、保存と配線の下書きに文が戻った事を見る
  assert.deepEqual(savedDrafts(t), { "7": "送る文" });
  assert.deepEqual([formOf(t).gate, formOf(t).note], ["ok", null]);
  // つなぎ直す（読み込み直す）と、覚えた文が欄に出る
  const again = boot({ hash: "#/ch/7", kept: Object.fromEntries(t.keep.map) }, talkWorld().routes);
  await flush();
  assert.deepEqual([again.last().gate, again.page.field, formOf(again).gate], [false, "送る文", "ok"]);
});

test("n-run: 送った直後の描きが投げても、送れなかった時は文が戻り、次が送れる", async () => {
  const w = sendWorld();
  const post = held();
  w.routes["/api/channels/7/messages"] = post.route;
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  // 読み返している最中（下端へ送る時に描き直す）
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  t.last().on.input("7", "送る文");
  // 仮の行の描き（データ層の購読者。データ層が受け止める）と、下端へ送る描きの 2 回を投げさせる
  t.drawFail.left = 2;
  assert.throws(() => t.last().on.send("7"), /draw/);
  assert.equal(t.drawFail.left, 0);
  await post.release(fail503);
  assert.deepEqual([t.page.field, formOf(t).gate, formOf(t).note], ["送る文", "ok", "送れませんでした。Bot が Discord につながっていません"]);
  assert.deepEqual(savedDrafts(t), { "7": "送る文" });
  // もう一度送れる
  t.last().on.send("7");
  assert.equal(sent(t, "7").length, 2);
  await post.release({ status: 202, body: { turnId: 50, link: null } });
  assert.equal(formOf(t).gate, "empty");
});

test("n-run: 送れなかった後、打たずにもう一度送ると知らせが消える", async () => {
  const w = talkWorld();
  const post = held();
  w.routes["/api/channels/7/messages"] = post.route;
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.last().on.input("7", "送る文");
  t.last().on.send("7");
  await post.release(fail503);
  assert.equal(formOf(t).note, "送れませんでした。Bot が Discord につながっていません");
  // 欄の文のまま、打たずに送る
  t.last().on.send("7");
  assert.deepEqual(sent(t, "7").map((c) => c.body.text), ["送る文", "送る文"]);
  assert.deepEqual([formOf(t).note, formOf(t).gate], [null, "sending"]);
  await post.release({ status: 202, body: { turnId: 50, link: null } });
  assert.equal(formOf(t).note, null);
});

test("n-run: 送っている最中は会話ごと", async () => {
  const w = sendWorld();
  const post = held();
  w.routes["/api/channels/7/messages"] = post.route;
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.last().on.input("7", "七へ");
  t.last().on.send("7");
  assert.equal(formOf(t).gate, "sending");
  // 7 の応答を待ったまま 5 を開く: 5 は送っている最中でなく、送れる
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  await flush();
  t.last().on.input("5", "五へ");
  assert.deepEqual([formOf(t).id, formOf(t).gate], ["5", "ok"]);
  t.last().on.send("5");
  assert.deepEqual(sent(t, "5").map((c) => c.body.text), ["五へ"]);
  await flush();
  // 7 に戻ると、7 はまだ送っている最中
  t.nav.type("#/ch/7");
  t.app.routeChanged();
  assert.deepEqual([formOf(t).id, formOf(t).gate], ["7", "sending"]);
  await post.release({ status: 202, body: { turnId: 50, link: null } });
  assert.equal(formOf(t).gate, "empty");
});

test("n-run: 会話を替えたら前の会話の行と送っている最中の文の購読を外す", async () => {
  // 生きている購読をデータ層の口で数える（時間や描きの回数には依らない）
  const f = fakeEnv({ hash: "#/ch/7" });
  const w = talkWorld();
  const post = held();
  w.routes["/api/channels/7/messages"] = post.route;
  for (const [path, r] of Object.entries(w.routes)) f.http.routes.set(path, r as never);
  const live = new Map<string, number>();
  const store = f.env.store as Obj;
  const subscribe = store.subscribe as (kind: string, fn: () => void) => () => void;
  store.subscribe = (kind: string, fn: () => void) => {
    live.set(kind, (live.get(kind) ?? 0) + 1);
    const off = subscribe(kind, fn);
    let on = true;
    return () => {
      if (on) live.set(kind, (live.get(kind) ?? 0) - 1);
      on = false;
      off();
    };
  };
  const app = createApp(f.env);
  app.start();
  await flush();
  const subs = () => ["turns:7", "sends:7", "turns:5", "sends:5"].map((k) => live.get(k) ?? 0);
  assert.deepEqual(subs(), [1, 1, 0, 0]);
  const on = f.draws.at(-1)?.on;
  on.input("7", "七へ");
  on.send("7");
  f.nav.type("#/ch/5");
  app.routeChanged();
  await flush();
  assert.deepEqual(subs(), [0, 0, 1, 1]);
  // 7 の 202（データ層が 7 の行と送っている行を替える）の後も、5 の面は同じ行の形のまま
  const view = f.draws.at(-1)?.talk;
  await post.release({ status: 202, body: { turnId: 50, link: null } });
  assert.equal(f.draws.at(-1)?.talk.rows, view.rows);
  assert.equal(f.draws.at(-1)?.talk.id, "5");
});

test("n-run: 右腕の会話には、その番号の id へ送る", async () => {
  const w = sendWorld();
  const t = boot({}, w.routes);
  await flush();
  assert.equal(t.nav.hash(), "");
  t.last().on.input(HAND, "頼む");
  t.last().on.send(HAND);
  assert.deepEqual(t.http.calls.filter((c) => c.method === "POST" && c.path.endsWith("/messages")).map((c) => [c.path, c.body]), [[`/api/channels/${HAND}/messages`, { text: "頼む" }]]);
  await flush();
  assert.equal(t.last().talk.rows.at(-1).text, "頼む");
});

// ===== 枠の高さと焦点（§4.6 の N1b-3）。箱は page.box、焦点は page.lost（失われているか）と page.inside（欄に在るか） =====
/** 下のタブが木に在るか */
const tabsShown = (t: { last(): Obj }): boolean => find(shellOf(t.last()), "n-tabs").length > 0;
/** from より後の log の talkTo end の数 */
const ends = (t: { log: string[] }, from: number): number => t.log.slice(from).filter((x) => x === "talkTo end").length;

test("n-run: 下端の近くで打つと、伸びた分だけ下端へ付け直す", async () => {
  const t = boot({ hash: "#/ch/7" }, talkWorld().routes);
  await flush();
  const box = NEAR();
  t.page.box = box;
  t.last().on.scroll(NEAR());
  // 写しを書くと欄が伸び、箱が 1 行につき 60 縮む（scroll は来ない。縮んだ後に測ると下端から離れている）
  const grow = t.page.grow;
  t.page.grow = (text: string) => {
    grow(text);
    box.clientHeight = 600 - 60 * (text.split("\n").length - 1);
  };
  const from = t.log.length;
  const drawn = t.draws.length;
  t.last().on.input("7", "1 行目\n2 行目");
  // 測るのは写しを書く前（替わる前の近さ）
  assert.ok(inOrder(t.log.slice(from), ["talkBox", "grow 9", "talkTo end"]), t.log.slice(from).join(","));
  assert.equal(box.clientHeight, 540);
  // 形が替わらない打ち足しでも毎回付け直し、描かない（伸びたかは測らない）
  const drawn2 = t.draws.length;
  const from2 = t.log.length;
  t.last().on.input("7", "1 行目\n2 行目\n3 行目");
  assert.deepEqual(t.log.slice(from2), ["talkBox", "grow 14", "talkTo end"]);
  assert.equal(t.draws.length, drawn2);
  assert.equal(drawn2, drawn + 1);

  // 上を読んでいる時は動かさない（測り直すだけ。近さは替わらないので描かない）
  const u = boot({ hash: "#/ch/7" }, talkWorld().routes);
  await flush();
  u.page.box = FAR();
  u.last().on.scroll(FAR());
  u.last().on.input("7", "あ");
  const from3 = u.log.length;
  const drawn3 = u.draws.length;
  u.last().on.input("7", "あい");
  assert.deepEqual(u.log.slice(from3), ["talkBox", "grow 2", "talkBox"]);
  assert.equal(u.draws.length, drawn3);
  assert.equal(u.page.tos.includes("end"), true, "開いた時の下端");
  assert.equal(ends(u, from3), 0);
});

test("n-run: 上を読んでいる時に箱が広がって下端に届いたら、既読を送る", async () => {
  const w = talkWorld();
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  w.db["7"]?.push(row(12, "agent", "上に居る間に届いた。"));
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.equal(t.last().talk.below, true);
  const posts = readPosts(t, "7");
  // 窓が縦に伸びて、scroll が来ないまま下端に届いた
  t.page.box = { scrollTop: 300, clientHeight: 1700, scrollHeight: 2000 };
  const from = t.log.length;
  t.app.resized();
  assert.deepEqual([t.last().talk.below, ends(t, from)], [false, 0]);
  await flush();
  assert.equal(readPosts(t, "7"), posts + 1);
  assert.equal(t.store.get().seen["7"], 12);
});

test("n-run: 窓の大きさが替わったら、近かった時だけ下端へ", async () => {
  const t = boot({ hash: "#/ch/7" }, talkWorld().routes);
  await flush();
  t.page.box = NEAR();
  t.last().on.scroll(NEAR());
  const drawn = t.draws.length;
  let from = t.log.length;
  t.app.resized();
  assert.deepEqual(t.log.slice(from), ["talkTo end"]);
  // 読み返している時は動かさず、近さが替わらなければ描かない
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  const drawn2 = t.draws.length;
  from = t.log.length;
  t.app.resized();
  assert.deepEqual(t.log.slice(from), ["talkBox"]);
  assert.equal(t.draws.length, drawn2);
  assert.equal(drawn2, drawn + 1);
  // ほかのタブ・読み込み中の会話では何もしない（近かったとみていても）
  t.page.box = NEAR();
  t.last().on.scroll(NEAR());
  t.last().on.tab("tasks");
  from = t.log.length;
  const drawn3 = t.draws.length;
  t.app.resized();
  assert.deepEqual([t.log.slice(from), t.draws.length], [[], drawn3]);
  const slow = held();
  const u = boot({ hash: "#/ch/7" }, { ...talkWorld().routes, "/api/channels/7/turns": slow.route });
  assert.equal(u.last().talk.state, "wait");
  from = u.log.length;
  u.app.resized();
  assert.deepEqual(u.log.slice(from), []);
  await slow.release({ status: 503, body: { error: "x" } });
});

test("n-run: タッチで入力欄に入ると下のタブを隠し、出ると 1 拍 置いて戻す", async () => {
  const t = boot({ hash: "#/ch/7", touch: true }, talkWorld().routes);
  await flush();
  assert.deepEqual([t.last().typing, tabsShown(t)], [false, true]);
  const drawn = t.draws.length;
  const from = t.log.length;
  t.last().on.focus();
  assert.equal(t.draws.length, drawn + 1);
  assert.deepEqual([t.last().typing, tabsShown(t)], [true, false]);
  // 隠すと箱が伸びる: 近くに居たので描いた後に下端へ
  assert.ok(inOrder(t.log.slice(from), ["draw", "talkTo end"]), t.log.slice(from).join(","));
  // 2 回目は何もしない
  t.last().on.focus();
  assert.equal(t.draws.length, drawn + 1);
  // 出る: すぐには戻さず、0 の予約を 1 つ
  const sets = t.clock.app.sets.length;
  t.last().on.blur();
  assert.deepEqual(t.clock.app.sets.slice(sets).map((j) => j.ms), [0]);
  assert.deepEqual([t.last().typing, t.draws.length], [true, drawn + 1]);
  const from2 = t.log.length;
  await t.clock.ring(t.clock.app.sets.at(-1)!.id);
  assert.deepEqual([t.last().typing, tabsShown(t)], [false, true]);
  assert.ok(inOrder(t.log.slice(from2), ["draw", "talkTo end"]), t.log.slice(from2).join(","));
  // 打っていない時の blur は予約しない
  const sets2 = t.clock.app.sets.length;
  t.last().on.blur();
  assert.equal(t.clock.app.sets.length, sets2);

  // PC（タッチが主でない）は隠さない
  const u = boot({ hash: "#/ch/7" }, talkWorld().routes);
  await flush();
  const udrawn = u.draws.length;
  u.last().on.focus();
  u.last().on.blur();
  assert.deepEqual([u.draws.length, u.last().typing, tabsShown(u)], [udrawn, false, true]);
  assert.equal(u.clock.app.sets.filter((j) => j.ms === 0).length, 0);
});

test("n-run: 焦点が 1 度外れても欄に戻っていれば、タブを戻さない", async () => {
  const t = boot({ hash: "#/ch/7", touch: true }, talkWorld().routes);
  await flush();
  t.last().on.focus();
  t.last().on.blur();
  // ［送る］を押して 1 度外れ、鳴る前に欄へ戻った
  t.page.inside = true;
  const drawn = t.draws.length;
  await t.clock.ring(t.clock.app.sets.at(-1)!.id);
  assert.deepEqual([t.last().typing, t.draws.length, tabsShown(t)], [true, drawn, false]);
  // 本当に外れた時は戻す
  t.page.inside = false;
  t.last().on.blur();
  await t.clock.ring(t.clock.app.sets.at(-1)!.id);
  assert.equal(t.last().typing, false);
});

test("n-run: 入力欄が無くなったら、打っている間を終える", async () => {
  const w = talkWorld();
  const slow = held();
  const base5 = w.routes["/api/channels/5/turns"] as (path: string) => unknown;
  let hold5 = true;
  w.routes["/api/channels/5/turns"] = (path: string) => (hold5 ? slow.route() : base5(path));
  const t = boot({ hash: "#/ch/7", touch: true }, w.routes);
  await flush();
  // 会話を替えた（読み込み中で欄が無い）: その描きで終える。欄から焦点が出た 1 拍は、会話を替えた後に鳴る
  t.last().on.focus();
  assert.equal(t.last().typing, true);
  const sets = t.clock.app.sets.length;
  t.last().on.blur();
  const beat = t.clock.app.sets.slice(sets).find((x) => x.ms === 0);
  assert.ok(beat !== undefined, "1 拍の予約が無い");
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  assert.deepEqual([t.last().talk.state, t.last().typing, tabsShown(t)], ["wait", false, true]);
  // 後から 1 拍が鳴っても、もう打っている間でないので描かない
  const drawn = t.draws.length;
  await t.clock.ring(beat.id);
  assert.equal(t.draws.length, drawn);
  hold5 = false;
  await slow.release({ status: 503, body: { error: "x" } });
  // ほかのタブ
  t.nav.type("#/ch/7");
  t.app.routeChanged();
  await flush();
  t.last().on.focus();
  t.last().on.tab("tasks");
  assert.equal(t.last().typing, false);
  // 帰っても、焦点が入るまでは打っている間でない
  t.last().on.tab("talk");
  assert.deepEqual([t.last().typing, tabsShown(t)], [false, true]);
  // 押して入る画面（設定）が重なった
  t.last().on.focus();
  t.last().on.look();
  assert.equal(t.last().typing, false);
  t.last().on.back();
  t.app.routeChanged();
  await t.clock.advance(PUSH_LEAVE_MS);
  // つなぎ直しの面
  t.last().on.focus();
  assert.equal(t.last().typing, true);
  t.http.routes.set("/api/status", { status: 401, body: { error: "unauthorized" } });
  await t.clock.advance(POLL.STATUS);
  assert.deepEqual([t.last().gate, t.last().typing], [true, false]);
});

test("n-run: 「↓ 新しい返事」の後の焦点は、PC は入力欄・タッチは題", async () => {
  for (const [touch, to] of [[false, "input"], [true, "title"]] as const) {
    const w = talkWorld();
    const t = boot({ hash: "#/ch/7", touch }, w.routes);
    await flush();
    t.page.box = FAR();
    t.last().on.scroll(FAR());
    w.db["7"]?.push(row(12, "agent", "届いた。"));
    await t.clock.advance(POLL.TURNS_IDLE);
    assert.equal(t.last().talk.below, true);
    // 押したボタンが消えて焦点が失われる
    t.page.lost = true;
    const from = t.log.length;
    pressIn(t, "n-conv-new");
    assert.ok(inOrder(t.log.slice(from), ["talkTo end", `refocus ${to}`]), t.log.slice(from).join(","));
    assert.deepEqual(t.log.slice(from).filter((x) => x.startsWith("refocus")), [`refocus ${to}`]);
    assert.equal(t.page.inside, to === "input");
  }
  // 入力欄の無い会話（Claude Code）は PC でも題
  const c = talkWorld();
  const base = c.routes["/api/channels/5/turns"] as (path: string) => { status: number; body: Obj };
  c.routes["/api/channels/5/turns"] = (path: string) => {
    const r = base(path);
    return { ...r, body: { ...r.body, channel: { ...r.body.channel, kind: "cc" } } };
  };
  const u = boot({ hash: "#/ch/5" }, c.routes);
  await flush();
  assert.equal(formOf(u).kind, "old");
  const from = u.log.length;
  u.last().on.end();
  assert.deepEqual(u.log.slice(from).filter((x) => x.startsWith("refocus")), ["refocus title"]);
});

/** n 行の会話 "5"（id 1〜n）と、60 行の会話 "7"（id 101〜160） */
function olderWorld(n: number) {
  const w = talkWorld();
  w.db["5"] = Array.from({ length: n }, (_, i) => row(i + 1, i % 2 === 0 ? "owner" : "agent", `${i + 1} 番目`));
  w.db["7"] = Array.from({ length: 60 }, (_, i) => row(101 + i, i % 2 === 0 ? "owner" : "agent", `${101 + i} 番目`));
  return w;
}
/** from より後の log の refocus */
const refocuses = (t: { log: string[] }, from: number): string[] => t.log.slice(from).filter((x) => x.startsWith("refocus"));
const TOP_BOX = (): Box => ({ scrollTop: 10, clientHeight: 600, scrollHeight: 2000 });

test("n-run: ［前の会話を読む］を押して前が尽きたら題へ、まだ在れば動かさない", async () => {
  // 60 行: 押して読み足すと前が尽きる（焦点は押したボタンと一緒に失われる）
  const t = boot({ hash: "#/ch/5" }, longWorld().routes);
  await flush();
  assert.equal(t.last().talk.older, "more");
  let from = t.log.length;
  pressIn(t, "n-conv-btn");
  await flush();
  assert.equal(t.last().talk.older, "none");
  assert.deepEqual(refocuses(t, from), ["refocus title"]);
  // 120 行: 押して読み足してもまだ前が在る（ボタンは残る）
  const u = boot({ hash: "#/ch/5" }, olderWorld(120).routes);
  await flush();
  from = u.log.length;
  pressIn(u, "n-conv-btn");
  await flush();
  assert.deepEqual([u.last().talk.older, u.last().talk.rows.length], ["more", 100]);
  assert.deepEqual(refocuses(u, from), []);
  // その後 scroll で読み足して尽きても、押した覚えは残っていない
  from = u.log.length;
  u.page.box = TOP_BOX();
  u.last().on.scroll(TOP_BOX());
  await flush();
  assert.deepEqual([u.last().talk.older, u.last().talk.rows.length], ["none", 120]);
  assert.deepEqual(refocuses(u, from), []);
  // 押して失敗した後も、覚えは残らない（次の scroll の読み足しで尽きても動かさない）
  const w = longWorld();
  const ok = w.routes["/api/channels/5/turns"] as (path: string) => unknown;
  let fail = true;
  w.routes["/api/channels/5/turns"] = (path: string) => (fail && path.includes("before=") ? { status: 500, body: { error: "x" } } : ok(path));
  const v = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  pressIn(v, "n-conv-btn");
  await flush();
  assert.equal(v.last().talk.older, "more");
  fail = false;
  from = v.log.length;
  v.page.box = TOP_BOX();
  v.last().on.scroll(TOP_BOX());
  await flush();
  assert.equal(v.last().talk.older, "none");
  assert.deepEqual(refocuses(v, from), []);
});

test("n-run: scroll で読み足して前が尽きても、焦点を動かさない", async () => {
  const t = boot({ hash: "#/ch/5" }, longWorld().routes);
  await flush();
  // 何にも焦点が無い（失われているのと同じに見える）
  t.page.lost = true;
  const from = t.log.length;
  t.page.box = TOP_BOX();
  t.last().on.scroll(TOP_BOX());
  await flush();
  assert.equal(t.last().talk.older, "none");
  assert.deepEqual(refocuses(t, from), []);
  assert.equal(t.page.lost, true);
});

test("n-run: ［前の会話を読む］を押した後に会話を替えたら、題へ送らない", async () => {
  const w = olderWorld(60);
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  await flush();
  // 5 の読み足しは、検査が放すまで終わらない
  let release: () => void = () => undefined;
  const pending = new Promise<void>((done) => {
    release = done;
  });
  const store = t.env.store as Obj;
  const older = store.older as (id: string) => Promise<void>;
  store.older = (id: string) => (id === "5" ? pending.then(() => older(id)) : older(id));
  pressIn(t, "n-conv-btn");
  assert.equal(t.last().talk.older, "busy");
  // 7 へ移り、scroll で読み足して 7 の前が尽きる（押したのは 5）
  t.last().on.open("7");
  await flush();
  assert.deepEqual([t.last().talk.id, t.last().talk.older], ["7", "more"]);
  const from = t.log.length;
  t.page.box = TOP_BOX();
  t.last().on.scroll(TOP_BOX());
  await flush();
  assert.deepEqual([t.last().talk.id, t.last().talk.older], ["7", "none"]);
  // 5 の読み足しが後から終わって前が尽きても、7 の面では送らない
  release();
  await flush();
  assert.deepEqual(refocuses(t, from), []);
  // 5 へ戻っても、押した覚えは残っていない
  t.nav.type("#/ch/5");
  t.app.routeChanged();
  await flush();
  assert.equal(t.last().talk.older, "none");
  assert.deepEqual(refocuses(t, from), []);

  // 押した会話から離れて、読み足しの最中に戻ってきた: 離れた時に覚えを消したので、尽きても送らない
  const u = boot({ hash: "#/ch/5" }, olderWorld(60).routes);
  await flush();
  let release2: () => void = () => undefined;
  const pending2 = new Promise<void>((done) => {
    release2 = done;
  });
  const store2 = u.env.store as Obj;
  const older2 = store2.older as (id: string) => Promise<void>;
  store2.older = (id: string) => (id === "5" ? pending2.then(() => older2(id)) : older2(id));
  pressIn(u, "n-conv-btn");
  u.last().on.open("7");
  await flush();
  u.nav.type("#/ch/5");
  u.app.routeChanged();
  await flush();
  assert.deepEqual([u.last().talk.id, u.last().talk.older], ["5", "busy"]);
  const from2 = u.log.length;
  release2();
  await flush();
  assert.equal(u.last().talk.older, "none");
  assert.deepEqual(refocuses(u, from2), []);
});

test("n-run: 送れなかった時、近ければ下端へ付け直す", async () => {
  const w = talkWorld();
  const post = held();
  w.routes["/api/channels/7/messages"] = post.route;
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  t.page.box = NEAR();
  t.last().on.scroll(NEAR());
  t.last().on.input("7", "送る文\n2 行目");
  t.last().on.send("7");
  // 文が欄に戻ると欄が伸び、箱が縮む（scroll は来ない）。戻る前は近くに居た
  t.page.box = () => ({ scrollTop: 1400, clientHeight: t.page.field === "" ? 600 : 400, scrollHeight: 2000 });
  const from = t.log.length;
  await post.release(fail503);
  assert.equal(formOf(t).note, "送れませんでした。Bot が Discord につながっていません");
  assert.ok(inOrder(t.log.slice(from), ["draft 8", "draw", "talkTo end"]), t.log.slice(from).join(","));
  // 読み返している時は動かさない
  const u = boot({ hash: "#/ch/7" }, { ...talkWorld().routes, "/api/channels/7/messages": fail503 });
  await flush();
  u.last().on.input("7", "送る文");
  u.last().on.send("7");
  u.page.box = FAR();
  u.last().on.scroll(FAR());
  const from2 = u.log.length;
  await flush();
  assert.equal(formOf(u).note, "送れませんでした。Bot が Discord につながっていません");
  assert.equal(ends(u, from2), 0);
});

test("n-run: ［送る］を押した後、焦点が失われていれば PC は欄へ戻し、タッチは動かさない", async () => {
  for (const touch of [false, true]) {
    const t = boot({ hash: "#/ch/7", touch }, sendWorld().routes);
    await flush();
    t.last().on.input("7", "送る");
    t.page.lost = true;
    const from = t.log.length;
    t.last().on.send("7");
    const refocus = t.log.slice(from).filter((x) => x.startsWith("refocus"));
    assert.deepEqual(refocus, touch ? [] : ["refocus input"], String(touch));
    if (!touch) assert.ok(inOrder(t.log.slice(from), ["talkTo end", "refocus input"]), t.log.slice(from).join(","));
    assert.equal(t.page.inside, !touch);
    await flush();
  }
  // 送らなかった時（空）は動かさない
  const u = boot({ hash: "#/ch/7" }, sendWorld().routes);
  await flush();
  const from = u.log.length;
  u.last().on.send("7");
  assert.deepEqual(u.log.slice(from), []);
});

test("n-run: 下端の近くとみていても箱が離れていたら（手順を開いた後）、打っても・欄に入っても・出ても・送れなくても下端へ飛ばない", async () => {
  // 打つ: 手順を開いて箱が下端から離れた（scroll は来ないので、配線は近くとみたまま）
  const a = boot({ hash: "#/ch/7" }, talkWorld().routes);
  await flush();
  a.page.box = FAR();
  let from = a.log.length;
  a.last().on.input("7", "あ");
  assert.equal(ends(a, from), 0, "打つ");

  // 欄に入る（タッチ）: タブが隠れても飛ばない
  const b = boot({ hash: "#/ch/7", touch: true }, talkWorld().routes);
  await flush();
  b.page.box = FAR();
  from = b.log.length;
  b.last().on.focus();
  assert.equal(b.last().typing, true);
  assert.equal(ends(b, from), 0, "欄に入る");

  // 欄から出る（1 拍の後）: 入った時は下端に居て、打っている間に手順を開いた
  const c = boot({ hash: "#/ch/7", touch: true }, talkWorld().routes);
  await flush();
  c.last().on.focus();
  c.page.box = FAR();
  c.last().on.blur();
  from = c.log.length;
  await c.clock.ring(c.clock.app.sets.at(-1)!.id);
  assert.equal(c.last().typing, false);
  assert.equal(ends(c, from), 0, "欄から出る");

  // 送れなかった（ほかの会話へ移った後に返る）: 今 開いている会話の箱は、手順を開いて下端から離れている
  const w = talkWorld();
  const post = held();
  w.routes["/api/channels/7/messages"] = post.route;
  const d = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  d.last().on.input("7", "送る文");
  d.last().on.send("7");
  d.nav.type("#/ch/5");
  d.app.routeChanged();
  await flush();
  assert.deepEqual([d.last().talk.id, d.last().talk.state], ["5", "ready"]);
  d.page.box = FAR();
  from = d.log.length;
  await post.release(fail503);
  assert.deepEqual(savedDrafts(d), { "7": "送る文" });
  assert.equal(ends(d, from), 0, "送れなかった");
});

test("n-run: 上を読んでいる時は、タッチで欄に入って・出てタブが出入りしても下端へ飛ばない", async () => {
  const t = boot({ hash: "#/ch/7", touch: true }, talkWorld().routes);
  await flush();
  t.page.box = FAR();
  t.last().on.scroll(FAR());
  const from = t.log.length;
  t.last().on.focus();
  assert.equal(t.last().typing, true);
  t.last().on.blur();
  await t.clock.ring(t.clock.app.sets.at(-1)!.id);
  assert.equal(t.last().typing, false);
  assert.equal(ends(t, from), 0);
});

test("n-run: ［前の会話を読む］を押した後に設定・ほかのタブへ移ったら、題へ送らない", async () => {
  /** 5（60 行）を開き、5 の読み足しを検査が放すまで止める */
  async function pressed() {
    const t = boot({ hash: "#/ch/5" }, longWorld().routes);
    await flush();
    let release: () => void = () => undefined;
    const pending = new Promise<void>((done) => {
      release = done;
    });
    const store = t.env.store as Obj;
    const older = store.older as (id: string) => Promise<void>;
    store.older = (id: string) => (id === "5" ? pending.then(() => older(id)) : older(id));
    pressIn(t, "n-conv-btn");
    assert.equal(t.last().talk.older, "busy");
    return { t, release: () => release() };
  }
  // 設定が重なっている間に前が尽きる → 閉じて戻っても送らない
  const p = await pressed();
  const from = p.t.log.length;
  p.t.last().on.look();
  p.release();
  await flush();
  p.t.last().on.back();
  p.t.app.routeChanged();
  await p.t.clock.advance(PUSH_LEAVE_MS);
  assert.deepEqual([p.t.last().route, p.t.last().talk.older], [tab("talk", "5"), "none"]);
  assert.deepEqual(refocuses(p.t, from), []);
  // ほかのタブに居る間に前が尽きる → 帰っても送らない
  const q = await pressed();
  const from2 = q.t.log.length;
  q.t.last().on.tab("tasks");
  q.release();
  await flush();
  q.t.last().on.tab("talk");
  await flush();
  assert.equal(q.t.last().talk.older, "none");
  assert.deepEqual(refocuses(q.t, from2), []);
  // ほかのタブへ行き、読み足しの最中に帰ってから前が尽きる: 離れた時に覚えを消したので送らない
  const r = await pressed();
  const from3 = r.t.log.length;
  r.t.last().on.tab("tasks");
  assert.equal(r.t.last().talk, null);
  r.t.last().on.tab("talk");
  assert.deepEqual([r.t.last().talk.id, r.t.last().talk.older], ["5", "busy"]);
  r.release();
  await flush();
  assert.equal(r.t.last().talk.older, "none");
  assert.deepEqual(refocuses(r.t, from3), []);
});

test("n-run: scroll で始まった読み足しの最中に［前の会話を読む］を押しても、尽きたら題へ", async () => {
  const t = boot({ hash: "#/ch/5" }, longWorld().routes);
  await flush();
  let release: () => void = () => undefined;
  const pending = new Promise<void>((done) => {
    release = done;
  });
  const store = t.env.store as Obj;
  const older = store.older as (id: string) => Promise<void>;
  store.older = (id: string) => (id === "5" ? pending.then(() => older(id)) : older(id));
  t.page.box = TOP_BOX();
  t.last().on.scroll(TOP_BOX());
  assert.equal(t.last().talk.older, "busy");
  // 読み込み中のボタンを押した（読み足しは 1 つのまま）
  t.last().on.older();
  assert.equal(t.http.calls.filter((c) => c.path.includes("before=")).length, 0);
  const from = t.log.length;
  release();
  await flush();
  assert.equal(t.http.calls.filter((c) => c.path.includes("before=")).length, 1);
  assert.equal(t.last().talk.older, "none");
  assert.deepEqual(refocuses(t, from), ["refocus title"]);
});

// ===== ソフトキーボード（§4.6 の N1b-4。見えている所） =====

/** 見えている所（幅 390・上のずれ 0・拡大なし） */
const VV = (height: number, o: { width?: number; top?: number; scale?: number } = {}) => ({ height, width: o.width ?? 390, top: o.top ?? 0, scale: o.scale ?? 1 });
/** log の fit・pin の行 */
const fitsIn = (t: { log: string[] }, from: number): string[] => t.log.slice(from).filter((x) => x.startsWith("fit ") || x === "pin");
/** 配線がピンチの見直しに掛けた予約のうち、まだ生きている物 */
const pinchJobs = (t: { clock: ReturnType<typeof fakeEnv>["clock"] }) => t.clock.app.sets.filter((j) => j.ms === 250 && t.clock.pending(j.id));
/** タッチが主の端末で会話 7 を開き、下端に居て、キーボードの無い高さ 844 を 1 回 書いた所 */
async function touchTalk(box: () => Box = NEAR) {
  const t = boot({ hash: "#/ch/7", touch: true }, talkWorld().routes);
  await flush();
  t.page.box = box();
  t.last().on.scroll(box());
  t.page.vv = VV(844);
  t.app.viewport();
  return t;
}

test("n-run: タッチが主なら起動の 1 回目で見えている所を書き、同じ値の 2 回目は書かずにページだけ戻す・上のずれだけ替わっても書く", async () => {
  const t = boot({ hash: "#/ch/7", touch: true }, talkWorld().routes);
  await flush();
  t.page.box = NEAR();
  t.last().on.scroll(NEAR());
  t.page.vv = VV(844);
  let from = t.log.length;
  t.app.viewport();
  assert.deepEqual(t.log.slice(from), ["talkBox", "fit 844 0 false", "talkTo end", "pin"]);
  from = t.log.length;
  t.app.viewport();
  assert.deepEqual(t.log.slice(from), ["pin"]);
  t.page.vv = VV(844, { top: 30.4 });
  from = t.log.length;
  t.app.viewport();
  assert.deepEqual(fitsIn(t, from), ["fit 844 30 false", "pin"]);
  assert.deepEqual(t.page.fits, [{ h: 844, top: 0, kb: false }, { h: 844, top: 30, kb: false }]);
});

test("n-run: キーボードが出たら書き、近ければ下端へ付け直す（測るのは書く前）", async () => {
  const t = await touchTalk();
  const box = t.page.box as Box;
  // 根に書くと箱が縮む（scroll は来ない。縮んだ後に測ると下端から離れている）
  const fit = t.page.fit;
  t.page.fit = (f: Fit) => {
    fit(f);
    box.clientHeight = f !== null && f.kb ? 300 : 600;
  };
  t.page.vv = VV(500);
  let from = t.log.length;
  t.app.viewport();
  assert.deepEqual(t.log.slice(from), ["talkBox", "fit 500 0 true", "talkTo end", "pin"]);
  // 同じ値（iOS が焦点でページを上へ送った scroll）: 書かず、ページだけ戻す
  from = t.log.length;
  t.app.viewport();
  assert.deepEqual(t.log.slice(from), ["pin"]);
  // キーボードが動いて高さが替わった: 書き直す
  t.page.vv = VV(480.4);
  from = t.log.length;
  t.app.viewport();
  assert.deepEqual(fitsIn(t, from), ["fit 480 0 true", "pin"]);
});

test("n-run: 下端の近くとみていても箱が離れていたら（手順を開いた後）、キーボードが出ても下端へ飛ばない", async () => {
  const t = await touchTalk();
  // scroll が来ないまま箱が下端から離れた（近いとみたまま）
  t.page.box = FAR();
  t.page.vv = VV(500);
  const from = t.log.length;
  t.app.viewport();
  assert.deepEqual(fitsIn(t, from), ["fit 500 0 true", "pin"]);
  assert.equal(ends(t, from), 0);
});

test("n-run: 上を読んでいる時にキーボードが出ても、下端へ飛ばない", async () => {
  const t = await touchTalk(FAR);
  t.page.vv = VV(500);
  const from = t.log.length;
  t.app.viewport();
  assert.deepEqual(fitsIn(t, from), ["fit 500 0 true", "pin"]);
  assert.equal(ends(t, from), 0);
});

test("n-run: キーボードが引っ込んだらキーボードの印を外し、近ければ下端へ", async () => {
  const t = await touchTalk();
  t.page.vv = VV(500);
  t.app.viewport();
  t.page.vv = VV(844);
  let from = t.log.length;
  t.app.viewport();
  assert.deepEqual(fitsIn(t, from), ["fit 844 0 false", "pin"]);
  assert.equal(ends(t, from), 1);
  from = t.log.length;
  t.app.viewport();
  assert.deepEqual(t.log.slice(from), ["pin"]);
});

test("n-run: タッチが主でなくなった・visualViewport が無くなったら、書いた物を全部 外して近ければ下端へ（2 回目は何もしない）", async () => {
  for (const lose of ["touch", "view"] as const) {
    const t = await touchTalk();
    t.page.vv = VV(500);
    t.app.viewport();
    if (lose === "touch") t.page.touching = false;
    else t.page.vv = null;
    let from = t.log.length;
    t.app.viewport();
    assert.deepEqual(t.log.slice(from), ["talkBox", "fit null", "talkTo end"], lose);
    assert.equal(t.page.fits.at(-1), null, lose);
    from = t.log.length;
    t.app.viewport();
    assert.deepEqual(t.log.slice(from), [], lose);
  }
  // 初めから PC・初めから visualViewport が無い: 何も書かず、見直しも掛けない
  const pc = boot({ hash: "#/ch/7" }, talkWorld().routes);
  await flush();
  const from = pc.log.length;
  const sets = pc.clock.app.sets.length;
  for (const vv of [VV(844), VV(500), VV(500, { scale: 2 })]) {
    pc.page.vv = vv;
    pc.app.viewport();
  }
  assert.deepEqual(pc.log.slice(from), []);
  assert.equal(pc.clock.app.sets.length, sets, "ピンチの見直しを掛けた");
  const none = boot({ hash: "#/ch/7", touch: true }, talkWorld().routes);
  await flush();
  const from2 = none.log.length;
  none.app.viewport();
  none.app.viewport();
  assert.deepEqual(none.log.slice(from2), []);
});

test("n-run: ピンチで広げている最中は書かず、最大にも入れず、ページも戻さず、広げている間は 250ms ごとに見直す", async () => {
  const t = boot({ hash: "#/ch/7", touch: true }, talkWorld().routes);
  await flush();
  t.page.box = NEAR();
  t.last().on.scroll(NEAR());
  // 最初に来たのがピンチの最中の高い値（1000）: 書かず、最大にも入れず、ページも戻さない
  t.page.vv = VV(1000, { scale: 2 });
  let from = t.log.length;
  t.app.viewport();
  assert.deepEqual(t.log.slice(from), []);
  assert.equal(pinchJobs(t).length, 1);
  // 続けて来ても予約は 1 つ（前の予約は外す）
  const first = pinchJobs(t)[0]!;
  t.page.vv = VV(400, { scale: 1.5 });
  t.app.viewport();
  t.app.viewport();
  assert.equal(pinchJobs(t).length, 1);
  assert.equal(t.clock.pending(first.id), false);
  assert.ok(t.clock.app.clears.includes(first.id), "前の予約の札で clear していない");
  // 鳴った時もまだ広げていれば、また予約する（広げている間は続く）
  from = t.log.length;
  await t.clock.ring(pinchJobs(t)[0]!.id);
  assert.deepEqual(t.log.slice(from), []);
  assert.equal(pinchJobs(t).length, 1);
  assert.deepEqual(t.page.fits, []);
  // scale が 1 に戻って 844: 最大は 844（ピンチの 1000 を入れていれば、キーボードと見誤る）
  t.page.vv = VV(844);
  from = t.log.length;
  await t.clock.ring(pinchJobs(t)[0]!.id);
  assert.deepEqual(fitsIn(t, from), ["fit 844 0 false", "pin"]);
  assert.equal(pinchJobs(t).length, 0);
  // 縮めるピンチ（1 より小さい）も同じ
  for (const scale of [0.9, 0.98]) {
    t.page.vv = VV(844, { scale });
    from = t.log.length;
    t.app.viewport();
    assert.deepEqual(t.log.slice(from), [], String(scale));
    assert.equal(pinchJobs(t).length, 1, String(scale));
  }
  // ピンチでない呼び出しは、生きている予約を外す
  const live = pinchJobs(t)[0]!;
  t.page.vv = VV(844);
  t.app.viewport();
  assert.equal(t.clock.pending(live.id), false);
  assert.equal(pinchJobs(t).length, 0);
});

test("n-run: ピンチの間も書いた物は覚えたまま（戻った値が同じなら書かず、その間に引っ込んだら書き直す）", async () => {
  const t = await touchTalk();
  // キーボードが出た → ピンチ → 同じ値で戻った: 書き直さない
  t.page.vv = VV(500);
  t.app.viewport();
  t.page.vv = VV(500, { scale: 1.5 });
  t.app.viewport();
  t.page.vv = VV(500);
  let from = t.log.length;
  await t.clock.ring(pinchJobs(t)[0]!.id);
  assert.deepEqual(t.log.slice(from), ["pin"]);
  // キーボードが出た → ピンチ → その間に引っ込んだ: 見直しでキーボードの印を外す
  t.page.vv = VV(500, { scale: 1.5 });
  t.app.viewport();
  t.page.vv = VV(844);
  from = t.log.length;
  await t.clock.ring(pinchJobs(t)[0]!.id);
  assert.deepEqual(fitsIn(t, from), ["fit 844 0 false", "pin"]);
});

test("n-run: 見えている高さの最大は幅ごと（丸めた幅）で、後から伸びる", async () => {
  const t = boot({ hash: "#/ch/7", touch: true }, talkWorld().routes);
  await flush();
  // 低い値 → 高い値 → キーボード: 最大は 844 に伸びている
  t.page.vv = VV(600);
  t.app.viewport();
  t.page.vv = VV(844);
  t.app.viewport();
  t.page.vv = VV(700);
  let from = t.log.length;
  t.app.viewport();
  assert.deepEqual(fitsIn(t, from), ["fit 700 0 true", "pin"]);
  // 横向き（幅 844・高さ 390）: その幅の最大は 390 なので、キーボードではない
  t.page.vv = VV(390, { width: 844 });
  from = t.log.length;
  t.app.viewport();
  assert.deepEqual(fitsIn(t, from), ["fit 390 0 false", "pin"]);
  // 横向きでキーボード: 幅 844 の最大（390）と比べる
  t.page.vv = VV(200, { width: 844 });
  from = t.log.length;
  t.app.viewport();
  assert.deepEqual(fitsIn(t, from), ["fit 200 0 true", "pin"]);
  // 小数の幅は丸めて同じ幅とみる（390.4 で見た 844 と、390.2 の 500 を比べる）
  const u = boot({ hash: "#/ch/7", touch: true }, talkWorld().routes);
  await flush();
  u.page.vv = VV(844, { width: 390.4 });
  u.app.viewport();
  u.page.vv = VV(500, { width: 390.2 });
  from = u.log.length;
  u.app.viewport();
  assert.deepEqual(fitsIn(u, from), ["fit 500 0 true", "pin"]);
});

test("n-run: 会話が出ていない時（起動の直後・ほかのタブ・面が替わった後に鳴った見直し）も、投げずに書く", async () => {
  // 起動の直後（行が届く前）
  const slow = held();
  const t = boot({ hash: "#/ch/7", touch: true }, { ...talkWorld().routes, "/api/channels/7/turns": slow.route });
  assert.equal(t.last().talk.state, "wait");
  t.page.vv = VV(844);
  let from = t.log.length;
  t.app.viewport();
  assert.deepEqual(t.log.slice(from), ["fit 844 0 false", "pin"]);
  t.page.vv = VV(500);
  from = t.log.length;
  t.app.viewport();
  assert.deepEqual(t.log.slice(from), ["fit 500 0 true", "pin"]);
  await slow.release({ status: 503, body: { error: "x" } });
  // ほかのタブで鳴った見直し（予約を掛けたのは会話のタブ）
  const u = await touchTalk();
  u.page.vv = VV(500, { scale: 1.5 });
  u.app.viewport();
  u.last().on.tab("tasks");
  u.page.vv = VV(500);
  from = u.log.length;
  await u.clock.ring(pinchJobs(u)[0]!.id);
  assert.deepEqual(u.log.slice(from), ["fit 500 0 true", "pin"]);
  // start の前に呼ばれても投げない
  const f = fakeEnv({ touch: true });
  const app = createApp(f.env);
  f.page.vv = VV(844);
  app.viewport();
  f.page.vv = VV(500);
  app.viewport();
  f.page.touching = false;
  app.viewport();
  assert.deepEqual(f.log, ["fit 844 0 false", "pin", "fit 500 0 true", "pin", "fit null"]);
});

// ===== 動いている（§4.6 の N1c）: 実行中のターン・［止める］・順番待ち・［続ける］・頭の行と一覧（ID・本文は作り物） =====
const { LIVE_TICK_MS } = (await load("n-run.js")) as { LIVE_TICK_MS: number };
/** 実行中のターンの作り物（live.list を書き換えると次の読みに出る） */
function liveWorld() {
  const w = talkWorld();
  const live = { list: [] as Obj[] };
  w.routes["/api/running"] = () => ({ status: 200, body: { turns: live.list.map((r) => ({ ...r })) } });
  return { ...w, live };
}
const liveRun = (channelId: string, o: Obj = {}): Obj => ({ guildId: "1", channelId, turnSeq: 4, startedAt: "2026-11-29T00:00:00.000Z", toolCalls: 3, label: "Bash npm test", steps: ["Read a.ts", "Bash npm test"], source: "web", abortable: true, elapsedMs: 5000, ...o });
/** 最後に描いた面の木で、class が cls の要素 */
const liveEls = (t: { last(): Obj }, cls: string): El[] => find(shellOf(t.last()), cls);
/** 生きている経過の予約 */
const ticks = (t: { clock: { app: { sets: Array<{ id: number; ms: number }> }; pending(id: number): boolean } }) => t.clock.app.sets.filter((j) => j.ms === LIVE_TICK_MS && t.clock.pending(j.id));

test("n-run: 会話のタブで会話が決まっている間は running も読み、動いている間は 1 秒ごとに経過が進む（ほかのタブ・終わった後は進めない）", async () => {
  const w = liveWorld();
  w.live.list = [liveRun("5")];
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  assert.equal(t.http.gets("/api/running"), 1);
  assert.deepEqual(t.last().talk.tail, { run: { now: "Bash npm test", elapsed: "0:05", steps: 3, stop: { busy: false } }, wait: null, cont: null, limit: null });
  // 予約は 1 つだけ。鳴ると、読まなくても描き直して受け取った後の時間を足す
  assert.equal(ticks(t).length, 1);
  t.clock.late(2000);
  const draws = t.draws.length;
  await t.clock.ring(ticks(t)[0]?.id ?? -1);
  assert.ok(t.draws.length > draws);
  assert.equal(t.last().talk.tail.run.elapsed, "0:07");
  assert.equal(ticks(t).length, 1);
  // ほかのタブでは描き直さない（予約を消す）
  t.app.on.tab("tasks");
  assert.equal(ticks(t).length, 0);
  t.app.on.tab("talk");
  await flush();
  assert.equal(ticks(t).length, 1);
  // 終わった: 尾の行が消え、予約も消える
  w.live.list = [];
  await t.clock.advance(POLL.RUNNING_OPEN);
  assert.equal(t.last().talk.tail, null);
  assert.equal(ticks(t).length, 0);
});

test("n-run: ［止める］で abort の POST が出て、そのターンが消えるまで「止めています」で押せない（2 回目は送らない）", async () => {
  const w = liveWorld();
  w.live.list = [liveRun("5")];
  const h = held();
  w.routes["/api/channels/5/turns/4/abort"] = h.route;
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  const stop = liveEls(t, "n-live-stop")[0];
  assert.deepEqual([textOf(stop as El), stop?.props.disabled], ["止める", false]);
  (stop?.props.onClick as () => void)();
  t.app.on.stop("5");
  assert.equal(t.log.filter((x) => x === "POST /api/channels/5/turns/4/abort").length, 1);
  assert.deepEqual([textOf(liveEls(t, "n-live-stop")[0] as El), liveEls(t, "n-live-stop")[0]?.props.disabled], ["止めています", true]);
  // 通った後も、ターンが消えるまでは押せない
  await h.release({ status: 200, body: { aborted: true } });
  assert.equal(liveEls(t, "n-live-stop")[0]?.props.disabled, true);
  t.app.on.stop("5");
  assert.equal(h.waiting, 0);
  // ターンが消えた
  w.live.list = [];
  await t.clock.advance(POLL.RUNNING_OPEN);
  assert.equal(liveEls(t, "n-live-stop").length, 0);
  // 次のターンはまた止められる
  w.live.list = [liveRun("5", { turnSeq: 5 })];
  await t.clock.advance(POLL.RUNNING_IDLE);
  assert.equal(liveEls(t, "n-live-stop")[0]?.props.disabled, false);
});

test("n-run: ［止める］が通らなかったら押せる形に戻し、入力欄の上に理由を 1 行（打つと消える）", async () => {
  const w = liveWorld();
  w.live.list = [liveRun("5")];
  w.routes["/api/channels/5/turns/4/abort"] = { status: 409, body: { error: "stale" } };
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  t.app.on.stop("5");
  await flush();
  assert.equal(liveEls(t, "n-live-stop")[0]?.props.disabled, false);
  assert.equal(formOf(t).note, "この操作は古くなっています");
  t.app.on.input("5", "あ");
  assert.equal(formOf(t).note, null);
  // 止められないターン・動いていない会話では何もしない
  w.live.list = [liveRun("5", { abortable: false })];
  await t.clock.advance(POLL.RUNNING_OPEN);
  const posts = t.log.filter((x) => x.endsWith("/abort")).length;
  t.app.on.stop("5");
  t.app.on.stop("7");
  assert.equal(t.log.filter((x) => x.endsWith("/abort")).length, posts);
});

test("n-run: 順番待ちの会話に文が出る（一覧の queued。動き出したら動いている行に替わる）", async () => {
  const w = liveWorld();
  const body = topicsBody();
  body.topics[1].queued = true;
  w.routes["/api/topics"] = { status: 200, body };
  const t = boot({ hash: "#/ch/7" }, w.routes);
  await flush();
  assert.deepEqual(t.last().talk.tail, { run: null, wait: "順番待ち。前の話題が終わると始まります。", cont: null, limit: null });
  w.live.list = [liveRun("7")];
  await t.clock.advance(POLL.RUNNING_IDLE);
  assert.equal(t.last().talk.tail.wait, null);
  assert.equal(t.last().talk.tail.run.now, "Bash npm test");
});

test("n-run: ［続ける］は手順の上限で止まった最後の返事にだけ出て、押すと continue の POST。返るまで押せず、受け付けたら消える", async () => {
  const w = liveWorld();
  w.db["5"]?.push(row(22, "agent", "ここまで進めました。", { outcome: "max_turns", steps: ["Read a.ts"], toolCalls: 1, durationMs: 1000 }));
  const h = held();
  w.routes["/api/channels/5/continue"] = h.route;
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  assert.deepEqual(t.last().talk.tail.cont, { key: 22, busy: false, kind: "cont" });
  const btn = find(liveEls(t, "n-live-cont")[0] as El, "n-conv-btn")[0];
  (btn?.props.onClick as () => void)();
  t.app.on.cont("5");
  assert.equal(t.log.filter((x) => x === "POST /api/channels/5/continue").length, 1);
  assert.deepEqual(t.last().talk.tail.cont, { key: 22, busy: true, kind: "cont" });
  await h.release({ status: 202, body: { accepted: true } });
  assert.equal(t.last().talk.tail, null);
  // 通らなかった時は出したまま、理由を 1 行
  const u = liveWorld();
  u.db["5"]?.push(row(22, "agent", "ここまで進めました。", { outcome: "max_turns" }));
  u.routes["/api/channels/5/continue"] = { status: 409, body: { error: "running" } };
  const v = boot({ hash: "#/ch/5" }, u.routes);
  await flush();
  v.app.on.cont("5");
  await flush();
  assert.deepEqual(v.last().talk.tail.cont, { key: 22, busy: false, kind: "cont" });
  assert.equal(formOf(v).note, "実行中のターンがあります");
  // 開いていない会話には送らない
  v.app.on.cont("7");
  assert.equal(v.log.filter((x) => x.endsWith("/continue")).length, 1);
});

test("n-run: ［もう一度送る］は失敗で止まった最後の返事にだけ出て、押すと resend の POST。返るまで押せず、受け付けたら消える。口が無い（404）・最後が失敗でない（409）は理由を 1 行（#622）", async () => {
  const w = liveWorld();
  w.db["5"]?.push(row(22, "agent", "処理に失敗しました。時間をおいてもう一度送ってください。", { outcome: "failed" }));
  const h = held();
  w.routes["/api/channels/5/resend"] = h.route;
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  assert.deepEqual(t.last().talk.tail.cont, { key: 22, busy: false, kind: "resend" });
  const btn = find(liveEls(t, "n-live-cont")[0] as El, "n-conv-btn")[0];
  assert.equal(textOf(btn as El), "もう一度送る");
  (btn?.props.onClick as () => void)();
  t.app.on.cont("5");
  assert.equal(t.log.filter((x) => x === "POST /api/channels/5/resend").length, 1);
  assert.equal(t.log.filter((x) => x.endsWith("/continue")).length, 0);
  assert.deepEqual(t.last().talk.tail.cont, { key: 22, busy: true, kind: "resend" });
  await h.release({ status: 202, body: { accepted: true } });
  assert.equal(t.last().talk.tail, null);
  for (const [status, error, note] of [
    [404, "not_found", "この操作は古くなっています"],
    [409, "not_failed", "この返事は送り直せません"],
    [409, "running", "実行中のターンがあります"],
  ] as const) {
    const u = liveWorld();
    u.db["5"]?.push(row(22, "agent", "処理に失敗しました。時間をおいてもう一度送ってください。", { outcome: "failed" }));
    u.routes["/api/channels/5/resend"] = { status, body: { error } };
    const v = boot({ hash: "#/ch/5" }, u.routes);
    await flush();
    v.app.on.cont("5");
    await flush();
    assert.deepEqual(v.last().talk.tail.cont, { key: 22, busy: false, kind: "resend" }, error);
    assert.equal(formOf(v).note, note, error);
  }
});

test("n-run: 利用枠待ちの会話の尾に［やり直さない］。押すと noretry の POST。返るまで押せず、受け付けたら消える。409 stale は理由を 1 行（#483）", async () => {
  const UNTIL = "2026-11-29T06:00:00.000Z";
  const limitedBody = (): Obj => {
    const body = topicsBody();
    body.topics[0].limited = { until: UNTIL };
    return body;
  };
  const w = liveWorld();
  w.db["5"]?.push(row(22, "agent", "利用枠の上限で止まりました。15:00 ごろ自動でやり直します。", { outcome: "failed" }));
  w.routes["/api/topics"] = { status: 200, body: limitedBody() };
  const h = held();
  w.routes["/api/channels/5/noretry"] = h.route;
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  const tail = t.last().talk.tail;
  assert.deepEqual([tail.cont, tail.limit.key, tail.limit.busy], [null, "5|" + UNTIL, false]);
  // 最後の返事が待つ文なので、尾は文を出さず［やり直さない］だけ
  assert.equal(tail.limit.text, null);
  assert.equal(liveEls(t, "n-live-limit").length, 0);
  const btn = find(liveEls(t, "n-live-nr")[0] as El, "n-live-stop")[0];
  assert.equal(textOf(btn as El), "やり直さない");
  (btn?.props.onClick as () => void)();
  t.app.on.noretry("5");
  assert.equal(t.log.filter((x) => x === "POST /api/channels/5/noretry").length, 1);
  assert.equal(t.last().talk.tail.limit.busy, true);
  // 受け付けたら（一覧がまだ limited を返していても）消える
  await h.release({ status: 200, body: { dropped: true } });
  assert.equal(t.last().talk.tail, null);
  // 409 stale は出したまま、理由を 1 行
  const u = liveWorld();
  u.routes["/api/topics"] = { status: 200, body: limitedBody() };
  u.routes["/api/channels/5/noretry"] = { status: 409, body: { error: "stale" } };
  const v = boot({ hash: "#/ch/5" }, u.routes);
  await flush();
  v.app.on.noretry("5");
  await flush();
  assert.equal(v.last().talk.tail.limit.busy, false);
  assert.equal(formOf(v).note, "この操作は古くなっています");
  // 開いていない会話には送らない
  v.app.on.noretry("7");
  assert.equal(v.log.filter((x) => x.endsWith("/noretry")).length, 1);
});

test("n-run: 頭の「動いている N · 待ち N」を押すと一覧が開き、行を押すと閉じてその会話へ（履歴に積む）。無くなったら閉じる", async () => {
  const w = liveWorld();
  const body = topicsBody();
  body.topics[1].queued = true;
  w.routes["/api/topics"] = { status: 200, body };
  w.live.list = [liveRun("5")];
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  assert.deepEqual([t.last().talk.live.run, t.last().talk.live.wait, t.last().talk.live.open], [1, 1, false]);
  t.app.on.live();
  assert.equal(t.last().talk.live.open, true);
  assert.deepEqual(t.last().talk.live.rows.map((r: Obj) => `${r.kind} ${r.id} ${r.title}`), ["run 5 月ごとの集計", "wait 7 庭の水やり"]);
  t.app.on.goLive("7");
  await flush();
  assert.equal(t.last().talk.live.open, false);
  assert.deepEqual(t.last().route, tab("talk", "7"));
  assert.equal(t.nav.pushes.at(-1)?.hash, "#/ch/7");
  // 今の会話の行を押した時は閉じるだけ
  t.app.on.live();
  const pushes = t.nav.pushes.length;
  t.app.on.goLive("7");
  assert.equal(t.last().talk.live.open, false);
  assert.equal(t.nav.pushes.length, pushes);
  // 動いている・待ちが無くなると頭の行ごと消え、開いていた一覧も閉じる（また出ても閉じたまま）
  t.app.on.live();
  w.live.list = [];
  body.topics[1].queued = false;
  t.store.refresh("topics");
  await t.clock.advance(POLL.RUNNING_IDLE);
  assert.equal(t.last().talk.live, null);
  w.live.list = [liveRun("5")];
  await t.clock.advance(POLL.RUNNING_IDLE);
  assert.equal(t.last().talk.live.open, false);
});

test("n-run: 裏に回った後は、経過の予約が 1 回鳴ったら次を掛けない（表に戻ると、また掛ける）", async () => {
  const w = liveWorld();
  w.live.list = [liveRun("5")];
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  assert.equal(ticks(t).length, 1);
  t.page.shown = false;
  await t.clock.ring(ticks(t)[0]?.id ?? -1);
  assert.equal(ticks(t).length, 0);
  t.page.shown = true;
  t.app.shown();
  await flush();
  assert.equal(ticks(t).length, 1);
});

test("n-run: 経過の予約は 今の会話が動いている か 一覧を開いている 間だけ（ほかの会話だけが動いている時は掛けない）", async () => {
  const w = liveWorld();
  w.live.list = [liveRun("7")];
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  assert.equal(t.last().talk.live.run, 1);
  assert.equal(ticks(t).length, 0);
  t.app.on.live();
  assert.equal(ticks(t).length, 1);
  t.app.on.live();
  await t.clock.ring(ticks(t)[0]?.id ?? -1);
  assert.equal(ticks(t).length, 0);
});

test("n-run: 一覧からほかの会話を止めて通らなかった時は、今見ている会話の入力欄の上に、その会話の題を付けて理由を出す", async () => {
  const w = liveWorld();
  w.live.list = [liveRun("7")];
  w.routes["/api/channels/7/turns/4/abort"] = { status: 500, body: { error: "internal" } };
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  t.app.on.live();
  t.app.on.stop("7");
  await flush();
  assert.equal(formOf(t).note, "「庭の水やり」: 止められませんでした。もう一度試してください");
  assert.equal(t.last().talk.live.rows[0].stop.busy, false);
});

// ===== カード（§4.6 の N1d）: 許可・質問・締めの確認・付け替えの提案・止まった（ID・本文は作り物） =====
/** 会話 5 の channel に足す欄を書き換えられる作り物（extra を書き換えると次の読みに出る） */
function cardWorld() {
  const w = liveWorld();
  const extra: Obj = {};
  const base = w.routes["/api/channels/5/turns"] as (path: string) => { status: number; body: Obj };
  w.routes["/api/channels/5/turns"] = (path: string) => {
    const r = base(path);
    return { ...r, body: { ...r.body, channel: { ...r.body.channel, state: "active", permission: null, closeDraft: null, moveProposal: null, ...extra } } };
  };
  return { ...w, extra };
}
const askPerm = (o: Obj = {}): Obj => ({ id: 41, sessionId: "s1", state: "pending", toolName: "Bash", summary: "npm test", alwaysRule: "Bash(npm test *)", alwaysNote: null, requestHash: "h41", permissionMode: "default", expiresAt: "2026-11-29T00:05:00.000Z", question: null, ...o });
const cardsOfT = (t: { last(): Obj }): Obj[] => t.last().talk.cards;
/** 最後に描いた面のカードのボタン（字で引く） */
const cardBtn = (t: { last(): Obj }, label: string): El | undefined => find(shellOf(t.last()), "n-card-btn").find((b) => textOf(b) === label);

test("n-run: 許可のカードは押すと requestHash 付きの POST。返るまで押せず（2 回目は送らない）、受け付けたら消える。読みから消えたら印も外す", async () => {
  const w = cardWorld();
  w.extra.permission = askPerm();
  const h = held();
  w.routes["/api/cc/permissions/41/always"] = h.route;
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  assert.deepEqual(cardsOfT(t).map((c) => `${c.kind} ${c.left}`), ["permission 残り 5 分 0 秒"]);
  (cardBtn(t, "いつも許可")?.props.onClick as () => void)();
  t.app.on.card("permit", 41, "always");
  t.app.on.card("permit", 41, "allow");
  const posts = t.http.calls.filter((c) => c.method === "POST" && c.path.startsWith("/api/cc/permissions/"));
  assert.deepEqual(posts.map((c) => [c.path, c.body]), [["/api/cc/permissions/41/always", { requestHash: "h41" }]]);
  assert.equal(cardsOfT(t)[0]?.busy, true);
  assert.deepEqual(["許可", "いつも許可", "断る"].map((l) => cardBtn(t, l)?.props.disabled), [true, true, true]);
  await h.release({ status: 200, body: { ok: true } });
  assert.deepEqual(cardsOfT(t), []);
  // 読み直しでもまだ保留中なら出さない。サーバーから消えたら印を外す（次の要求は出る）
  w.extra.permission = null;
  await t.clock.advance(POLL.TURNS_IDLE);
  w.extra.permission = askPerm({ id: 43, requestHash: "h43" });
  await t.clock.advance(POLL.TURNS_IDLE);
  assert.deepEqual(cardsOfT(t).map((c) => c.key), ["permit:43"]);
});

test("n-run: 許可が通らなかったら押せる形のまま理由を 1 行。ルールの無い要求に［いつも許可］は送らない", async () => {
  const w = cardWorld();
  w.extra.permission = askPerm({ alwaysRule: null });
  w.routes["/api/cc/permissions/41/deny"] = { status: 409, body: { error: "stale" } };
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  t.app.on.card("permit", 41, "always");
  t.app.on.card("permit", 99, "allow");
  t.app.on.card("permit", 41, "maybe");
  assert.equal(t.log.filter((x) => x.startsWith("POST /api/cc/")).length, 0);
  t.app.on.card("permit", 41, "deny");
  await flush();
  assert.deepEqual(t.log.filter((x) => x.startsWith("POST /api/cc/")), ["POST /api/cc/permissions/41/deny"]);
  assert.equal(cardsOfT(t)[0]?.busy, false);
  assert.equal(formOf(t).note, "この操作は古くなっています（もう答えられたか、時間切れです）");
});

test("n-run: 質問は選んで［答える］で answers 付きの POST（選びはこの画面の間だけ）。［やめる］は deny", async () => {
  const w = cardWorld();
  w.extra.permission = askPerm({
    id: 42,
    toolName: "AskUserQuestion",
    requestHash: "h42",
    question: { questions: [{ question: "いくつ？", header: "数", options: [{ label: "3" }, { label: "5" }], multiSelect: false }], answers: null },
  });
  const sink: Obj[] = [];
  w.routes["/api/cc/permissions/42/answer"] = (_p: string, body: Obj) => (sink.push(body), { status: 200, body: { ok: true } });
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  t.app.on.card("answer", 42);
  assert.equal(sink.length, 0);
  t.app.on.card("pick", 42, 0, "5", true);
  assert.deepEqual([cardsOfT(t)[0]?.ready, cardsOfT(t)[0]?.questions[0].picked], [true, ["5"]]);
  t.app.on.card("pickOther", 42, 0, true);
  assert.equal(cardsOfT(t)[0]?.ready, false);
  const draws = t.draws.length;
  t.app.on.card("other", 42, 0, "4");
  assert.equal(t.draws.length, draws + 1);
  t.app.on.card("other", 42, 0, "4 つ");
  assert.equal(t.draws.length, draws + 1);
  t.app.on.card("answer", 42);
  await flush();
  assert.deepEqual(sink, [{ requestHash: "h42", answers: [{ other: "4 つ" }] }]);
  assert.deepEqual(cardsOfT(t), []);
  // ［やめる］
  const u = cardWorld();
  u.extra.permission = w.extra.permission;
  u.routes["/api/cc/permissions/42/deny"] = { status: 200, body: { ok: true } };
  const v = boot({ hash: "#/ch/5" }, u.routes);
  await flush();
  v.app.on.card("dismiss", 42);
  await flush();
  assert.deepEqual(v.http.calls.filter((c) => c.method === "POST" && c.path.startsWith("/api/cc/")).map((c) => [c.path, c.body]), [["/api/cc/permissions/42/deny", { requestHash: "h42" }]]);
});

test("n-run: 締めの確認は候補を選んで close/confirm（selected）。付け替えの提案は moves/<id>/<accept|keep>。止まったターンはカードにしない", async () => {
  const w = cardWorld();
  w.extra.closeDraft = { summary: "直しました", tasks: [{ title: "a" }, { title: "b" }] };
  w.extra.moveProposal = { id: 12, from: "General", to: "kakeibo", expiresAt: "2026-11-29T00:05:00.000Z" };
  const sink: Obj[] = [];
  w.routes["/api/sessions/5/close/confirm"] = (_p: string, body: Obj) => (sink.push(body), { status: 200, body: { registered: 1 } });
  w.routes["/api/topics/moves/12/keep"] = { status: 409, body: { error: "stale" } };
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  assert.deepEqual(cardsOfT(t).map((c) => c.key), ["close:5", "move:12"]);
  t.app.on.card("close", "picked");
  assert.equal(sink.length, 0);
  t.app.on.card("task", 1, true);
  t.app.on.card("task", 7, true);
  assert.deepEqual(cardsOfT(t)[0]?.picked, [1]);
  t.app.on.card("close", "picked");
  await flush();
  assert.deepEqual(sink, [{ selected: [1] }]);
  assert.deepEqual(cardsOfT(t).map((c) => c.key), ["move:12"]);
  t.app.on.card("move", "12", "keep");
  await flush();
  assert.deepEqual(t.log.filter((x) => x.includes("/moves/")), ["POST /api/topics/moves/12/keep"]);
  assert.equal(formOf(t).note, "この確認はもう使えません");
  assert.deepEqual(cardsOfT(t).map((c) => [c.key, c.busy]), [["move:12", false]]);
  // 止まった: 失敗した返事が最後でもカードは無い（終わり方の行だけ。今の画面と同じ）
  const u = cardWorld();
  u.db["5"]?.push(row(22, "agent", "処理に失敗しました。時間をおいてもう一度送ってください。", { outcome: "failed" }));
  const v = boot({ hash: "#/ch/5" }, u.routes);
  await flush();
  assert.deepEqual(cardsOfT(v), []);
});

test("n-run: 保留の残りが出ている間は 1 秒ごとに描き直す（ほかのタブでは描かない）", async () => {
  const w = cardWorld();
  w.extra.permission = askPerm();
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  assert.equal(ticks(t).length, 1);
  t.clock.late(2000);
  await t.clock.ring(ticks(t)[0]?.id ?? -1);
  assert.equal(cardsOfT(t)[0]?.left, "残り 4 分 58 秒");
  t.app.on.tab("tasks");
  assert.equal(ticks(t).length, 0);
});

test("n-run: 締めを頼んで待っている間（close の POST が返るまで）は締めの確認のカードを出さない", async () => {
  const w = cardWorld();
  w.extra.closeDraft = { summary: "直しました", tasks: [] };
  const h = held();
  w.routes["/api/sessions/5/close"] = h.route;
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  assert.deepEqual(cardsOfT(t).map((c) => c.key), ["close:5"]);
  void (t.env as Obj).store.close("5").catch(() => undefined);
  t.app.on.live();
  assert.deepEqual(cardsOfT(t), []);
  await h.release({ status: 202, body: { accepted: true } });
  t.app.on.live();
  assert.deepEqual(cardsOfT(t).map((c) => c.key), ["close:5"]);
});

test("n-run: 表に戻った時、保留の残りのカードが出ていれば 1 秒の描き直しを掛け直す（動いているターンが無くても）", async () => {
  const w = cardWorld();
  w.extra.permission = askPerm();
  const t = boot({ hash: "#/ch/5" }, w.routes);
  await flush();
  assert.equal(ticks(t).length, 1);
  // 裏に回った: 鳴っても掛け直さない
  t.page.shown = false;
  await t.clock.ring(ticks(t)[0]?.id ?? -1);
  assert.equal(ticks(t).length, 0);
  t.page.shown = true;
  t.app.shown();
  assert.equal(ticks(t).length, 1);
});

test("n-run: 1024px 以上（§4.6 の N6a）は 話題・あなたの番をいつも渡し、真ん中は会話・タスク・通知。Esc と「‹ 会話」で会話へ、Ctrl+K は探す欄へ、幅を跨いでも同じ会話", async () => {
  const w = talkWorld();
  // #/topics で開いた PC: 真ん中は右腕の会話、左右の面も渡る。話題の印のために running も読む
  const t = boot({ hash: "#/topics", wide: true }, w.routes);
  await flush();
  let p = t.last();
  assert.equal(p.wide, true);
  assert.deepEqual(p.route, tab("topics"));
  assert.deepEqual(p.base, tab("talk"));
  assert.equal(p.talk.id, HAND);
  assert.equal(p.topics.state, "ready");
  assert.ok(p.turn !== null);
  assert.ok(t.http.gets("/api/running") >= 1);
  // 左の行で会話を開く: 履歴に積み、真ん中がその会話
  p.on.open("5");
  assert.deepEqual(t.nav.pushes.at(-1), { mark: null, hash: "#/ch/5" });
  await flush();
  p = t.last();
  assert.equal(p.talk.id, "5");
  assert.ok(p.topics !== null && p.turn !== null);
  // 足元のタスク: 真ん中がタスク（会話は描かない）、左右は残る
  p.on.tab("tasks");
  p = t.last();
  assert.deepEqual(p.base, tab("tasks"));
  assert.equal(p.talk, null);
  assert.ok(p.tasks !== null && p.topics !== null && p.turn !== null);
  // Esc で会話へ（タブと同じく置き換える）。焦点が失われていれば入力欄へ
  t.page.lost = true;
  let from = t.log.length;
  assert.equal(t.app.keyDown("Escape", false, false), true);
  assert.deepEqual(t.nav.replaces.at(-1), { mark: null, hash: "#/ch/5" });
  assert.equal(t.last().talk.id, "5");
  assert.ok(t.log.slice(from).includes("refocus input"));
  // 会話の真ん中では Esc を聞かない
  assert.equal(t.app.keyDown("Escape", false, false), false);
  // 通知から「‹ 会話」
  t.last().on.tab("notices");
  assert.deepEqual(t.last().base, tab("notices"));
  t.last().on.talkBack();
  assert.deepEqual(t.last().base, tab("talk", "5"));
  // 会話の真ん中の talkBack は何もしない
  const drawn = t.draws.length;
  t.last().on.talkBack();
  assert.equal(t.draws.length, drawn);
  // Ctrl+K は左の探す欄へ。変換中・修飾なし・押して入る画面の間は聞かない
  const CTRL = { ctrl: true, meta: false, shift: false, alt: false };
  from = t.log.length;
  assert.equal(t.app.keyDown("k", false, CTRL), true);
  assert.equal(t.app.keyDown("K", false, CTRL), true);
  assert.equal(t.app.keyDown("k", true, CTRL), false);
  assert.equal(t.app.keyDown("k", false, {}), false);
  // Mac でない時の ⌘K・Shift か Alt の付いた Ctrl+K は渡す（false）
  assert.equal(t.app.keyDown("k", false, { meta: true }), false);
  assert.equal(t.app.keyDown("k", false, { ctrl: true, shift: true }), false);
  assert.equal(t.app.keyDown("k", false, { ctrl: true, alt: true }), false);
  assert.deepEqual(t.log.slice(from).filter((l) => l === "focusFind"), ["focusFind", "focusFind"]);
  t.last().on.look();
  assert.equal(t.app.keyDown("k", false, CTRL), false);
  assert.equal(t.app.keyDown("Escape", false, false), true);
  t.app.routeChanged();
  t.last().on.gone();
  // 幅を跨ぐ: 経路は替えず、同じ会話のまま。スマホの形では話題・あなたの番を渡さず、Ctrl+K も聞かない
  t.page.widening = false;
  const moves = [t.nav.replaces.length, t.nav.pushes.length].join();
  t.app.widened();
  p = t.last();
  assert.equal(p.wide, false);
  assert.deepEqual(p.base, tab("talk", "5"));
  assert.equal(p.talk.id, "5");
  assert.equal(p.topics, null);
  assert.equal(p.turn, null);
  assert.equal(t.app.keyDown("k", false, CTRL), false);
  assert.equal([t.nav.replaces.length, t.nav.pushes.length].join(), moves);
  // スマホで話題のタブ → PC へ: 真ん中は最後に開いていた会話
  p.on.tab("topics");
  assert.deepEqual(t.last().base, tab("topics"));
  assert.equal(t.last().talk, null);
  t.page.widening = true;
  t.app.widened();
  p = t.last();
  assert.deepEqual(p.route, tab("topics"));
  assert.deepEqual(p.base, tab("talk", "5"));
  assert.equal(p.talk.id, "5");
  // 同じ幅の知らせは何もしない
  const drawn2 = t.draws.length;
  t.app.widened();
  assert.equal(t.draws.length, drawn2);
});

test("n-run: Mac（page.mac）の探す欄は ⌘K だけ。Ctrl+K と Shift・Alt の付いた ⌘K は渡す（§4.6 の N6a）", async () => {
  const t = boot({ wide: true, mac: true });
  await flush();
  const from = t.log.length;
  assert.equal(t.app.keyDown("k", false, { ctrl: true }), false);
  assert.equal(t.app.keyDown("k", false, { meta: true, shift: true }), false);
  assert.equal(t.app.keyDown("k", false, { meta: true, alt: true }), false);
  assert.equal(t.app.keyDown("k", false, { meta: true, ctrl: true }), false);
  assert.equal(t.app.keyDown("k", false, { meta: true }), true);
  assert.deepEqual(t.log.slice(from).filter((l) => l === "focusFind"), ["focusFind"]);
});

// ===== 右の柱の札（§4.6 の N6b）: 1024px 以上で動いている会話ごとの札（直近 3 行・いま · 経過・［止める］・小さい入力欄）。ID・本文は作り物 =====
/** 動いている会話と送る口の在る作り物（"5" と "7" が動いている） */
function cardWorldN6() {
  const w = sendWorld();
  const live = { list: [liveRun("5"), liveRun("7", { turnSeq: 9, label: "Read b.ts" })] as Obj[] };
  w.routes["/api/running"] = () => ({ status: 200, body: { turns: live.list.map((r) => ({ ...r })) } });
  return { ...w, live };
}
/** 最後に描いた札（id → 札） */
const livesOf = (t: { last(): Obj }): Map<string, Obj> => new Map((t.last().lives?.cards ?? []).map((c: Obj) => [c.id, c]));

test("n-run: 1024px 以上は右の柱に動いている会話の札（直近 3 行・いま · 経過）を渡し、札の会話の行も読む。頭の「動いている N」は出さず、スマホの形では札を渡さない（§4.6 の N6b）", async () => {
  const w = cardWorldN6();
  w.db["5"]?.push(row(22, "owner", "グラフも"), row(23, "agent", "```\nnpm run chart\n```\n描きます"));
  const t = boot({ hash: "#/topics", wide: true }, w.routes);
  await flush();
  const p = t.last();
  assert.equal(p.talk.id, HAND);
  assert.equal(p.talk.live, null);
  assert.ok(turnGets(t, "5") >= 1 && turnGets(t, "7") >= 1);
  const cards = livesOf(t);
  assert.deepEqual([...cards.keys()], ["5", "7"]);
  assert.deepEqual(cards.get("5")?.lines.map((l: Obj) => [l.me, l.text]), [[false, "調べます。"], [true, "グラフも"], [false, "（コード） 描きます"]]);
  assert.deepEqual([cards.get("5")?.now, cards.get("5")?.elapsed, cards.get("5")?.stop], ["Bash npm test", "0:05", { busy: false }]);
  assert.equal(cards.get("7")?.form.id, "7");
  assert.equal(cards.get("7")?.form.placeholder, "この話題に送る");
  // 経過は 1 秒ごとに進む（真ん中の会話は動いていない）
  assert.equal(ticks(t).length, 1);
  t.clock.late(2000);
  await t.clock.ring(ticks(t)[0]?.id ?? -1);
  assert.equal(livesOf(t).get("5")?.elapsed, "0:07");
  // 札の会話の行が届いても既読は送らない（真ん中の右腕だけ）
  w.db["7"]?.push(row(12, "agent", "水やりは 3 回"));
  await t.clock.advance(POLL.TURNS_BUSY);
  assert.equal(livesOf(t).get("7")?.lines.at(-1)?.text, "水やりは 3 回");
  assert.equal(readPosts(t, "7"), 0);
  assert.equal(readPosts(t, "5"), 0);
  // 終わった会話の札は消え、その会話の行は読まなくなる
  w.live.list = [liveRun("5")];
  await t.clock.advance(POLL.RUNNING_BUSY);
  assert.deepEqual([...livesOf(t).keys()], ["5"]);
  const gets7 = turnGets(t, "7");
  await t.clock.advance(POLL.TURNS_IDLE * 2);
  assert.equal(turnGets(t, "7"), gets7);
  // スマホの形: 札を渡さず、頭の「動いている 1」に戻る
  t.page.widening = false;
  t.app.widened();
  t.last().on.tab("talk");
  t.last().on.open("7");
  await flush();
  assert.equal(t.last().lives, null);
  assert.equal(t.last().talk.live.run, 1);
});

test("n-run: 札から送ると、その会話へ POST が出る（二重に送らない・送っている間は押せない・真ん中の会話は替わらない）。真ん中に出ている会話の札には入力欄を出さない（§4.6 の N6b）", async () => {
  const w = cardWorldN6();
  const h = held();
  w.routes["/api/channels/7/messages"] = h.route;
  const t = boot({ hash: "#/ch/5", wide: true }, w.routes);
  await flush();
  // 真ん中が 5: 5 の札は入力欄なし、7 の札は欄（出た時に下書きを書く）
  assert.equal(livesOf(t).get("5")?.form, null);
  assert.ok(t.log.includes("liveDraft 7 0"));
  assert.ok(!t.log.some((l) => l.startsWith("liveDraft 5 ")));
  // 欄の出ていない会話・空の欄は聞かない
  t.app.on.liveInput("5", "だめ");
  t.app.on.liveSend("5");
  t.app.on.liveSend("7");
  assert.equal(sent(t, "5").length + sent(t, "7").length, 0);
  // 打つ: 下書きは会話の入力欄と同じ鍵
  t.app.on.liveInput("7", "水やりを止めて");
  assert.deepEqual(savedDrafts(t), { "7": "水やりを止めて" });
  assert.equal(livesOf(t).get("7")?.form.gate, "ok");
  // Enter で送る（PC）。欄は空になり、送っている間は押せない。2 回目は送らない
  assert.equal(t.app.on.liveKey("7", ENTER), true);
  t.app.on.liveSend("7");
  assert.equal(sent(t, "7").length, 1);
  assert.deepEqual(sent(t, "7")[0]?.body, { text: "水やりを止めて" });
  assert.equal(t.page.lives.get("7"), "");
  assert.equal(livesOf(t).get("7")?.form.gate, "sending");
  assert.equal(livesOf(t).get("7")?.lines.at(-1)?.text, "水やりを止めて");
  assert.deepEqual(savedDrafts(t), {});
  assert.equal(t.last().talk.id, "5");
  await h.release({ status: 202, body: { turnId: 601, link: null } });
  assert.equal(livesOf(t).get("7")?.form.gate, "empty");
  // 札の会話の既読は送らない
  assert.equal(readPosts(t, "7"), 0);
});

test("n-run: 札から送れなかったら文を札の欄に戻し、その札の欄の上に理由を 1 行（打つと消える）。［止める］が通らなかった時もその札に 1 行（§4.6 の N6b）", async () => {
  const w = cardWorldN6();
  w.routes["/api/channels/7/messages"] = fail503;
  w.routes["/api/channels/7/turns/9/abort"] = { status: 409, body: { error: "stale" } };
  const h = held();
  w.routes["/api/channels/5/turns/4/abort"] = h.route;
  const t = boot({ hash: "#/topics", wide: true }, w.routes);
  await flush();
  t.app.on.liveInput("7", "あと 1 回");
  t.app.on.liveSend("7");
  await flush();
  assert.equal(t.page.lives.get("7"), "あと 1 回");
  assert.deepEqual(savedDrafts(t), { "7": "あと 1 回" });
  assert.equal(livesOf(t).get("7")?.form.note, "送れませんでした。Bot が Discord につながっていません");
  t.app.on.liveInput("7", "あと 1 回だけ");
  assert.equal(livesOf(t).get("7")?.form.note, null);
  // ［止める］: 押している間は「止めています」で、2 回目は送らない
  t.app.on.liveStop("5");
  t.app.on.liveStop("5");
  assert.equal(t.log.filter((x) => x === "POST /api/channels/5/turns/4/abort").length, 1);
  assert.deepEqual(livesOf(t).get("5")?.stop, { busy: true });
  await h.release({ status: 200, body: { aborted: true } });
  // 通らなかった: その札の欄の上に、題を付けずに 1 行（真ん中の右腕の欄には出さない）
  t.app.on.liveStop("7");
  await flush();
  assert.equal(livesOf(t).get("7")?.form.note, "この操作は古くなっています");
  assert.equal(livesOf(t).get("7")?.stop.busy, false);
  assert.equal(t.last().talk.compose.note, null);
});

test("n-run: ほかの窓が下書きを替えても、札に出ている欄の字は替えない（§4.6 の N6b）", async () => {
  const w = cardWorldN6();
  const t = boot({ hash: "#/topics", wide: true }, w.routes);
  await flush();
  t.app.on.liveInput("7", "ここで打っている");
  t.keep.map.set(DRAFTS_KEY, JSON.stringify({ "7": "ほかの窓", "5": "ほかの窓の 5" }));
  t.app.kept(DRAFTS_KEY);
  t.app.on.liveSend("7");
  assert.deepEqual(sent(t, "7")[0]?.body, { text: "ここで打っている" });
});
