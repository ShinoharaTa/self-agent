import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fakeEnv, flush, shellOf } from "./helpers/n-env.ts";
import { expand, find, textOf, type El, type Tree } from "./helpers/vnode.ts";

// 新しい入口の話題のタブ（docs/plan/web-ui-home.md §4.6 の N2a）: 面の形（src/web/static/n-topic.js の topicsView）・面（n-topics.js の Topics）・データ層の ?done=（n-store.js の topicsDone）・配線（n-run.js）。
// 面の形は純粋な関数なので入力の表を渡して返る表を見る。面は要素の木にして見る。配線は本物のデータ層と偽の通信の上で動かし、出た要求と描いた props を見る。ID・題は作り物
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const { topicsView, filterWords, topicHits, WAIT_MAX, DONE_MAX, OTHERS_KEY, HAND_NONE, NO_HIT, CC_UNREADABLE } = (await load("n-topic.js")) as {
  topicsView(input: Obj): Obj;
  filterWords(q: unknown): string[];
  topicHits(topic: Obj, place: string, words: string[]): boolean;
  WAIT_MAX: number;
  DONE_MAX: number;
  OTHERS_KEY: string;
  HAND_NONE: string;
  NO_HIT: string;
  CC_UNREADABLE: string;
};
const { Topics } = (await load("n-topics.js")) as { Topics(props: Obj): unknown };
const { createApp } = (await load("n-run.js")) as { createApp(env: Obj): Obj };
const { createStore, POLL } = (await load("n-store.js")) as { createStore(env: Obj): Obj; POLL: Obj };

const ZONE = "Asia/Tokyo";
/** 2026-11-29 12:00（JST） */
const NOW = Date.parse("2026-11-29T03:00:00.000Z");
const HAND = "900";

/** 話題の 1 行（足りない欄は待機の話題の値） */
const topic = (id: string, o: Obj = {}): Obj => ({
  id,
  title: "題 " + id,
  group: "p:kakeibo",
  origin: "session",
  pinned: false,
  persona: null,
  mark: null,
  turn: null,
  state: "active",
  activityAt: "2026-11-29T01:00:00.000Z",
  last: null,
  queued: false,
  stopped: false,
  ended: null,
  byRightHand: false,
  ...o,
});
const group = (key: string, name: string, kind: string, open: number, done = 0): Obj => ({ key, kind, name, turns: 0, running: 0, open, done, hasTopics: open + done > 0 });

const GROUPS = [group("p:kakeibo", "kakeibo", "project", 4, 3), group("p:blog", "blog", "project", 1), group("p:old", "old-app", "project", 0, 2), group("p:empty", "empty", "project", 0), group("general", "General", "general", 9, 60), group("other", "ほかの場所", "other", 1)];
const TOPICS = [
  topic("ch:1", { title: "領収書の取り込み", mark: "turn", turn: { kind: "permission", summary: "", since: "2026-11-29T02:00:00.000Z" } }),
  topic("ch:2", { title: "CSV の書き出し", mark: "turn", turn: { kind: "max_turns", summary: "", since: "2026-11-29T02:00:00.000Z" } }),
  topic("ch:3", { title: "依存の更新", mark: "running" }),
  topic("ch:4", { title: "家計の分類", queued: true }),
  topic("ch:5", { title: "記事の下書き", group: "p:blog", activityAt: "2026-11-28T01:00:00.000Z", persona: "書き手" }),
  topic("ch:6", { title: "予定の整理", group: "general", activityAt: "2026-11-20T01:00:00.000Z", last: { id: 50, at: "2026-11-20T01:00:00.000Z", kind: "agent" } }),
  topic("ch:7", { title: "証明書の更新", group: "general", activityAt: "2026-11-29T02:30:00.000Z", byRightHand: true }),
  topic("ch:8", { title: "古い相談", group: "general", activityAt: "2026-11-25T01:00:00.000Z", stopped: true, ended: "aborted" }),
  topic("ch:9", { title: "買い物", group: "general", activityAt: "2026-11-24T01:00:00.000Z" }),
  topic("ch:10", { title: "旅行", group: "general", activityAt: "2026-11-23T01:00:00.000Z" }),
  topic("ch:11", { title: "本の感想", group: "general", activityAt: "2026-11-22T01:00:00.000Z" }),
  topic("ch:12", { title: "#tasks", group: "general", pinned: true, activityAt: null }),
  topic("cc:ab-1", { title: "端末の作業", group: "other", origin: "cc" }),
];
const DONE = [topic("ch:20", { title: "RSS の修正", state: "done" }), topic("ch:21", { title: "README の直し", state: "done" })];
const data = (o: Obj = {}): Obj => ({ turns: 2, turnIds: ["ch:1", "ch:2"], groups: GROUPS, topics: TOPICS, rightHands: [{ id: `ch:${HAND}`, title: "右腕", turn: null, last: null }], pins: ["5"], pinMax: 4, cc: { enabled: true, stale: false, unreadable: false }, ...o });
const view = (o: Obj = {}): Obj => topicsView({ topics: data(), seen: {}, done: null, open: null, q: "", others: false, current: null, zone: ZONE, now: NOW, ...o });
const keys = (rows: Obj[]): string[] => rows.map((r) => r.key);

