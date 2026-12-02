import { test } from "node:test";
import assert from "node:assert/strict";
import { expand, find, textOf, type El } from "./helpers/vnode.ts";

// 新しい入口の会話の中のカードの純粋な関数（src/web/static/n-ask.js）と、描いた形（n-card.js）。docs/plan/web-ui-home.md §4.6 の N1d。
// 関数は入力の表を渡して返る物を見る。部品は要素の木にして見る（ID・本文は作り物）
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const { cardsView, cardKeys, leftOf, questionPicks, pickLabel, pickOther, emptyDraft, otherReady, permitNote, answerNote, moveNote, closeNote } = await load("n-ask.js");
const { Cards } = (await load("n-card.js")) as { Cards(props: Obj): unknown };

const NOW = Date.parse("2026-12-02T03:00:00.000Z");
const later = (ms: number): string => new Date(NOW + ms).toISOString();
const permission = (o: Obj = {}): Obj => ({
  id: 41, sessionId: "s1", state: "pending", via: null, toolName: "Bash", summary: "npm test -- receipts", alwaysRule: null, alwaysNote: null,
  requestHash: "h41", permissionMode: "default", createdAt: later(-1000), expiresAt: later(252_000), resolvedAt: null, question: null, ...o,
});
const question = (o: Obj = {}): Obj =>
  permission({
    id: 42,
    toolName: "AskUserQuestion",
    requestHash: "h42",
    question: {
      questions: [
        { question: "見出しはいくつにしますか？", header: "見出し", options: [{ label: "3 つ", description: "短い" }, { label: "5 つ" }], multiSelect: false },
        { question: "どれを入れますか？", options: [{ label: "表" }, { label: "図" }], multiSelect: true },
      ],
      answers: null,
    },
    ...o,
  });
const agent = (id: number, outcome: string | null): Obj => ({ id, kind: "agent", text: "ここまで", outcome });
const turns = (channel: Obj = {}, rows: Obj[] = [{ id: 1, kind: "owner", text: "やって" }]): Obj => ({
  loaded: true, missing: false, hasMore: false, turns: rows, channel: { id: "5", kind: "session", state: "active", permission: null, closeDraft: null, moveProposal: null, ...channel },
});
const view = (t: Obj, o: Obj = {}): Obj[] => cardsView({ id: "5", turns: t, run: null, now: NOW, ...o });

test("n-ask: 残りの字は 分 秒（60 秒を切ると urgent）。過ぎたら「まもなく時間切れ」。読めなければ null", () => {
  assert.deepEqual(leftOf(later(252_000), NOW), { text: "残り 4 分 12 秒", urgent: false });
  assert.deepEqual(leftOf(later(58_100), NOW), { text: "残り 59 秒", urgent: true });
  assert.deepEqual(leftOf(later(-5), NOW), { text: "まもなく時間切れ", urgent: true });
  assert.equal(leftOf("x", NOW), null);
  assert.equal(leftOf(null, NOW), null);
  assert.equal(leftOf(later(1000), "now"), null);
});

test("n-ask: 保留中の許可はカード（いつも許可のルールはそのまま・モードは字に）。保留中でない・id が数でない要求は出さない", () => {
  const [card] = view(turns({ permission: permission({ alwaysRule: "Bash(npm test *)", alwaysNote: "npm test で始まるコマンド" }) }));
  assert.deepEqual(card, {
    key: "permit:41", id: 41, left: "残り 4 分 12 秒", urgent: false, busy: false, kind: "permission", tool: "Bash", mode: "default（使うたびに確認）",
    summary: "npm test -- receipts", rule: "Bash(npm test *)", ruleNote: "npm test で始まるコマンド", strong: true,
  });
  assert.equal(view(turns({ permission: permission() }))[0]?.rule, "");
  for (const p of [permission({ state: "allowed" }), permission({ id: "41" }), null, "x"]) assert.deepEqual(view(turns({ permission: p })), [], JSON.stringify(p));
  // プロジェクトのセッションのほか（Claude Code のチャンネル・入口）では出さない
  assert.deepEqual(view(turns({ kind: "cc", permission: permission() })), []);
  assert.deepEqual(view(turns({ kind: "inbox", permission: permission() })), []);
  // 送っている最中は busy（データ層の pending の鍵）
  assert.equal(view(turns({ permission: permission() }), { pending: { "permit:41": true } })[0]?.busy, true);
});

