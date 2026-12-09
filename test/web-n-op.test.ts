import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeEnv, flush, shellOf } from "./helpers/n-env.ts";
import { expand, find, textOf, type El } from "./helpers/vnode.ts";

// 新しい入口の `⋯` と「この話題」（docs/plan/web-ui-home.md §2.4 の 5〜7・§4.6 の N2c）: 形（src/web/static/n-op.js）・小さい一覧（n-more.js）・中身（n-ops.js）・
// 配線（n-run.js）。配線は本物のデータ層と偽の通信の上で動かし、出た要求と描いた props を見る。ID・題は作り物
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const O = await load("n-op.js");
const { More } = (await load("n-more.js")) as { More(props: Obj): unknown };
const { Ops } = (await load("n-ops.js")) as { Ops(props: Obj): unknown };
const { createApp } = (await load("n-run.js")) as { createApp(env: Obj): Obj };

/** 木の中の class が cls の最初の要素 */
const one = (tree: unknown, cls: string): El => find(tree as never, cls)[0] as El;
const T0 = Date.parse("2026-12-02T00:00:00.000Z");
const session = (o: Obj = {}): Obj => ({
  id: "5", guildId: "1", kind: "session", name: null, title: "月ごとの集計", persona: "default", state: "active",
  project: { slug: "kakeibo", url: "https://example.test/kakeibo" }, last: null, link: "https://discord.com/channels/1/5",
  projectDir: { dir: "kakeibo", permissionMode: "default" }, permission: null, closeDraft: null, moveProposal: null, ...o,
});
const turnsOf = (channel: Obj | null, rows: Obj[] = [{ id: 10, kind: "owner", text: "a" }]): Obj => ({ turns: rows, hasMore: false, loaded: true, missing: false, channel });
const topic = (o: Obj = {}): Obj => ({ id: "ch:5", title: "月ごとの集計", group: "p:kakeibo", place: { dir: "kakeibo" }, persona: null, mark: null, turn: null, state: "active", ...o });
const view = (o: Obj = {}): Obj => O.opsView({ id: "5", turns: turnsOf(session()), topics: { topics: [topic()] }, title: "月ごとの集計", pending: {}, summing: null, ask: null, msg: null, now: T0, ...o });
const actsOf = (v: Obj): string[] => v.acts.map((a: Obj) => `${a.key} ${a.off ? "off" : "on"}${a.why ? " " + a.why : ""}`);

// ===== 形（n-op.js） =====

test("n-op: セッションは 待ちにする・閉じる・会話を新しくする、入口は 会話を新しくする だけ、Claude Code のチャンネルは無し（押せない理由は今の画面と同じ字）", () => {
  assert.deepEqual(actsOf(view()), ["wait on", "close on", "renew on"]);
  assert.deepEqual(actsOf(view({ turns: turnsOf(session({ state: "waiting" })) })), ["wait off 進行中のときだけ", "close on", "renew on"]);
  assert.deepEqual(actsOf(view({ turns: turnsOf(session({ state: "done" })) })), ["wait off 進行中のときだけ", "close off 閉じています", "renew on"]);
  for (const kind of ["inbox", "tasks"]) assert.deepEqual(actsOf(view({ turns: turnsOf({ id: "5", kind, name: kind, link: "x", project: null }) })), ["renew on"], kind);
  const cc = view({ turns: turnsOf({ id: "5", kind: "cc", name: "cc", link: "https://discord.com/channels/1/5", project: null }) });
  assert.deepEqual(actsOf(cc), []);
  // Claude Code のチャンネルは操作を写さず、今の殻のその会話へのリンク（同じタブ）と Discord
  assert.deepEqual(cc.links, [
    { key: "old", label: "今までの画面で開く", href: "/static/v3.html#/ch/5", here: true },
    { key: "discord", label: "Discord で開く", href: "https://discord.com/channels/1/5" },
  ]);
  assert.equal(view().links.some((l: Obj) => l.key === "old"), false);
  // 読めていない・開けない
  assert.equal(view({ turns: undefined }).state, "wait");
  assert.equal(view({ turns: turnsOf(null) }).state, "wait");
  assert.equal(view({ turns: { ...turnsOf(session()), missing: true } }).state, "missing");
  assert.equal(view({ id: null }).state, "missing");
});