test("n-topic: 右腕 → 入口 → 待機（未読が先・新しい順・WAIT_MAX 件）→ 群（待機と入口を除く）→ ほかのプロジェクト", () => {
  const v = view();
  assert.equal(v.state, "ready");
  assert.equal(v.note, "");
  assert.deepEqual(v.hand, { none: false, id: HAND, mark: "idle", sub: "いつでも話せる", unread: false, current: false });
  assert.deepEqual(keys(v.doors), ["ch:12"]);
  assert.equal(v.doors[0].sub, "General", "入口は場所を添え、時刻の無い行は時刻を出さない");
  // 番・作業中・順番待ち・cc: は待機に入らない。未読の ch:6 が先
  assert.equal(WAIT_MAX, 5);
  assert.deepEqual(keys(v.waiting), ["ch:6", "ch:7", "ch:5", "ch:8", "ch:9"]);
  // 行が待機に移った群（blog）も出す（今の画面と同じく、出さない群は作らない）
  assert.deepEqual(v.groups.map((g: Obj) => [g.key, keys(g.rows), g.done && g.done.count, g.empty]), [
    ["p:kakeibo", ["ch:1", "ch:2", "ch:3", "ch:4"], 3, false],
    ["p:blog", [], null, false],
    ["general", ["ch:10", "ch:11"], 60, false],
    ["other", ["cc:ab-1"], null, false],
  ]);
  // 開いている話題の無いプロジェクトは、済みが無くても全部畳み（数も全部）、畳んだ最初の群の位置（blog の後）に置く。畳んだ群は行を持たない
  assert.deepEqual(v.others && { label: v.others.label, open: v.others.open, groups: v.others.groups.map((g: Obj) => [g.key, g.rows.length, g.empty]) }, { label: "ほかのプロジェクト（2）", open: false, groups: [["p:old", 0, false], ["p:empty", 0, false]] });
  assert.equal(v.othersAt, 2);
  assert.equal(topicsView({ ...viewInput(), others: true }).others.open, true);
  // 話題も済みも無い群（プロジェクトでない）は「話題なし」で出す
  const bare = view({ topics: data({ groups: [...GROUPS, group("general2", "空の場所", "general", 0)] }) });
  assert.deepEqual(bare.groups.at(-1) && [bare.groups.at(-1).key, bare.groups.at(-1).empty], ["general2", true]);
});

/** view と同じ入力 */
const viewInput = (): Obj => ({ topics: data(), seen: {}, done: null, open: null, q: "", others: false, current: null, zone: ZONE, now: NOW });