test("n-ask: 質問は問ごとの選択肢と選び。全部の問に答えるまで ready でない", () => {
  const t = turns({ permission: question() });
  const [card] = view(t);
  assert.equal(card?.kind, "question");
  assert.equal(card?.ready, false);
  assert.deepEqual(card?.questions.map((q: Obj) => [q.legend, q.text, q.multi, q.options.map((o: Obj) => o.label).join("・"), q.other]), [
    ["見出し", "見出しはいくつにしますか？", false, "3 つ・5 つ", false],
    ["問 2", "どれを入れますか？", true, "表・図", false],
  ]);
  const drafts = new Map([[42, [pickLabel(emptyDraft(1)[0], false, "5 つ", true), pickOther(emptyDraft(1)[0], true, true)]]]);
  assert.equal(view(t, { drafts })[0]?.ready, false);
  drafts.set(42, [drafts.get(42)![0], { labels: [], other: true, text: "  表と図  " }]);
  const ready = view(t, { drafts })[0];
  assert.equal(ready?.ready, true);
  assert.deepEqual(ready?.questions[1], { legend: "問 2", text: "どれを入れますか？", multi: true, options: [{ label: "表", description: "" }, { label: "図", description: "" }], picked: [], other: true, otherText: "  表と図  " });
  assert.deepEqual(questionPicks(question().question.questions, drafts.get(42)), [{ labels: ["5 つ"] }, { other: "表と図" }]);
  // 形の合わない問を含む質問は出さない（許可のカードにもしない）
  assert.deepEqual(view(turns({ permission: question({ question: { questions: [{ question: "x" }] } }) })), []);
});

test("n-ask: 選び方（1 つ選ぶ形は入れ替え・複数は足し引き・「その他」と選択肢は同時に選べない）と送る答えの形", () => {
  const d = emptyDraft(1)[0];
  assert.deepEqual(pickLabel(pickLabel(d, false, "a", true), false, "b", true), { labels: ["b"], other: false, text: "" });
  const multi = pickLabel(pickLabel(d, true, "a", true), true, "b", true);
  assert.deepEqual(multi.labels, ["a", "b"]);
  assert.deepEqual(pickLabel(multi, true, "a", false).labels, ["b"]);
  assert.deepEqual(pickOther(multi, true, true), { labels: [], other: true, text: "" });
  assert.deepEqual(pickLabel({ labels: [], other: true, text: "メモ" }, false, "a", true), { labels: ["a"], other: false, text: "メモ" });
  assert.deepEqual(pickOther({ labels: ["a"], other: false, text: "" }, false, false), { labels: [], other: true, text: "" });
  // 複数選択の答えは選択肢の順
  const qs = [{ question: "q", options: [{ label: "x" }, { label: "y" }], multiSelect: true }];
  assert.deepEqual(questionPicks(qs, [{ labels: ["y", "x"], other: false, text: "" }]), [{ labels: ["x", "y"] }]);
  assert.equal(questionPicks(qs, [{ labels: [], other: true, text: "   " }]), null);
  assert.equal(questionPicks(qs, []), null);
  assert.equal(otherReady("a".repeat(1000)), true);
  assert.equal(otherReady("a".repeat(1001)), false);
});

test("n-ask: 締めの確認は候補の行と選んだ番号（範囲の外は捨てる）。閉じた話題では出さない", () => {
  const draft = { summary: "直しました", tasks: [{ title: "テストを足す", due: "2026-12-05" }, { title: "読む", due: null }] };
  const [card] = view(turns({ closeDraft: draft }), { picked: new Set([1, 9]) });
  assert.deepEqual(card, { kind: "close", key: "close:5", summary: "直しました", tasks: ["1. テストを足す（期限 2026-12-05）", "2. 読む"], picked: [1], busy: false, strong: true });
  assert.deepEqual(view(turns({ closeDraft: draft, state: "done" })), []);
  assert.deepEqual(view(turns({ closeDraft: draft, kind: "inbox" })), []);
});