test("n-op: 送っている最中はその行だけ押せない。要約を待っている間は 3 つとも押せず理由は「要約しています」", () => {
  assert.deepEqual(actsOf(view({ pending: { "wait:5": true } })), ["wait off", "close on", "renew on"]);
  assert.deepEqual(actsOf(view({ pending: { "close:5": true, "renew:5": true } })), ["wait on", "close off", "renew off"]);
  const busy = O.BUSY_TEXT;
  assert.equal(busy, "要約しています。終わると使えます");
  const mark = { kind: "renew", afterId: 10, at: T0 };
  assert.deepEqual(actsOf(view({ summing: mark })), [`wait off ${busy}`, `close off ${busy}`, `renew off ${busy}`]);
  // 後ろに行が来た・閉じるの後に完了・3 分経った で終わる
  assert.equal(O.summaryLive(mark, turnsOf(session()), T0), true);
  assert.equal(O.summaryLive(mark, turnsOf(session(), [{ id: 10 }, { id: 11 }]), T0), false);
  assert.equal(O.summaryLive(mark, turnsOf(session(), [{ id: 10 }, { id: 11, optimistic: true }]), T0), true, "仮の行は数えない");
  assert.equal(O.summaryLive({ ...mark, kind: "close" }, turnsOf(session({ state: "done" })), T0), false);
  assert.equal(O.summaryLive(mark, turnsOf(session({ state: "done" })), T0), true, "新しくするは完了で終わらない");
  assert.equal(O.summaryLive(mark, turnsOf(session()), T0 + O.SUMMARY_MAX_MS), false);
  assert.equal(O.summaryLive(null, turnsOf(session()), T0), false);
});

test("n-op: 確かめは出している行が押せる間だけ。字は今の画面と同じ（対象は「題」）", () => {
  const v = view({ ask: "close" });
  assert.deepEqual(v.acts.map((a: Obj) => a.ask), [false, true, false]);
  assert.deepEqual(v.ask, { key: "close", title: "閉じますか", target: "「月ごとの集計」", body: "会話を要約してから完了に移します。やることの候補があれば、ここか Discord で選んでから閉じます。", ok: "閉じる" });
  const r = view({ ask: "renew", turns: turnsOf({ id: "5", kind: "inbox", name: "inbox", link: "x", project: null }) });
  assert.deepEqual(r.ask, { key: "renew", title: "会話を新しくしますか", target: "「#inbox」", body: "今の会話を要約して、新しい会話に引き継ぎます。状態は変わりません。", ok: "新しくする" });
  // 押せない行の確かめは出さない
  assert.equal(view({ ask: "close", turns: turnsOf(session({ state: "done" })) }).ask, null);
  assert.equal(view({ ask: "close", pending: { "close:5": true } }).ask, null);
  assert.equal(view({ ask: "wait" }).ask, null);
  // 対象の字は空白を詰めて 80 字で省く
  assert.equal(O.targetLine("  a \n b "), "「a b」");
  assert.equal(O.targetLine("あ".repeat(81)), "「" + "あ".repeat(80) + "…」");
  assert.equal(O.targetLine(""), "");
});

test("n-op: 許可のモードはプロジェクトのセッションだけ。作業中・許可と質問の待ちは押せない（今の画面の字）", () => {
  const v = view();
  assert.deepEqual(v.mode.value, "default");
  assert.deepEqual(v.mode.options.map((m: Obj) => m.label), ["default（使うたびに確認）", "acceptEdits（編集は確認なし）", "plan（計画だけ）"]);
  assert.deepEqual([v.mode.off, v.mode.why], [false, ""]);
  assert.equal(view({ turns: turnsOf(session({ projectDir: null })) }).mode, null);
  assert.equal(view({ turns: turnsOf({ id: "5", kind: "inbox", name: "inbox", link: "x", project: null, projectDir: { dir: "a", permissionMode: "plan" } }) }).mode, null);
  for (const t of [topic({ mark: "running" }), topic({ turn: { kind: "permission" } }), topic({ turn: { kind: "question" } })]) {
    const m = view({ topics: { topics: [t] } }).mode;
    assert.deepEqual([m.off, m.why], [true, "担当が作業中です。終わってから変えてください"], JSON.stringify(t));
  }
  // 判断待ち・確認は変えられる。送っている最中は押せない（理由は出さない）
  assert.equal(view({ topics: { topics: [topic({ turn: { kind: "confirm" } })] } }).mode.off, false);
  assert.deepEqual([view({ pending: { "mode:5": true } }).mode.off, view({ pending: { "mode:5": true } }).mode.why], [true, ""]);
});