test("n-topic: 行の印と添え字（番・止まった番・作業中・順番待ち・止まった・未読・時刻・人格・端末・右腕から・留めた・開いている）", () => {
  const v = view({ current: "3" });
  const all = [...v.doors, ...v.waiting, ...v.groups.flatMap((g: Obj) => g.rows)];
  const row = (key: string): Obj => all.find((r) => r.key === key);
  assert.deepEqual(row("ch:1"), { key: "ch:1", id: "1", href: null, title: "領収書の取り込み", mark: "turn", sub: "あなたの番 · 許可", unread: false, done: false, pin: false, hand: false, current: false });
  assert.deepEqual([row("ch:2").mark, row("ch:2").sub], ["stop", "あなたの番 · 上限で停止"]);
  assert.deepEqual([row("ch:3").mark, row("ch:3").sub, row("ch:3").current], ["run", "動いている", true]);
  assert.deepEqual([row("ch:4").mark, row("ch:4").sub], ["queued", "順番待ち"]);
  // 待機の行は場所を添える。時刻は同じ日なら時刻だけ、違う日は日付も
  assert.deepEqual([row("ch:5").mark, row("ch:5").sub, row("ch:5").pin], ["idle", "blog · 11/28(土) 10:00 · 書き手", true]);
  assert.deepEqual([row("ch:6").mark, row("ch:6").unread, row("ch:6").sub], ["unread", true, "General · 11/20(金) 10:00"]);
  assert.deepEqual([row("ch:7").sub, row("ch:7").hand], ["General · 11:30", true]);
  assert.equal(row("ch:8").sub, "General · 中断");
  assert.deepEqual([row("cc:ab-1").id, row("cc:ab-1").href, row("cc:ab-1").sub], [null, "/static/v3.html#/cc/ab-1", "10:00 · 端末"]);
  // 読んだ後は未読でない
  const seen = view({ seen: { "6": 50 } });
  assert.equal(seen.groups.flatMap((g: Obj) => g.rows).find((r: Obj) => r.key === "ch:6").mark, "idle");
  assert.deepEqual(keys(seen.waiting), ["ch:7", "ch:5", "ch:8", "ch:9", "ch:10"]);
  // 種類の表に無い番は「あなたの番」だけ
  const odd = topicsView({ ...viewInput(), topics: data({ topics: [topic("ch:1", { mark: "turn", turn: { kind: "x" } })] }) });
  assert.equal(odd.groups[0].rows[0].sub, "あなたの番");
});

test("n-topic: 右腕の行（番・止まった番・未読・無い・開いている）", () => {
  const hands = (h: Obj | null): Obj => view({ topics: data({ rightHands: h === null ? [] : [{ id: `ch:${HAND}`, title: "右腕", turn: null, last: null, ...h }] }) }).hand;
  assert.deepEqual([hands({ turn: { kind: "question" } }).mark, hands({ turn: { kind: "question" } }).sub], ["turn", "あなたの番 · 質問"]);
  assert.equal(hands({ turn: { kind: "failed" } }).mark, "stop");
  const unread = hands({ last: { id: 3, at: "", kind: "agent" } });
  assert.deepEqual([unread.mark, unread.sub, unread.unread], ["unread", "未読の返事", true]);
  // 統括のまとめ（lead）も未読
  assert.equal(hands({ last: { id: 3, at: "", kind: "notice", lead: true } }).mark, "unread");
  assert.deepEqual(hands(null), { none: true, note: HAND_NONE });
  assert.equal(view({ current: HAND }).hand.current, true);
});

test("n-topic: 利用枠待ち（#483）は 順番待ちの後・止まったの前で、印 limit と「利用枠待ち · HH:MM ごろ」。未読でも印は利用枠待ち。右腕も同じ", () => {
  const limited = { until: "2026-11-29T06:00:00.000Z" };
  const rows = (list: Obj[]): Obj[] => {
    const v = topicsView({ topics: data({ topics: list }), seen: {}, done: null, open: null, q: "", others: false, current: null, zone: ZONE, now: NOW });
    return [...v.waiting, ...v.groups.flatMap((g: Obj) => g.rows)];
  };
  const [a] = rows([topic("ch:31", { limited, last: { id: 9, at: "2026-11-29T02:00:00.000Z", kind: "agent" } })]);
  assert.deepEqual([a!.mark, a!.sub, a!.unread], ["limit", "kakeibo · 利用枠待ち · 15:00 ごろ", false]);
  // 番・作業中・順番待ちが先
  assert.equal(rows([topic("ch:32", { limited, mark: "running" })])[0]!.mark, "run");
  assert.equal(rows([topic("ch:33", { limited, queued: true })])[0]!.mark, "queued");
  // limited が null・変な形なら今と同じ
  assert.equal(rows([topic("ch:34", { limited: null })])[0]!.mark, "idle");
  assert.equal(rows([topic("ch:35", { limited: { until: 5 } })])[0]!.mark, "idle");
  const hand = view({ topics: data({ rightHands: [{ id: `ch:${HAND}`, title: "右腕", turn: null, last: { id: 3, at: "", kind: "agent" }, limited }] }) }).hand;
  assert.deepEqual([hand.mark, hand.sub, hand.unread], ["limit", "利用枠待ち · 15:00 ごろ", false]);
  const turn = view({ topics: data({ rightHands: [{ id: `ch:${HAND}`, title: "右腕", turn: { kind: "permission" }, last: null, limited }] }) }).hand;
  assert.equal(turn.mark, "turn");
});