test("n-ask: 付け替えの提案・止まった（手順の上限・失敗。動いている間・自分の行が後に在る時は出さない）。止まったカードは強くしない", () => {
  const [move] = view(turns({ moveProposal: { id: 12, from: "General", to: "kakeibo", expiresAt: later(60_000) } }));
  assert.deepEqual(move, { kind: "move", key: "move:12", id: "12", from: "General", to: "kakeibo", busy: false, strong: true });
  const stopped = (outcome: string, o: Obj = {}) => view(turns({}, [{ id: 1, kind: "owner", text: "x" }, agent(2, outcome)]), o);
  assert.deepEqual(stopped("max_turns"), [{ kind: "stop", key: "stop:2", reason: "手順の上限で止まりました", guide: "続ける場合はもう一度送ってください。" }]);
  assert.deepEqual(stopped("failed"), [{ kind: "stop", key: "stop:2", reason: "止まりました", guide: "時間をおいてもう一度送ってください。" }]);
  assert.deepEqual(stopped("done"), []);
  assert.deepEqual(stopped("aborted"), []);
  assert.deepEqual(stopped("failed", { run: { channelId: "5" } }), []);
  assert.deepEqual(view(turns({}, [agent(2, "failed"), { id: 3, kind: "owner", text: "もう一度" }])), []);
  // 入口の会話でも出す（Claude Code のチャンネルは出さない）
  assert.equal(view(turns({ kind: "inbox" }, [agent(2, "failed")])).length, 1);
  assert.equal(view(turns({ kind: "cc" }, [agent(2, "failed")])).length, 0);
});

test("n-ask: 並びは 締め → 付け替え → 許可 → 止まった。受け付けたカードは出さず、強いのは残った一番上。読めていない会話は空", () => {
  const t = turns({ closeDraft: { summary: "s", tasks: [] }, moveProposal: { id: 12, from: "a", to: "b" }, permission: permission() }, [agent(2, "failed")]);
  assert.deepEqual(view(t).map((c) => `${c.key}${c.strong ? "*" : ""}`), ["close:5*", "move:12", "permit:41", "stop:2"]);
  assert.deepEqual(view(t, { answered: new Set(["close:5"]) }).map((c) => `${c.key}${c.strong ? "*" : ""}`), ["move:12*", "permit:41", "stop:2"]);
  assert.deepEqual([...cardKeys({ id: "5", turns: t, run: null, now: NOW })], ["close:5", "move:12", "permit:41", "stop:2"]);
  assert.deepEqual(view({ ...t, loaded: false }), []);
  assert.deepEqual(view({ ...t, missing: true }), []);
  assert.deepEqual(cardsView(null), []);
});

test("n-ask: 通らなかった時の字（今の画面と同じ。401 は null）", () => {
  assert.equal(permitNote({ status: 409, code: "stale" }), "この操作は古くなっています（もう答えられたか、時間切れです）");
  assert.equal(permitNote({ status: 404 }), "この要求はもうありません");
  assert.equal(permitNote({ status: 0 }), "答えを送れませんでした。サーバーにつながりません");
  assert.equal(permitNote({ status: 500 }), "答えを送れませんでした。もう一度試してください");
  assert.equal(permitNote({ status: 401 }), null);
  assert.equal(answerNote({ status: 400 }), "答えの形が合いません");
  assert.equal(answerNote({ status: 404 }), "この質問はもうありません");
  assert.equal(moveNote({ status: 409, code: "stale" }), "この確認はもう使えません");
  assert.equal(moveNote({ status: 409, code: "busy", data: { message: "今は替えられません" } }), "今は替えられません");
  assert.equal(closeNote({ status: 503 }), "締められませんでした。もう一度試してください");
});

// ===== 描いた形（n-card.js） =====
const calls: string[] = [];
const on = (name: string, ...args: unknown[]): void => void calls.push([name, ...args].join(" "));
const tree = (cards: Obj[]) => expand(Cards({ cards, on }));
const press = (el: El | undefined): void => (el?.props.onClick as () => void)();
const btns = (t: ReturnType<typeof tree>): El[] => find(t, "n-card-btn");

test("n-card: 許可は［許可］［いつも許可］［断る］（いつも許可はルールが在る時だけ）。押すと決め方を付けて on へ。送っている間は全部 disabled", () => {
  calls.length = 0;
  const base = view(turns({ permission: permission({ alwaysRule: "Bash(npm test *)" }) }))[0] as Obj;
  const t = tree([base]);
  assert.equal(find(t, "n-card-strong").length, 1);
  assert.equal(textOf(find(t, "n-card-q")[0] as El), "Bash を使って良いですか");
  assert.equal(textOf(find(t, "n-card-code")[0] as El), "npm test -- receipts");
  assert.deepEqual(btns(t).map((b) => textOf(b)), ["許可", "いつも許可", "断る"]);
  for (const b of btns(t)) press(b);
  assert.deepEqual(calls, ["permit 41 allow", "permit 41 always", "permit 41 deny"]);
  assert.deepEqual(btns(tree([{ ...base, rule: "" }])).map((b) => textOf(b)), ["許可", "断る"]);
  assert.deepEqual(btns(tree([{ ...base, busy: true }])).map((b) => b.props.disabled), [true, true, true]);
  assert.equal(textOf(find(t, "n-card-side")[0] as El), "残り 4 分 12 秒");
});