test("n-op: リンクはページ（http(s) だけ）と Discord（discord.com/channels/ だけ）", () => {
  assert.deepEqual(view().links, [
    { key: "page", label: "ページを開く", href: "https://example.test/kakeibo" },
    { key: "discord", label: "Discord で開く", href: "https://discord.com/channels/1/5" },
  ]);
  assert.deepEqual(view({ turns: turnsOf(session({ project: { slug: "a", url: "javascript:alert(1)" }, link: "https://evil.test/x" })) }).links, []);
  assert.deepEqual(view({ turns: turnsOf(session({ project: null })) }).links.map((l: Obj) => l.key), ["discord"]);
});

test("n-op: 失敗の字は今の画面と同じ（404 は古い、409 は閉じている・要約中・確認が古い、つながらない、ほか）。401 は null", () => {
  const cases: Array<[Obj, string | null]> = [
    [{ status: 404, code: "not_found" }, "この操作は古くなっています"],
    [{ status: 409, code: "closed" }, "このセッションは閉じています"],
    [{ status: 409, code: "closing" }, "要約しています。終わると使えます"],
    [{ status: 409, code: "no_draft" }, "この操作は古くなっています"],
    [{ status: 0, code: "network" }, "サーバーにつながりません"],
    [{ status: 500, code: null }, "操作に失敗しました。もう一度試してください"],
    [{ status: 401 }, null],
  ];
  for (const [err, want] of cases) assert.equal(O.opNote(err), want, JSON.stringify(err));
  const modes: Array<[Obj, string | null]> = [
    [{ status: 409, code: "busy" }, "担当が作業中です。終わってから変えてください"],
    [{ status: 409, code: "closed" }, "閉じています"],
    [{ status: 409, code: "not_project" }, "このセッションに許可のモードはありません。"],
    [{ status: 0 }, "サーバーにつながりません"],
    [{ status: 400, code: "bad_request" }, "操作に失敗しました。もう一度試してください"],
    [{ status: 401 }, null],
  ];
  for (const [err, want] of modes) assert.equal(O.modeNote(err), want, JSON.stringify(err));
  assert.equal(O.waitText("集計"), "「集計」を待ちにしました");
  assert.equal(O.modeText("plan"), "許可のモードを plan にしました");
});

// ===== 部品（n-more.js・n-ops.js） =====

test("n-more: `⋯` は名前と開閉を持ち、開いている間だけ一覧と幕。押せない行は disabled で理由を添える", () => {
  const calls: string[] = [];
  const on = { toggle: () => calls.push("toggle"), off: () => calls.push("off"), go: (k: string) => calls.push("go " + k) };
  const closed = expand(More({ more: { open: false, items: [{ key: "topic", label: "この話題" }] }, on }));
  const btn = find(closed, "n-more-btn")[0] as El;
  assert.deepEqual([btn.props["aria-label"], btn.props["aria-expanded"], btn.props["aria-controls"]], ["ほかの操作", "false", "n-more-list"]);
  assert.deepEqual(find(closed, "n-more-list"), []);
  assert.deepEqual(find(closed, "n-more-scrim"), []);
  const open = expand(More({ more: { open: true, items: [{ key: "topic", label: "この話題" }, { key: "pin", label: "留める", off: true, why: "ピン留めは 4 つまで" }] }, on }));
  assert.equal((find(open, "n-more-btn")[0] as El).props["aria-expanded"], "true");
  const rows = find(open, "n-more-row");
  assert.deepEqual(rows.map((r) => textOf(r)), ["この話題", "留めるピン留めは 4 つまで"]);
  assert.deepEqual(rows.map((r) => r.props.disabled), [false, true]);
  (rows[0]?.props.onClick as () => void)();
  ((find(open, "n-more-scrim")[0] as El).props.onClick as () => void)();
  ((find(open, "n-more-btn")[0] as El).props.onClick as () => void)();
  assert.deepEqual(calls, ["go topic", "off", "toggle"]);
  assert.deepEqual(expand(More({ more: null, on })), []);
});

test("n-more: 開いている間の Tab は `⋯` と押せる行の間で回る（押せない行は飛ばす）。閉じている間・ほかの鍵は何もしない", () => {
  const focused: string[] = [];
  const el = (name: string) => ({ name, focus: () => focused.push(name) });
  const btn = el("btn");
  const a = el("a");
  const b = el("b");
  const press = (open: boolean, target: unknown, key = "Tab", shiftKey = false): boolean => {
    const box = one(expand(More({ more: { open, items: [{ key: "a", label: "A" }, { key: "x", label: "X", off: true }, { key: "b", label: "B" }] }, on: {} })), "n-more");
    let prevented = false;
    (box.props.onKeyDown as (e: unknown) => void)({ key, shiftKey, target, currentTarget: { querySelectorAll: () => [btn, a, b] }, preventDefault: () => (prevented = true) });
    return prevented;
  };
  assert.equal(press(true, b), true);
  assert.equal(press(true, btn, "Tab", true), true);
  assert.equal(press(true, a), true);
  assert.deepEqual(focused, ["btn", "b", "b"]);
  assert.equal(press(false, a), false);
  assert.equal(press(true, a, "ArrowDown"), false);
  assert.equal(press(true, el("outside")), false);
  assert.deepEqual(focused, ["btn", "b", "b"]);
});