test("n-topic: 探す（題・場所・人格。語は全部。待機を出さず群に戻す。右腕は「右腕」の時だけ。当たらなければ文）", () => {
  assert.deepEqual(filterWords("  CSV  書き "), ["csv", "書き"]);
  assert.equal(topicHits({ title: "x", persona: "書き手" }, "blog", ["blog", "書き"]), true);
  const byTitle = view({ q: "csv" });
  assert.equal(byTitle.filtering, true);
  assert.equal(byTitle.hand, null);
  assert.deepEqual(byTitle.waiting, []);
  assert.deepEqual(byTitle.groups.map((g: Obj) => [g.key, keys(g.rows)]), [["p:kakeibo", ["ch:2"]]]);
  assert.equal(byTitle.hits, 1);
  // 場所で絞ると、その群の行が全部（待機に居た行も群に戻る）
  const byPlace = view({ q: "General" });
  assert.deepEqual(keys(byPlace.doors), ["ch:12"]);
  assert.deepEqual(byPlace.groups.map((g: Obj) => [g.key, keys(g.rows)]), [["general", ["ch:6", "ch:7", "ch:8", "ch:9", "ch:10", "ch:11"]]]);
  // 人格
  assert.deepEqual(view({ q: "書き手" }).groups.map((g: Obj) => keys(g.rows)), [["ch:5"]]);
  // 右腕
  const hand = view({ q: "右腕" });
  assert.equal(hand.hand.id, HAND);
  assert.equal(hand.hits, 1);
  // 当たらない
  const none = view({ q: "zzz" });
  assert.deepEqual([none.note, none.hits, none.groups, none.others], [NO_HIT, 0, [], null]);
  // Claude Code の一覧が読めない時はその文が先
  assert.equal(view({ topics: data({ cc: { enabled: true, stale: false, unreadable: true } }) }).note, CC_UNREADABLE);
});

test("n-topic: 済みは開いた群だけ、その群を ?done= で読んだ一覧が届いてから。DONE_MAX を超えれば添え字", () => {
  assert.equal(DONE_MAX, 50);
  const closed = view();
  assert.deepEqual(closed.groups[0].done, { key: "p:kakeibo", count: 3, open: false, loading: false, rows: [], more: false });
  const loading = view({ open: "p:kakeibo" });
  assert.deepEqual([loading.groups[0].done.open, loading.groups[0].done.loading], [true, true]);
  const withDone = data({ topics: [...TOPICS, ...DONE] });
  const ready = view({ topics: withDone, open: "p:kakeibo", done: "p:kakeibo" });
  assert.deepEqual([ready.groups[0].done.loading, keys(ready.groups[0].done.rows), ready.groups[0].done.rows[0].mark], [false, ["ch:20", "ch:21"], "done"]);
  // 済みの行は群の行にも待機にも入らない
  assert.deepEqual(keys(ready.groups[0].rows), ["ch:1", "ch:2", "ch:3", "ch:4"]);
  // 済みの行も絞る（当たれば群が出る）
  const found = view({ topics: withDone, open: "p:kakeibo", done: "p:kakeibo", q: "rss" });
  assert.deepEqual(found.groups.map((g: Obj) => [g.key, keys(g.rows), keys(g.done.rows)]), [["p:kakeibo", [], ["ch:20"]]]);
  assert.equal(found.hits, 1);
  // 60 件の群は「新しい 50 件」
  const general = view({ topics: data({ topics: [...TOPICS, topic("ch:30", { group: "general", state: "done" })] }), open: "general", done: "general" });
  assert.equal(general.groups.find((g: Obj) => g.key === "general").done.more, true);
  // 畳んだプロジェクトの済みも開ける。絞っている間は畳みを開いたまま（forced）
  const old = view({ topics: data({ topics: [...TOPICS, topic("ch:40", { group: "p:old", state: "done", title: "古い旅" })] }), open: "p:old", done: "p:old", q: "古い旅" });
  assert.deepEqual([old.others.open, old.others.forced, old.others.groups.map((g: Obj) => keys(g.done.rows))], [true, true, [["ch:40"]]]);
});