test("n-card: 質問は問ごとの組（選ぶと on.pick・「その他」で on.pickOther・打つと on.other）。［答える］は ready までと送っている間は押せない", () => {
  calls.length = 0;
  const card = view(turns({ permission: question() }))[0] as Obj;
  const t = tree([card]);
  const sets = find(t, "n-card-set");
  assert.equal(sets.length, 2);
  const inputs = find(sets[0] as El, "n-card-in");
  assert.deepEqual(inputs.map((i) => i.props.type), ["radio", "radio", "radio"]);
  (inputs[1]?.props.onChange as (e: unknown) => void)({ currentTarget: { checked: true } });
  (inputs[2]?.props.onChange as (e: unknown) => void)({ currentTarget: { checked: true } });
  const other = find(sets[0] as El, "n-card-other")[0];
  assert.equal(other?.props.hidden, true);
  (other?.props.onInput as (e: unknown) => void)({ currentTarget: { value: "4 つ" } });
  assert.deepEqual(calls, ["pick 42 0 5 つ true", "pickOther 42 0 true", "other 42 0 4 つ"]);
  assert.deepEqual(find(sets[1] as El, "n-card-in").map((i) => i.props.type), ["checkbox", "checkbox", "checkbox"]);
  assert.deepEqual(btns(t).map((b) => [textOf(b), b.props.disabled]), [["答える", true], ["やめる", false]]);
  const ready = tree([{ ...card, ready: true }]);
  calls.length = 0;
  for (const b of btns(ready)) press(b);
  assert.deepEqual(calls, ["answer 42", "dismiss 42"]);
  const busy = tree([{ ...card, ready: true, busy: true }]);
  assert.deepEqual(btns(busy).map((b) => b.props.disabled), [true, true]);
  assert.deepEqual(find(busy, "n-card-set").map((s) => s.props.disabled), [true, true]);
});

test("n-card: 締めの確認は候補を選んで［全部登録］［選んだものを登録］［登録しない］。候補が無ければ［登録しない］だけ", () => {
  calls.length = 0;
  const card = { kind: "close", key: "close:5", summary: "直しました", tasks: ["1. テストを足す", "2. 読む"], picked: [], busy: false, strong: true };
  const t = tree([card]);
  assert.deepEqual(btns(t).map((b) => [textOf(b), b.props.disabled]), [["全部登録", false], ["選んだものを登録", true], ["登録しない", false]]);
  (find(t, "n-card-in")[1]?.props.onChange as (e: unknown) => void)({ currentTarget: { checked: true } });
  const picked = tree([{ ...card, picked: [1] }]);
  for (const b of btns(picked)) press(b);
  assert.deepEqual(calls, ["task 1 true", "close all", "close picked", "close none"]);
  assert.deepEqual(btns(tree([{ ...card, tasks: [] }])).map((b) => textOf(b)), ["登録しない"]);
  assert.equal(textOf(find(tree([{ ...card, tasks: [] }]), "n-card-sub")[0] as El), "やることの候補はありません。");
});

test("n-card: 付け替えの提案は［替える］［このまま］、止まったカードは理由と案内だけ（ボタンは無い・止まった印）", () => {
  calls.length = 0;
  const t = tree([{ kind: "move", key: "move:12", id: "12", from: "General", to: "kakeibo", busy: false, strong: true }, { kind: "stop", key: "stop:2", reason: "止まりました", guide: "時間をおいてもう一度送ってください。" }]);
  for (const b of btns(t)) press(b);
  assert.deepEqual(calls, ["move 12 accept", "move 12 keep"]);
  const stop = find(t, "n-card").find((c) => c.props["data-kind"] === "stop") as El;
  assert.equal(find(stop, "n-card-btn").length, 0);
  assert.equal(find(stop, "n-card-kd-stop").length, 1);
  assert.equal(find(stop, "n-card-strong").length + (String(stop.props.class).includes("n-card-strong") ? 1 : 0), 0);
  assert.equal(textOf(stop), "止まった止まりました時間をおいてもう一度送ってください。");
  assert.deepEqual(tree([]), []);
});