test("n-ops: 題・操作の行・確かめ・理由・結果と失敗・モードの札・リンクを描き、押すと口を呼ぶ", () => {
  const calls: string[] = [];
  const on = { act: (k: string) => calls.push("act " + k), keep: () => calls.push("keep"), yes: (k: string) => calls.push("yes " + k), mode: (id: string) => calls.push("mode " + id) };
  const v = view({ turns: turnsOf(session({ state: "waiting" })), msg: { key: "renew", kind: "err", text: "このセッションは閉じています" } });
  const t = expand(Ops({ view: v, on }));
  assert.equal(textOf(find(t, "n-ops-for")), "月ごとの集計");
  const btns = find(t, "n-ops-btn");
  assert.deepEqual(btns.map((b) => [textOf(b), b.props.disabled]), [["待ちにする", true], ["閉じる", false], ["会話を新しくする", false]]);
  assert.deepEqual(find(t, "n-ops-why").map((x) => textOf(x)), ["進行中のときだけ"]);
  const err = find(t, "n-ops-err")[0] as El;
  assert.deepEqual([textOf(err), err.props.role], ["このセッションは閉じています", "alert"]);
  (btns[1]?.props.onClick as () => void)();
  // 確かめ
  const a = expand(Ops({ view: view({ ask: "close" }), on }));
  assert.equal(find(a, "n-ops-ask").length, 1);
  assert.deepEqual(find(a, "n-ops-ask").map((x) => (x as El).props.role), ["group"]);
  assert.equal(textOf(find(a, "n-ops-q")), "閉じますか");
  assert.equal(textOf(find(a, "n-ops-target")), "「月ごとの集計」");
  const askBtns = find(find(a, "n-ops-ask")[0] as El, "n-ops-btn");
  assert.deepEqual(askBtns.map((b) => textOf(b)), ["やめる", "閉じる"]);
  (askBtns[0]?.props.onClick as () => void)();
  (askBtns[1]?.props.onClick as () => void)();
  // モード（札の組）とリンク
  const picks = find(t, "n-pick-input");
  assert.deepEqual(picks.map((p) => [p.props.value, p.props.checked]), [["default", true], ["acceptEdits", false], ["plan", false]]);
  (picks[2]?.props.onChange as () => void)();
  const links = find(t, "n-ops-link");
  assert.deepEqual(links.map((l) => [textOf(l), l.props.href, l.props.target, l.props.rel]), [
    ["ページを開く", "https://example.test/kakeibo", "_blank", "noreferrer"],
    ["Discord で開く", "https://discord.com/channels/1/5", "_blank", "noreferrer"],
  ]);
  assert.deepEqual(calls, ["act close", "keep", "yes close", "mode plan"]);
  // 読み込み中・開けない
  assert.equal(textOf(find(expand(Ops({ view: null, on })), "n-ops-note")), "読み込み中");
  assert.equal(textOf(find(expand(Ops({ view: { state: "missing" }, on })), "n-ops-note")), "この話題は開けません。");
});

// ===== 配線（n-run.js） =====

const TOPICS = { turns: 0, turnIds: [], groups: [], topics: [topic()], rightHands: [{ id: "ch:900", title: "右腕", turn: null, last: null }], pins: [], pinMax: 4, cc: { enabled: true, stale: false, unreadable: false } };

function boot(hash: string, o: { mark?: { n: number; under?: unknown } | null; touch?: boolean } = {}) {
  const f = fakeEnv({ hash, mark: o.mark ?? null, touch: o.touch ?? false });
  const world = { channel: session(), rows: [{ id: 10, at: "2026-12-01T00:00:00.000Z", kind: "owner", source: "web", text: "a" }] as Obj[], topics: TOPICS as Obj };
  f.http.routes.set("/api/topics", () => ({ status: 200, body: world.topics }));
  f.http.routes.set("/api/channels/5/turns", () => ({ status: 200, body: { turns: world.rows, hasMore: false, channel: world.channel } }));
  const app = createApp(f.env);
  app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  const posts = () => f.http.calls.filter((c) => c.method === "POST").map((c) => c.path);
  return { ...f, app, last, posts, world };
}