test("n-topic: 読めていない間は wait。入力を書き換えない", () => {
  assert.deepEqual(topicsView({ topics: null, q: "a" }), { state: "wait", q: "a", filtering: false, note: "", hand: null, doors: [], waiting: [], groups: [], others: null, othersAt: 0, hits: 0 });
  const input = data();
  const before = JSON.stringify(input);
  const a = topicsView({ ...viewInput(), topics: input });
  const b = topicsView({ ...viewInput(), topics: input });
  assert.deepEqual(a, b);
  assert.equal(JSON.stringify(input), before);
});

// ===== 面（n-topics.js） =====

function press(el: El | undefined, name = "onClick", arg: unknown = {}): void {
  assert.ok(el, "要素が無い");
  const fn = el.props[name];
  assert.equal(typeof fn, "function", name);
  (fn as (a: unknown) => void)(arg);
}

function tree(v: Obj, calls: string[]): Tree[] {
  const on = {
    find: (text: string) => calls.push(`find ${text}`),
    open: (id: string) => calls.push(`open ${id}`),
    hand: () => calls.push("hand"),
    done: (key: string) => calls.push(`done ${key}`),
    others: () => calls.push("others"),
    look: () => calls.push("look"),
  };
  return expand(Topics({ view: v, on }));
}

test("n-topics: 探す欄・右腕・入口・待機・群・済み・ほか を描き、押すと口を呼ぶ", () => {
  const calls: string[] = [];
  const t = tree({ ...view({ current: "3" }), dev: false }, calls);
  assert.equal(textOf(find(t, "n-view-title")), "話題");
  const q = find(t, "n-tp-q")[0] as El;
  assert.deepEqual([q.type, q.props.type, q.props.placeholder, q.props["aria-label"], q.props.value], ["input", "search", "話題を探す", "話題を探す", ""]);
  press(q, "onInput", { currentTarget: { value: "csv" } });
  // 右腕の札
  const hand = find(t, "n-tp-hand")[0] as El;
  assert.equal(textOf(hand), "右右腕いつでも話せる");
  press(hand);
  // 行: ch: はボタン、cc: はリンク
  const rows = find(t, "n-tp-row");
  assert.deepEqual(rows.map((r) => r.props["data-k"]), ["ch:12", "ch:6", "ch:7", "ch:5", "ch:8", "ch:9", "ch:1", "ch:2", "ch:3", "ch:4", "ch:10", "ch:11", "cc:ab-1"]);
  const cc = rows.at(-1) as El;
  assert.deepEqual([cc.type, cc.props.href], ["a", "/static/v3.html#/cc/ab-1"]);
  press(rows[2]);
  assert.equal(rows[8]?.props["aria-current"], "true");
  // 未読の行は太字のクラスと、読み上げの「未読。」
  assert.deepEqual(rows[1]?.props.class, "n-tp-row n-tp-unread");
  assert.equal(textOf(find(rows[1], "n-vh")), "未読。");
  // 右の印: 右腕から・留めている
  assert.equal(textOf(find(rows[2], "n-tp-by")), "右腕から");
  assert.equal(find(rows[3], "n-tp-pin")[0]?.props["aria-label"], "留めている");
  // 印のクラス
  assert.deepEqual(find(t, "n-tp-mk").map((m) => m.props.class).slice(6, 10), ["n-tp-mk n-tp-mk-turn", "n-tp-mk n-tp-mk-stop", "n-tp-mk n-tp-mk-run", "n-tp-mk n-tp-mk-queued"]);
  // 見出し: 待機・群の名前
  assert.deepEqual(find(t, "n-tp-h").map(textOf), ["待機次にやる事を選ぶ", "kakeibo", "blog", "General", "ほかの場所", "ほか"]);
  // 済みとほかのプロジェクトの開け閉め（ほかのプロジェクトは畳んだ最初の群の位置 = blog の後）
  const folds = find(t, "n-tp-fold");
  assert.deepEqual(folds.map((f) => [textOf(f), f.props["aria-expanded"]]), [["済み3", "false"], ["ほかのプロジェクト（2）", "false"], ["済み60", "false"]]);
  press(folds[0]);
  press(folds[1]);
  // 足元の「ほか」: ［設定］と今の画面への行き先（会話ログは dev の時だけ）
  const more = find(t, "n-tp-go");
  assert.deepEqual(more.map((m) => [m.type, m.props.href ?? null, textOf(m)]), [
    ["button", null, "設定"],
    ["a", "/static/v3.html#/memories", "記憶"],
    ["a", "/static/v3.html#/knowledge", "ナレッジ"],
    ["a", "/static/v3.html#/usage", "使用量"],
    ["a", "/static/v3.html#/status", "状態"],
    ["a", "/static/v3.html", "今までの画面"],
  ]);
  press(more[0]);
  assert.deepEqual(calls, ["find csv", "hand", "open 7", "done p:kakeibo", "others", "look"]);
  const dev = find(tree({ ...view(), dev: true }, []), "n-tp-go").map(textOf);
  assert.ok(dev.includes("会話ログ"));
});

test("n-topics: 済みの読み込み中・行・添え字、絞った時の畳み、当たらない文、右腕が無い、読み込み中", () => {
  const withDone = data({ topics: [...TOPICS, ...DONE, topic("ch:30", { group: "general", state: "done" })] });
  const loading = tree(view({ open: "p:kakeibo" }), []);
  assert.equal(textOf(find(find(loading, "n-tp-dn")[0], "n-tp-msg")), "読み込み中");
  const opened = tree(view({ topics: withDone, open: "general", done: "general" }), []);
  const dn = find(opened, "n-tp-dn")[1] as El;
  assert.equal(find(dn, "n-tp-fold")[0]?.props["aria-expanded"], "true");
  assert.deepEqual(find(dn, "n-tp-row").map((r) => [r.props["data-k"], r.props.class]), [["ch:30", "n-tp-row n-tp-done"]]);
  assert.equal(textOf(find(dn, "n-tp-msg")), "新しい 50 件を出しています");
  // 絞っている間の畳みは開いたまま押しても閉じない（aria-disabled）
  const calls: string[] = [];
  const forced = tree(view({ topics: data({ topics: [...TOPICS, topic("ch:40", { group: "p:old", state: "done", title: "古い旅" })] }), open: "p:old", done: "p:old", q: "古い旅" }), calls);
  const fold = find(forced, "n-tp-fold").find((f) => textOf(f).startsWith("ほかの")) as El;
  assert.deepEqual([fold.props["aria-expanded"], fold.props["aria-disabled"]], ["true", "true"]);
  press(fold);
  assert.deepEqual(calls, []);
  // 当たらない
  const none = tree(view({ q: "zzz" }), []);
  assert.equal(textOf(find(none, "n-tp-note")), NO_HIT);
  assert.equal(find(none, "n-tp-q")[0]?.props.value, "zzz");
  // 右腕が無い: 押せない札
  const noHand = tree(view({ topics: data({ rightHands: [] }) }), []);
  const card = find(noHand, "n-tp-hand")[0] as El;
  assert.equal(card.type, "div");
  assert.ok(textOf(card).includes(HAND_NONE));
  // 読み込み中でも探す欄と足元の「ほか」は在る
  const wait = tree({ state: "wait", q: "" }, []);
  assert.equal(textOf(find(wait, "n-tp-msg")), "読み込み中");
  assert.equal(find(wait, "n-tp-q").length, 1);
  assert.equal(find(wait, "n-tp-more").length, 1);
  // 手が無くても投げない
  press(find(expand(Topics({ view: view() })), "n-tp-row")[0]);
});

// ===== データ層（n-store.js の topicsDone） =====

test("n-store: topicsDone で ?done= を足して読み、読んだ群は状態の topicsDone に残る。閉じても読み直さない", async () => {
  const calls: string[] = [];
  let now = 0;
  const timers = new Map<number, () => void>();
  let seq = 0;
  const store = createStore({
    http: async (path: string) => {
      calls.push(path);
      return { status: 200, json: async () => data({ topics: path.includes("done=") ? [...TOPICS, ...DONE] : TOPICS }) };
    },
    now: () => now,
    timer: { set: (fn: () => void) => (timers.set(++seq, fn), seq), clear: (id: number) => timers.delete(id) },
    visible: () => true,
  });
  store.need(["topics"]);
  await flush();
  assert.deepEqual(calls, ["/api/topics"]);
  assert.equal(store.get().topicsDone, null);
  // TOPICS_GAP を待たずにすぐ読む
  now += 10;
  store.topicsDone("p:kakeibo");
  await flush();
  assert.deepEqual(calls, ["/api/topics", "/api/topics?done=p%3Akakeibo"]);
  assert.equal(store.get().topicsDone, "p:kakeibo");
  assert.equal(store.get().topics.topics.length, TOPICS.length + DONE.length);
  // 同じ群は何もしない。閉じても読み直さず、次の読みから足さない
  store.topicsDone("p:kakeibo");
  store.topicsDone(null);
  await flush();
  assert.equal(calls.length, 2);
  now += POLL.TOPICS_GAP;
  store.refresh("topics");
  await flush();
  assert.deepEqual(calls.at(-1), "/api/topics");
  assert.equal(store.get().topicsDone, null);
  // 字でない・空の key は閉じると同じ
  store.topicsDone("");
  store.topicsDone(5);
  await flush();
  assert.equal(calls.length, 3);
  store.stop();
});