test("n-run: 読めた会話の頭に `⋯`。押すと一覧が開き（タッチが主でなければ最初の行へ焦点）、もう 1 回・外・Esc で閉じる（Esc は `⋯` へ焦点）", async () => {
  const t = boot("#/ch/5");
  await flush();
  assert.deepEqual(t.last().talk.more.open, false);
  assert.deepEqual(t.last().talk.more.items.map((i: Obj) => i.key), ["pin", "place", "topic", "look"]);
  t.last().on.more();
  assert.equal(t.last().talk.more.open, true);
  assert.equal(t.log.at(-1), "focusSel .n-more-list button");
  t.last().on.more();
  assert.equal(t.last().talk.more.open, false);
  t.last().on.more();
  t.last().on.moreOff();
  assert.equal(t.last().talk.more.open, false);
  assert.equal(t.log.at(-1), "focusSel .n-more-btn lost");
  t.last().on.more();
  assert.equal(t.app.keyDown("Escape", false), true);
  assert.equal(t.last().talk.more.open, false);
  assert.equal(t.log.at(-1), "focusSel .n-more-btn");
  // 閉じている間の Esc は何もしない（押して入る画面も無い）
  assert.equal(t.app.keyDown("Escape", false), false);
  // 会話のタブを離れると閉じる
  t.last().on.more();
  t.last().on.tab("tasks");
  t.last().on.tab("talk");
  assert.equal(t.last().talk.more.open, false);
});

test("n-run: タッチが主の端末では一覧を開いても焦点を送らない。読めていない会話には `⋯` が無い", async () => {
  const t = boot("#/ch/5", { touch: true });
  assert.equal(t.last().talk.more ?? null, null);
  t.last().on.more();
  await flush();
  t.last().on.more();
  assert.equal(t.last().talk.more.open, true);
  assert.equal(t.log.filter((x) => x.startsWith("focusSel")).length, 0);
});

test("n-run: 一覧の「この話題」で #/ch/<id>/topic を積み（焦点は先に `⋯` へ）、「設定」で #/look。戻ると会話", async () => {
  const t = boot("#/ch/5");
  await flush();
  t.last().on.more();
  t.last().on.moreGo("topic");
  assert.deepEqual(t.nav.pushes.at(-1), { mark: { n: 1, under: { kind: "tab", tab: "talk", id: "5" } }, hash: "#/ch/5/topic" });
  const i = t.log.lastIndexOf("focusSel .n-more-btn");
  assert.ok(i >= 0 && i < t.log.lastIndexOf("holdFocus"), "押して入る前に `⋯` へ焦点");
  assert.equal(t.last().route.name, "topic");
  assert.equal(t.last().talk.more.open, false);
  const v = t.last().ops;
  assert.deepEqual([v.state, v.title, v.acts.map((a: Obj) => a.key)], ["ready", "月ごとの集計", ["wait", "close", "renew"]]);
  t.last().on.back();
  t.app.routeChanged();
  await t.clock.advance(1000);
  assert.deepEqual(t.last().base, { kind: "tab", tab: "talk", id: "5" });
  assert.equal(t.last().ops, null);
  t.last().on.more();
  t.last().on.moreGo("look");
  assert.deepEqual(t.nav.pushes.at(-1)?.hash, "#/look");
  // 閉じている一覧の行・知らない行は何もしない
  t.last().on.moreGo("topic");
  assert.equal(t.nav.pushes.length, 2);
});

test("n-run: 直に開いた #/ch/5/topic は、その会話を読んで形を出す。右腕の会話でも開ける", async () => {
  const t = boot("#/ch/5/topic");
  await flush();
  assert.deepEqual(t.last().base, { kind: "tab", tab: "talk", id: "5" });
  assert.equal(t.last().ops.state, "ready");
  assert.ok(t.http.gets("/api/channels/5/turns") > 0);
});