// ===== 配線（n-run.js） =====

function boot(hash: string, kept: Record<string, string> = {}) {
  const f = fakeEnv({ hash, kept });
  f.http.routes.set("/api/topics", (path: string) => ({ status: 200, body: data({ topics: path.includes("done=") ? [...TOPICS, ...DONE] : TOPICS }) }));
  f.http.routes.set("/api/status", { status: 200, body: { stopping: false, github: { enabled: false }, timeZone: ZONE, devMode: true } });
  const app = createApp(f.env);
  app.start();
  const last = (): Obj => {
    const p = f.draws.at(-1);
    assert.ok(p !== undefined, "まだ描いていない");
    return p;
  };
  return { ...f, app, last };
}

test("n-run: 話題のタブの間だけ話題の面を渡し、探す字で絞る（タブを離れても残る）", async () => {
  const t = boot("");
  await flush();
  assert.equal(t.last().topics, null);
  t.last().on.tab("topics");
  await flush();
  const v = t.last().topics;
  assert.equal(v.state, "ready");
  assert.equal(v.dev, true);
  // 開いている印は、まだ会話を開いていなければ右腕
  assert.equal(v.hand.current, true);
  assert.equal(find(shellOf(t.last()), "n-tp").length, 1);
  t.last().on.topicFind("csv");
  assert.deepEqual(t.last().topics.groups.map((g: Obj) => keys(g.rows)), [["ch:2"]]);
  t.last().on.tab("tasks");
  t.last().on.tab("topics");
  assert.equal(t.last().topics.q, "csv");
  t.last().on.topicFind(5);
  assert.equal(t.last().topics.q, "");
});

test("n-run: 行を押すと会話のタブで開いて履歴に積み、戻ると話題のタブ。右腕の行は右腕の会話", async () => {
  const t = boot("#/topics");
  await flush();
  t.last().on.open("7");
  assert.deepEqual(t.nav.pushes.at(-1), { mark: null, hash: "#/ch/7" });
  assert.deepEqual(t.last().base, { kind: "tab", tab: "talk", id: "7" });
  assert.equal(t.last().topics, null);
  t.nav.back();
  t.app.routeChanged();
  await flush();
  assert.equal(t.last().base.tab, "topics");
  // 最後に開いた会話に印
  assert.equal(t.last().topics.groups.flatMap((g: Obj) => g.rows).length > 0, true);
  assert.equal([...t.last().topics.waiting].find((r: Obj) => r.key === "ch:7").current, true);
  t.last().on.hand();
  assert.deepEqual(t.nav.pushes.at(-1), { mark: null, hash: `#/ch/${HAND}` });
});

test("n-run: 済みを開くと ?done= ですぐ読み、もう 1 回で閉じる。会話を開いて戻っても・タブを離れても開いたまま（今の画面と同じ）", async () => {
  const t = boot("#/topics");
  await flush();
  t.last().on.topicDone("p:kakeibo");
  // 押した直後は読み込み中
  assert.equal(t.last().topics.groups[0].done.loading, true);
  await flush();
  assert.ok(t.http.calls.some((c) => c.path === "/api/topics?done=p%3Akakeibo"));
  assert.deepEqual(keys(t.last().topics.groups[0].done.rows), ["ch:20", "ch:21"]);
  t.last().on.topicDone("p:kakeibo");
  assert.equal(t.last().topics.groups[0].done.open, false);
  t.last().on.topicDone("p:kakeibo");
  await flush();
  t.last().on.tab("tasks");
  t.last().on.tab("topics");
  assert.equal(t.last().topics.groups[0].done.open, true);
  // 済みの行を開いて戻る
  t.last().on.open("20");
  await flush();
  t.nav.back();
  t.app.routeChanged();
  await flush();
  assert.equal(t.last().base.tab, "topics");
  assert.deepEqual([t.last().topics.groups[0].done.open, keys(t.last().topics.groups[0].done.rows)], [true, ["ch:20", "ch:21"]]);
  t.last().on.topicDone("");
  assert.equal(t.last().topics.groups[0].done.open, true);
});

test("n-run: 「ほかのプロジェクト」の開閉を今の画面と同じ鍵で覚え、探している間は変えない", async () => {
  const t = boot("#/topics", { [OTHERS_KEY]: "1" });
  await flush();
  assert.equal(OTHERS_KEY, "self-agent-web:v3-others");
  assert.equal(t.last().topics.others.open, true);
  t.last().on.topicOthers();
  assert.equal(t.last().topics.others.open, false);
  assert.equal(t.keep.map.get(OTHERS_KEY), "0");
  t.last().on.topicFind("zzz");
  t.last().on.topicOthers();
  assert.equal(t.keep.map.get(OTHERS_KEY), "0");
  t.last().on.topicFind("");
  t.last().on.topicOthers();
  assert.equal(t.keep.map.get(OTHERS_KEY), "1");
});

test("n-topic: 済みでも未読なら未読の印（題は薄くしない）。右腕の札は実行中のターンが在れば作業中", () => {
  const unreadDone = topic("ch:20", { title: "RSS の修正", state: "done", last: { id: 9, at: "", kind: "agent" } });
  const v = view({ topics: data({ topics: [...TOPICS, unreadDone, DONE[1]] }), open: "p:kakeibo", done: "p:kakeibo" });
  const rows = v.groups[0].done.rows;
  assert.deepEqual(rows.map((r: Obj) => [r.key, r.mark, r.unread, r.done]), [["ch:20", "unread", true, true], ["ch:21", "done", false, true]]);
  const t = expand(Topics({ view: v }));
  assert.deepEqual(find(find(t, "n-tp-dn")[0], "n-tp-row").map((r) => r.props.class), ["n-tp-row n-tp-unread", "n-tp-row n-tp-done"]);
  // 右腕: 番 > 作業中 > 未読
  const run = [{ channelId: HAND }];
  assert.deepEqual([view({ running: run }).hand.mark, view({ running: run }).hand.sub], ["run", "動いている"]);
  const turn = view({ running: run, topics: data({ rightHands: [{ id: `ch:${HAND}`, title: "右腕", turn: { kind: "permission" }, last: null }] }) });
  assert.equal(turn.hand.mark, "turn");
  assert.equal(view({ running: [{ channelId: "other" }, null] }).hand.mark, "idle");
  assert.equal(find(find(expand(Topics({ view: view({ running: run }) })), "n-tp-hand"), "n-tp-mk")[0]?.props.class, "n-tp-mk n-tp-mk-run");
});

test("n-run: 話題のタブの間は running も読み、右腕の札に作業中の印", async () => {
  const t = boot("#/tasks");
  await flush();
  const before = t.http.gets("/api/running");
  t.http.routes.set("/api/running", { status: 200, body: { turns: [{ channelId: HAND, turnSeq: 1, steps: [], toolCalls: 0 }] } });
  t.last().on.tab("topics");
  await flush();
  assert.ok(t.http.gets("/api/running") > before);
  assert.equal(t.last().topics.hand.mark, "run");
});

test("web n-route: 古い画面への道は OLD_SHELL と oldHref だけから組み、ほかの n-*.js に直書きしない", async () => {
  const { OLD_SHELL, ENTRY, oldHref } = (await load("n-route.js")) as { OLD_SHELL: string; ENTRY: string; oldHref(hash: unknown): string };
  // 入れ替え S の後: 今の殻は /static/v3.html、401 の［開き直す］は認証を通る / へ
  assert.equal(OLD_SHELL, "/static/v3.html");
  assert.equal(ENTRY, "/");
  assert.equal(oldHref("#/memories"), "/static/v3.html#/memories");
  assert.equal(oldHref(undefined), "/static/v3.html");
  const dir = new URL("../src/web/static/", import.meta.url);
  for (const name of readdirSync(dir).filter((n) => /^n-.*\.js$/.test(n) && n !== "n-route.js")) {
    const js = readFileSync(new URL(name, dir), "utf8").replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(js, /["'`]\/#|href="\/"|location\.(?:replace|assign)\("\//, name);
  }
});