test("n-run: 待ちにするはすぐ POST、返るまで押せない。通ったら「待ちにしました」の 1 行、画面を出たら消える", async () => {
  const t = boot("#/ch/5/topic");
  await flush();
  let release: (r: { status: number; body?: unknown }) => void = () => {};
  t.http.routes.set("/api/sessions/5/wait", () => new Promise((ok) => (release = ok)));
  t.last().on.opAct("wait");
  t.last().on.opAct("wait");
  assert.deepEqual(t.posts(), ["/api/sessions/5/wait"]);
  assert.equal(t.last().ops.acts[0].off, true);
  t.world.channel = session({ state: "waiting" });
  release({ status: 200, body: { state: "waiting" } });
  await flush();
  const v = t.last().ops;
  assert.deepEqual(v.acts[0].msg, { key: "wait", kind: "ok", text: "「月ごとの集計」を待ちにしました" });
  assert.deepEqual([v.acts[0].off, v.acts[0].why], [true, "進行中のときだけ"]);
  assert.ok(t.log.includes('focusPushSel [data-k="wait"] .n-ops-btn lost'));
  t.last().on.back();
  t.app.routeChanged();
  await t.clock.advance(1000);
  t.last().on.more();
  t.last().on.moreGo("topic");
  await flush();
  assert.equal(t.last().ops.acts[0].msg, null);
});

test("n-run: 閉じるは確かめを出し（［やめる］へ焦点）、［やめる］で戻る。押すと POST、通ったら要約を待つ間は 3 つとも押せず、後ろに行が来たら戻る", async () => {
  const t = boot("#/ch/5/topic");
  await flush();
  t.last().on.opAct("close");
  assert.deepEqual(t.posts(), []);
  assert.equal(t.last().ops.ask.key, "close");
  assert.equal(t.log.at(-1), "focusPushSel .n-ops-ask .n-ops-acts .n-ops-btn");
  t.last().on.opKeep();
  assert.equal(t.last().ops.ask, null);
  assert.equal(t.log.at(-1), 'focusPushSel [data-k="close"] .n-ops-btn');
  // 確かめを出していない時の押す字は送らない
  t.last().on.opYes("close");
  assert.deepEqual(t.posts(), []);
  t.http.routes.set("/api/sessions/5/close", { status: 202, body: { accepted: true } });
  t.last().on.opAct("close");
  t.last().on.opYes("close");
  await flush();
  assert.deepEqual(t.posts(), ["/api/sessions/5/close"]);
  assert.deepEqual(t.last().ops.acts.map((a: Obj) => [a.key, a.off, a.why]), [["wait", true, "要約しています。終わると使えます"], ["close", true, "要約しています。終わると使えます"], ["renew", true, "要約しています。終わると使えます"]]);
  // 要約の後の行が来たら外れる
  t.world.rows = [...t.world.rows, { id: 11, at: "2026-12-01T00:01:00.000Z", kind: "notice", text: "要約しました" }];
  t.store.refresh("turns:5");
  await flush();
  assert.deepEqual(t.last().ops.acts.map((a: Obj) => a.off), [false, false, false]);
});

test("n-run: 新しくするは確かめの後に POST /api/channels/<id>/renew。行が来ないまま 3 分経ったら印を外して読み直す", async () => {
  const t = boot("#/ch/5/topic");
  await flush();
  t.http.routes.set("/api/channels/5/renew", { status: 202, body: { accepted: true } });
  t.last().on.opAct("renew");
  t.last().on.opYes("renew");
  await flush();
  assert.deepEqual(t.posts(), ["/api/channels/5/renew"]);
  assert.equal(t.last().ops.acts[2].why, "要約しています。終わると使えます");
  const reads = t.http.gets("/api/channels/5/turns");
  await t.clock.advance(3 * 60 * 1000);
  assert.ok(t.http.gets("/api/channels/5/turns") > reads);
  assert.deepEqual(t.last().ops.acts.map((a: Obj) => a.off), [false, false, false]);
});

test("n-run: 通らなかったら押せる形のまま理由を 1 行（409 closing は「要約しています」）", async () => {
  const t = boot("#/ch/5/topic");
  await flush();
  t.http.routes.set("/api/sessions/5/close", { status: 409, body: { error: "closing" } });
  t.last().on.opAct("close");
  t.last().on.opYes("close");
  await flush();
  const close = t.last().ops.acts[1];
  assert.deepEqual([close.off, close.msg], [false, { key: "close", kind: "err", text: "要約しています。終わると使えます" }]);
  // 次の操作で消える
  t.last().on.opAct("renew");
  assert.equal(t.last().ops.acts[1].msg, null);
});

test("n-run: 許可のモードは選ぶと POST（返るまで札は選んだ値・押せない）。通ったら 1 行、だめなら元の値と理由", async () => {
  const t = boot("#/ch/5/topic");
  await flush();
  let release: (r: { status: number; body?: unknown }) => void = () => {};
  const sink: Obj[] = [];
  t.http.routes.set("/api/topics/ch:5/mode", (_p: string, body: Obj) => (sink.push(body), new Promise((ok) => (release = ok))));
  // 今の値・知らない値は送らない
  t.last().on.opMode("default");
  t.last().on.opMode("bypass");
  t.last().on.opMode("plan");
  await flush();
  assert.deepEqual(sink, [{ mode: "plan" }]);
  assert.deepEqual([t.last().ops.mode.value, t.last().ops.mode.off], ["plan", true]);
  t.world.channel = session({ projectDir: { dir: "kakeibo", permissionMode: "plan" } });
  release({ status: 200, body: { mode: "plan" } });
  await flush();
  assert.deepEqual([t.last().ops.mode.value, t.last().ops.mode.off, t.last().ops.mode.msg], ["plan", false, { key: "mode", kind: "ok", text: "許可のモードを plan にしました" }]);
  t.http.routes.set("/api/topics/ch:5/mode", { status: 409, body: { error: "busy" } });
  t.last().on.opMode("acceptEdits");
  await flush();
  assert.deepEqual([t.last().ops.mode.value, t.last().ops.mode.msg], ["plan", { key: "mode", kind: "err", text: "担当が作業中です。終わってから変えてください" }]);
});

test("n-shell: #/ch/<id>/topic は「この話題」の題と中身。形が無ければ準備中の字", () => {
  const route = { kind: "push", name: "topic", id: "5" };
  const base = { kind: "tab", tab: "talk", id: "5" };
  const t = shellOf({ route, base, ops: view() });
  assert.equal(textOf(find(t, "n-view-title").at(-1) as El), "この話題");
  assert.equal(find(t, "n-ops").length, 1);
  assert.equal(textOf(find(shellOf({ route, base, ops: null }), "n-soon-text")), "この画面は準備中です。");
});

// ===== モデルを変える（docs/plan/models.md §5 の PR-5） =====

const MODELS = { models: [{ key: "opus", label: "Opus 5.5" }, { key: "sonnet", label: "Sonnet 5.5" }, { key: "haiku", label: "Haiku 4.5" }], defaultLabel: "Opus 5.5", places: {} };

test("n-op: モデルを変える は既定の人格のセッションで一覧が読めている時だけ。閉じた話題・要約中・送っている最中は押せない。確かめはモデルの行で、今のモデル（無ければ全体の既定）は押せない", () => {
  assert.deepEqual(actsOf(view({ models: MODELS })), ["wait on", "close on", "renew on", "model on"]);
  assert.deepEqual(actsOf(view({ models: null })), ["wait on", "close on", "renew on"]);
  assert.deepEqual(actsOf(view({ models: MODELS, turns: turnsOf(session({ persona: "mika" })) })), ["wait on", "close on", "renew on"]);
  for (const kind of ["inbox", "tasks"]) assert.deepEqual(actsOf(view({ models: MODELS, turns: turnsOf({ id: "5", kind, name: kind, link: "x", project: null, persona: "default" }) })), ["renew on"], kind);
  assert.equal(actsOf(view({ models: MODELS, turns: turnsOf(session({ state: "done" })) })).at(-1), "model off 閉じています");
  assert.equal(actsOf(view({ models: MODELS, pending: { "model:5": true } })).at(-1), "model off");
  assert.equal(actsOf(view({ models: MODELS, summing: { kind: "model", afterId: 10, at: T0 } })).at(-1), `model off ${O.BUSY_TEXT}`);
  const ask = view({ models: MODELS, ask: "model", turns: turnsOf(session({ model: { key: "sonnet", label: "Sonnet 5.5" } })) }).ask;
  assert.deepEqual([ask.key, ask.title, ask.body, ask.target], ["model", "モデルを変えますか", "会話は新しくなり、要点を引き継ぎます。要約は今のモデルで作ります。", "「月ごとの集計」"]);
  assert.deepEqual(ask.choices, [{ key: "opus", label: "Opus 5.5", now: false }, { key: "sonnet", label: "Sonnet 5.5", now: true }, { key: "haiku", label: "Haiku 4.5", now: false }]);
  // 付いていなければ全体の既定（字が同じ行）
  assert.deepEqual(view({ models: MODELS, ask: "model", turns: turnsOf(session({ model: null })) }).ask.choices.map((c: Obj) => c.now), [true, false, false]);
});

test("n-op: モデルを変えるの失敗の字（409 busy・persona・not_session・closed、400 invalid_model、ほかは opNote）。401 は null", () => {
  const note = (status: number, code?: string) => O.modelNote({ status, code });
  assert.equal(note(409, "busy"), "担当が作業中です。終わってから変えてください");
  assert.equal(note(409, "persona"), "モデルを変えられるのは既定の人格の話題だけです");
  assert.equal(note(409, "not_session"), "モデルを変えられるのはセッションだけです");
  assert.equal(note(409, "same_model"), "もうそのモデルです");
  assert.equal(note(409, "closed"), "このセッションは閉じています");
  assert.equal(note(400, "invalid_model"), "そのモデルは使えません");
  assert.equal(note(404), "この操作は古くなっています");
  assert.equal(note(0), "サーバーにつながりません");
  assert.equal(note(401), null);
  assert.equal(O.modelText("Sonnet 5.5"), "受け付けました。要約してから Sonnet 5.5 に変えます");
});

test("n-ops: モデルを変えるの確かめはモデルの行と［やめる］だけ。今のモデルは押せず「今のモデル」、押すと yes(model, key)", () => {
  const calls: string[] = [];
  const on = { act: () => undefined, keep: () => calls.push("keep"), yes: (k: string, c?: string) => calls.push(`yes ${k} ${String(c)}`), mode: () => undefined };
  const t = expand(Ops({ view: view({ models: MODELS, ask: "model", turns: turnsOf(session({ model: { key: "sonnet", label: "Sonnet 5.5" } })) }), on }));
  const askEl = find(t, "n-ops-ask")[0] as El;
  assert.equal(textOf(find(askEl, "n-ops-q")), "モデルを変えますか");
  const choiceBtns = find(find(askEl, "n-ops-choices")[0] as El, "n-ops-btn");
  assert.deepEqual(choiceBtns.map((b) => [textOf(b), b.props.disabled]), [["Opus 5.5", false], ["Sonnet 5.5", true], ["Haiku 4.5", false]]);
  assert.deepEqual(find(askEl, "n-ops-why").map((x) => textOf(x)), ["今のモデル"]);
  const acts = find(find(askEl, "n-ops-acts")[0] as El, "n-ops-btn");
  assert.deepEqual(acts.map((b) => textOf(b)), ["やめる"]);
  (choiceBtns[2]?.props.onClick as () => void)();
  (acts[0]?.props.onClick as () => void)();
  assert.deepEqual(calls, ["yes model haiku", "keep"]);
});

test("n-run: モデルを変えるは /api/models を読み、確かめ（［やめる］へ焦点）の後にモデルを押すと POST /api/topics/ch:<id>/model。受け付けた 1 行と要約を待つ印。今のモデルは送らない。だめなら理由を 1 行", async () => {
  const t = boot("#/ch/5/topic");
  t.http.routes.set("/api/models", () => ({ status: 200, body: MODELS }));
  t.world.channel = session({ model: { key: "opus", label: "Opus 5.5" } });
  t.store.refresh("turns:5");
  await flush();
  t.store.refresh("models");
  await flush();
  assert.equal(t.last().ops.acts.at(-1).key, "model");
  t.last().on.opAct("model");
  assert.equal(t.last().ops.ask.key, "model");
  assert.equal(t.log.at(-1), "focusPushSel .n-ops-ask .n-ops-acts .n-ops-btn");
  // 今のモデル・知らないモデルは送らない
  t.last().on.opYes("model", "opus");
  t.last().on.opYes("model", "gpt");
  assert.deepEqual(t.posts(), []);
  t.http.routes.set("/api/topics/ch:5/model", { status: 409, body: { error: "busy" } });
  t.last().on.opYes("model", "sonnet");
  await flush();
  assert.deepEqual(t.posts(), ["/api/topics/ch:5/model"]);
  const bodies = t.http.calls.filter((c) => c.method === "POST").map((c) => c.body);
  assert.deepEqual(bodies, [{ model: "sonnet" }]);
  assert.deepEqual(t.last().ops.acts.at(-1).msg, { key: "model", kind: "err", text: "担当が作業中です。終わってから変えてください" });
  assert.equal(t.last().ops.acts.at(-1).off, false);
  // 通ったら受け付けた 1 行と、要約を待つ間は押せない
  t.http.routes.set("/api/topics/ch:5/model", { status: 202, body: { accepted: true, model: "haiku" } });
  t.last().on.opAct("model");
  t.last().on.opYes("model", "haiku");
  await flush();
  const row = t.last().ops.acts.at(-1);
  assert.deepEqual([row.off, row.why, row.msg], [true, "要約しています。終わると使えます", { key: "model", kind: "ok", text: "受け付けました。要約してから Haiku 4.5 に変えます" }]);
});
