import { test } from "node:test";
import assert from "node:assert/strict";
import { expand, find, one, textOf, type El, type Tree } from "./helpers/vnode.ts";

// 新しい入口で送るための純粋な関数（src/web/static/n-send.js）と入力欄の部品（n-compose.js）。docs/plan/web-ui-home.md §4.6 の N1b-1。
// 関数は入力の表を渡して返る物を見る。部品は要素の木にして見る（ID・本文は作り物）
type Obj = Record<string, any>;
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-vendor.test.ts と同じ）
const load = async (name: string): Promise<Obj> => (await import(new URL(`../src/web/static/${name}`, import.meta.url).href)) as Obj;
const send = await load("n-send.js");
const { MESSAGE_MAX, COUNT_NEAR, INPUT_HARD_MAX, DRAFTS_KEY, draftCount, sendGate, sendKey, restoreDraft, sendNote, readDrafts, writeDrafts, composeView } = send;
const { Compose } = (await load("n-compose.js")) as { Compose(props: Obj): unknown };

const chars = (n: number): string => "あ".repeat(n);

test("n-send: 決まった数と鍵", () => {
  assert.deepEqual([MESSAGE_MAX, COUNT_NEAR, INPUT_HARD_MAX, DRAFTS_KEY], [1900, 200, 4000, "self-agent-web:drafts"]);
});

test("n-send: 字数は残り 200 を切ってから出し、超えたら over", () => {
  assert.equal(draftCount(chars(1700)), null);
  assert.deepEqual(draftCount(chars(1701)), { text: "1,701 / 1,900", over: false });
  assert.deepEqual(draftCount(chars(1900)), { text: "1,900 / 1,900", over: false });
  assert.deepEqual(draftCount(chars(1901)), { text: "1,901 / 1,900", over: true });
  assert.deepEqual(draftCount(chars(4000)), { text: "4,000 / 1,900", over: true });
  // 前後の空白は数えない（中の改行は数える）
  assert.equal(draftCount("  \n" + chars(1700) + "\n  "), null);
  assert.deepEqual(draftCount(" " + chars(1850) + "\n"), { text: "1,850 / 1,900", over: false });
  assert.deepEqual(draftCount(chars(950) + "\n" + chars(950)), { text: "1,901 / 1,900", over: true });
  // 字でない物・空は出さない
  for (const v of [undefined, null, 1, {}, ""]) assert.equal(draftCount(v), null, String(v));
});

test("n-send: 送れるかは 送っている → 空 → 超えた → 良い の順に決まる", () => {
  assert.equal(sendGate({ text: "はい", sending: false }), "ok");
  assert.equal(sendGate({ text: "  \n ", sending: false }), "empty");
  assert.equal(sendGate({ text: chars(1901), sending: false }), "over");
  assert.equal(sendGate({ text: chars(1900), sending: false }), "ok");
  assert.equal(sendGate({ text: "はい", sending: true }), "sending");
  // 送っている最中は空でも・超えていても sending
  assert.equal(sendGate({ text: "", sending: true }), "sending");
  assert.equal(sendGate({ text: chars(1901), sending: true }), "sending");
  // 超えたかは trim の後で見る
  assert.equal(sendGate({ text: " " + chars(1900) + " ", sending: false }), "ok");
  // 真（true）のほかは、真とみなせる値でも送っている最中とみない。変な引数は空
  for (const sending of [1, "yes", "true", {}, [], () => true]) assert.equal(sendGate({ text: "はい", sending }), "ok", String(sending));
  for (const v of [undefined, null, 1, {}, { text: 5 }]) assert.equal(sendGate(v), "empty", JSON.stringify(v));
});

test("n-send: Enter で送るのはタッチが主でない時だけ、変換中は送らない", () => {
  const base = { key: "Enter", shift: false, ctrl: false, meta: false, composing: false, touch: false };
  const cases: Array<[Obj, boolean]> = [
    [{}, true],
    [{ shift: true }, false],
    [{ ctrl: true }, true],
    [{ meta: true }, true],
    [{ shift: true, ctrl: true }, true],
    [{ shift: true, meta: true }, true],
    [{ touch: true }, false],
    [{ touch: true, shift: true }, false],
    [{ touch: true, ctrl: true }, true],
    [{ touch: true, meta: true }, true],
    [{ composing: true }, false],
    [{ composing: true, ctrl: true }, false],
    [{ composing: true, meta: true }, false],
    [{ composing: true, touch: true, ctrl: true }, false],
  ];
  for (const [o, want] of cases) assert.equal(sendKey({ ...base, ...o }), want, JSON.stringify(o));
  // Enter のほかの鍵は送らない
  for (const key of ["a", "Escape", "Tab", "enter", "NumpadEnter", ""]) {
    assert.equal(sendKey({ ...base, key }), false, key);
    assert.equal(sendKey({ ...base, key, ctrl: true }), false, key);
  }
  for (const v of [undefined, null, 1, "Enter"]) assert.equal(sendKey(v), false, String(v));
});

test("n-send: 送れなかった文は、打ち足した字の前に戻す", () => {
  assert.equal(restoreDraft("送る文", ""), "送る文");
  assert.equal(restoreDraft("送る文", "  \n "), "送る文");
  assert.equal(restoreDraft("送る文", "打ち足した"), "送る文\n打ち足した");
  assert.equal(restoreDraft("1 行目\n2 行目", " 続き"), "1 行目\n2 行目\n 続き");
  assert.equal(restoreDraft("送る文", undefined), "送る文");
  assert.equal(restoreDraft(null, null), "");
});

test("n-send: 失敗の字は code ごと、401 は出さない", () => {
  const cases: Array<[unknown, string | null]> = [
    [{ status: 401, code: "unauthorized" }, null],
    [{ status: 401, code: null }, null],
    // 401 は、知っている code と一緒に来ても出さない
    [{ status: 401, code: "bot_disconnected" }, null],
    [{ status: 401, code: "not_found" }, null],
    [{ status: 503, code: "bot_disconnected" }, "送れませんでした。Bot が Discord につながっていません"],
    [{ status: 502, code: "echo_failed" }, "送れませんでした。Discord に投稿できません"],
    [{ status: 503, code: "stopping" }, "再起動中です。終わったら送ってください"],
    [{ status: 400, code: "too_long" }, "1,900 字までです"],
    [{ status: 404, code: "not_found" }, "この会話には送れません"],
    [{ status: 0, code: null }, "送れませんでした。サーバーにつながりません"],
    // 知らない code・cc の code・空・形が変
    [{ status: 400, code: "empty" }, "送れませんでした。もう一度試してください"],
    [{ status: 409, code: "ended" }, "送れませんでした。もう一度試してください"],
    [{ status: 409, code: "already_queued" }, "送れませんでした。もう一度試してください"],
    [{ status: 500, code: "x" }, "送れませんでした。もう一度試してください"],
    [{ status: 500, code: "constructor" }, "送れませんでした。もう一度試してください"],
    [{ status: 500 }, "送れませんでした。もう一度試してください"],
    [{}, "送れませんでした。もう一度試してください"],
    [null, "送れませんでした。もう一度試してください"],
    [undefined, "送れませんでした。もう一度試してください"],
    ["x", "送れませんでした。もう一度試してください"],
  ];
  for (const [err, want] of cases) assert.equal(sendNote(err), want, JSON.stringify(err));
});

test("n-send: 下書きの保存は、ほかの会話の分を保つ", () => {
  // 読む: 壊れた JSON・配列・object でない物は空。鍵は 1〜25 桁の数字だけ、値は空でない字だけ
  for (const raw of [null, undefined, "", "{", "[]", '["a"]', "1", '"x"', "null", "true", 5]) assert.deepEqual(readDrafts(raw), new Map(), String(raw));
  const raw = JSON.stringify({ "5": "書きかけ", "7": "", "8": 1, "abc": "x", "-1": "x", "1.5": "x", "": "x", [ "1".repeat(25) ]: "長い", [ "1".repeat(26) ]: "長すぎ", "9": " " });
  assert.deepEqual(readDrafts(raw), new Map([["5", "書きかけ"], ["9", " "], ["1".repeat(25), "長い"]]));
  // 書く: 1 つ替えても残りは同じ。空で消える
  const saved = JSON.stringify({ "5": "五", "7": "七" });
  assert.deepEqual(readDrafts(writeDrafts(saved, "5", "新しい五")), new Map([["5", "新しい五"], ["7", "七"]]));
  assert.deepEqual(readDrafts(writeDrafts(saved, "9", "九")), new Map([["5", "五"], ["7", "七"], ["9", "九"]]));
  assert.deepEqual(readDrafts(writeDrafts(saved, "5", "")), new Map([["7", "七"]]));
  assert.deepEqual(JSON.parse(writeDrafts(saved, "7", "")), { "5": "五" });
  // 保存の字が無い・壊れている時は、その 1 つだけ
  assert.deepEqual(JSON.parse(writeDrafts(null, "5", "五")), { "5": "五" });
  assert.deepEqual(JSON.parse(writeDrafts("{", "5", "五")), { "5": "五" });
  assert.equal(writeDrafts(null, "5", ""), "{}");
  // 空白だけの下書きも保つ（送れないが、打った字は消さない）
  assert.deepEqual(JSON.parse(writeDrafts(saved, "5", "  \n ")), { "5": "  \n ", "7": "七" });
  // 会話の id でない・字でない は替えない（読める分はそのまま）
  assert.deepEqual(JSON.parse(writeDrafts(saved, "abc", "x")), { "5": "五", "7": "七" });
  assert.deepEqual(JSON.parse(writeDrafts(saved, 5, "x")), { "5": "五", "7": "七" });
  assert.deepEqual(JSON.parse(writeDrafts(saved, "5", 1)), { "7": "七" });
  // 変な id でも、壊れた保存の字をそのまま返さない（読めた分だけの JSON に直す）
  for (const raw of ["{", "[1]", '"x"', "null", JSON.stringify({ "abc": "x", "5": 1 })]) {
    for (const id of ["abc", 5, null]) assert.equal(writeDrafts(raw, id, "x"), "{}", `${raw} ${String(id)}`);
  }
  assert.equal(writeDrafts(JSON.stringify({ "5": "五", "abc": "x" }), "abc", "y"), JSON.stringify({ "5": "五" }));
  // 書いた字は今の画面と同じ形（{ "<id>": "<字>" }）で読み直せる
  assert.deepEqual(readDrafts(writeDrafts(writeDrafts(null, "5", "改行\nも"), "7", "七")), new Map([["5", "改行\nも"], ["7", "七"]]));
});

/** 読めた会話の面の形（talkView の返す形。入力欄の形に効く所だけ） */
const ready = (o: Obj = {}): Obj => ({ id: "5", state: "ready", title: "月ごとの集計", hand: false, chan: "session", rows: [], ...o });

test("n-send: 入力欄の形（読めた会話だけ・cc は今の殻へ・右腕と話題で字が替わる）", () => {
  // 読めていない・消えた話題・面が無い は出さない
  for (const view of [null, undefined, { id: "5", state: "wait", title: "x" }, { id: "5", state: "missing", title: "会話" }, { id: null, state: "missing" }]) {
    assert.equal(composeView({ view, draft: "x", sending: false, note: null, touch: false }), null, JSON.stringify(view));
  }
  for (const v of [undefined, null, 1]) assert.equal(composeView(v), null, String(v));
  // Claude Code のチャンネルは今の殻への 1 行（下書きなどは見ない）
  assert.deepEqual(composeView({ view: ready({ id: "42", chan: "cc" }), draft: "x", sending: true, note: "n", touch: true }), {
    kind: "old", text: "このセッションへは、今までの画面から送れます。", link: "今までの画面で開く", href: "/static/v3.html#/ch/42",
  });
  // 話題
  assert.deepEqual(composeView({ view: ready(), draft: "", sending: false, note: null, touch: false }), {
    kind: "input", id: "5", label: "月ごとの集計 に送る", placeholder: "この話題に送る", hint: "send", gate: "empty", title: "本文を入れると送れます", count: null, note: null,
  });
  // 右腕（種類によらず「右腕に頼む」）・ほか（inbox・tasks・知らない種類・null）
  assert.equal(composeView({ view: ready({ hand: true, chan: "tasks", title: "右腕" }) }).placeholder, "右腕に頼む");
  assert.equal(composeView({ view: ready({ hand: true, chan: "session" }) }).placeholder, "右腕に頼む");
  for (const chan of ["inbox", "tasks", "x", null, undefined]) {
    const v = composeView({ view: ready({ chan }) });
    assert.deepEqual([v.kind, v.placeholder], ["input", "ここに送る"], String(chan));
  }
  // タッチが主なら Enter は改行（enter）、ほかは send
  assert.equal(composeView({ view: ready(), touch: true }).hint, "enter");
  assert.equal(composeView({ view: ready(), touch: 1 }).hint, "send");
  // 押せるか・title・字数
  const ok = composeView({ view: ready(), draft: "はい", sending: false });
  assert.deepEqual([ok.gate, ok.title, ok.count], ["ok", null, null]);
  const over = composeView({ view: ready(), draft: chars(1901), sending: false });
  assert.deepEqual([over.gate, over.title, over.count], ["over", "1,900 字までです", { text: "1,901 / 1,900", over: true }]);
  const near = composeView({ view: ready(), draft: chars(1850), sending: false });
  assert.deepEqual([near.gate, near.title, near.count], ["ok", null, { text: "1,850 / 1,900", over: false }]);
  const busy = composeView({ view: ready(), draft: "", sending: true });
  assert.deepEqual([busy.gate, busy.title], ["sending", "送っています"]);
  // 知らせは渡された字（空・字でない は null）
  assert.equal(composeView({ view: ready(), note: "送れませんでした。もう一度試してください" }).note, "送れませんでした。もう一度試してください");
  for (const note of ["", 1, undefined, null]) assert.equal(composeView({ view: ready(), note }).note, null, String(note));
  // 下書きが字でなければ空
  assert.equal(composeView({ view: ready(), draft: 5 }).gate, "empty");
});

// ===== 入力欄の部品 =====
const walk = (t: Tree | Tree[]): El[] => (Array.isArray(t) ? t.flatMap(walk) : typeof t === "string" ? [] : [t, ...walk(t.children)]);
const byType = (t: Tree | Tree[], type: string): El[] => walk(t).filter((e) => e.type === type);
const classOf = (e: El): string[] => String(e.props.class ?? "").split(" ").filter((c) => c !== "");
const kidsOf = (e: El): string[] => e.children.filter((c): c is El => typeof c !== "string").map((c) => classOf(c).join(" "));
/** Compose を木にし、on の呼ばれた記録と一緒に返す（key は keyResult を返す） */
function composeOf(view: unknown, keyResult = false): { tree: Tree[]; calls: string[] } {
  const calls: string[] = [];
  const on = {
    input: (id: string, text: string) => calls.push(`input ${id} ${text}`),
    send: (id: string) => calls.push(`send ${id}`),
    key: (id: string, k: unknown) => {
      calls.push(`key ${id} ${JSON.stringify(k)}`);
      return keyResult;
    },
    focus: () => calls.push("focus"),
    blur: () => calls.push("blur"),
  };
  return { tree: expand(Compose({ view, on })), calls };
}
const input = (o: Obj = {}): Obj => composeView({ view: ready(), draft: "", sending: false, note: null, touch: false, ...o });

test("n-compose: 木（label・textarea・［送る］・字数・知らせ）", () => {
  const { tree } = composeOf(input({ draft: "はい" }));
  const root = one(Compose({ view: input({ draft: "はい" }), on: {} }));
  assert.deepEqual([root.type, classOf(root)], ["div", ["n-compose"]]);
  assert.deepEqual(kidsOf(root), ["n-compose-in"]);
  const inner = find(tree, "n-compose-in")[0] as El;
  // 知らせも字数も無い時は箱だけ
  assert.deepEqual(kidsOf(inner), ["n-compose-box"]);
  const box = find(tree, "n-compose-box")[0] as El;
  assert.deepEqual(kidsOf(box), ["n-vh", "n-compose-grow", "n-compose-send"]);
  // label と textarea の for・id が合い、id は会話ごと（1 画面に入力欄が 2 つ以上になる N6 の前の決まり）。名前は「題 に送る」
  const label = byType(box, "label")[0] as El;
  const ta = byType(box, "textarea")[0] as El;
  assert.equal(label.props.for, "n-compose-ta-5");
  assert.equal(ta.props.id, "n-compose-ta-5");
  assert.equal(textOf(label), "月ごとの集計 に送る");
  assert.equal(byType(tree, "textarea").length, 1);
  // textarea は写しの包みの中。value を渡さない（制御しない）。写しの字（data-v）は部品が書かない
  const grow = find(box, "n-compose-grow")[0] as El;
  assert.deepEqual(grow.children.filter((c): c is El => typeof c !== "string").map((c) => c.type), ["textarea"]);
  assert.equal("value" in ta.props, false);
  assert.equal("defaultValue" in ta.props, false);
  assert.equal("data-v" in grow.props, false);
  assert.deepEqual(classOf(ta), ["n-compose-ta"]);
  assert.deepEqual([ta.props.rows, ta.props.maxlength, ta.props.placeholder, ta.props.enterkeyhint, ta.props.autocomplete], ["1", 4000, "この話題に送る", "send", "off"]);
  assert.equal((byType(composeOf(input({ touch: true })).tree, "textarea")[0] as El).props.enterkeyhint, "enter");
  // ［送る］: 字は出さず名前は aria-label、中は send のアイコン。押せる時は aria-disabled="false" で title なし
  const btn = find(box, "n-compose-send")[0] as El;
  assert.deepEqual([btn.type, btn.props.type, btn.props["aria-label"], btn.props["aria-disabled"], btn.props.title], ["button", "button", "送る", "false", undefined]);
  assert.equal(btn.props.disabled, undefined);
  assert.equal(textOf(btn), "");
  assert.deepEqual(byType(btn, "use").map((u) => u.props.href), ["/static/n-icons.svg#send"]);
  // 押せない時は aria-disabled="true" と理由の title（disabled は付けない）
  for (const [o, title] of [[{ draft: "" }, "本文を入れると送れます"], [{ draft: chars(1901) }, "1,900 字までです"], [{ draft: "はい", sending: true }, "送っています"]] as const) {
    const b = find(composeOf(input(o)).tree, "n-compose-send")[0] as El;
    assert.deepEqual([b.props["aria-disabled"], b.props.title, b.props.disabled], ["true", title, undefined], JSON.stringify(o));
  }
  // 知らせ（role=alert）は箱の前、字数は箱の後ろ。aria-live は付けない
  const full = composeOf(input({ draft: chars(1850), note: "送れませんでした。サーバーにつながりません" })).tree;
  assert.deepEqual(kidsOf(find(full, "n-compose-in")[0] as El), ["n-compose-note", "n-compose-box", "n-compose-count n-num"]);
  const note = find(full, "n-compose-note")[0] as El;
  assert.deepEqual([note.type, note.props.role, textOf(note)], ["p", "alert", "送れませんでした。サーバーにつながりません"]);
  const count = find(full, "n-compose-count")[0] as El;
  assert.deepEqual([count.type, textOf(count), count.props["aria-live"]], ["p", "1,850 / 1,900", undefined]);
  assert.deepEqual(walk(full).filter((e) => "aria-live" in e.props), []);
  // 超えたら n-compose-over も
  const over = find(composeOf(input({ draft: chars(1901) })).tree, "n-compose-count")[0] as El;
  assert.deepEqual(classOf(over), ["n-compose-count", "n-num", "n-compose-over"]);
  assert.equal(textOf(over), "1,901 / 1,900");
  // 今の殻への 1 行
  const old = composeOf(composeView({ view: ready({ id: "42", chan: "cc" }) })).tree;
  const oldRoot = old[0] as El;
  assert.deepEqual([classOf(oldRoot), kidsOf(oldRoot)], [["n-compose"], ["n-compose-old"]]);
  assert.equal(textOf(old), "このセッションへは、今までの画面から送れます。今までの画面で開く");
  const link = find(old, "n-compose-link")[0] as El;
  assert.deepEqual([link.type, link.props.href, textOf(link)], ["a", "/static/v3.html#/ch/42", "今までの画面で開く"]);
  assert.deepEqual(byType(old, "textarea"), []);
  // null・知らない形は描かない
  for (const view of [null, undefined, { kind: "x" }, 1]) assert.deepEqual(composeOf(view).tree, [], JSON.stringify(view));
});

test("n-compose: 打つ・鍵・押す は id を付けて口を呼ぶ", () => {
  const c = composeOf(input({ draft: "" }));
  const ta = byType(c.tree, "textarea")[0] as El;
  const btn = find(c.tree, "n-compose-send")[0] as El;
  const call = (e: El, name: string, event: unknown): void => (e.props[name] as (ev: unknown) => void)(event);
  // 打つ: 欄の今の字
  call(ta, "onInput", { currentTarget: { value: "書いた\n字" } });
  assert.deepEqual(c.calls, ["input 5 書いた\n字"]);
  // 鍵: 偽なら preventDefault を呼ばない
  let prevented = 0;
  const key = (o: Obj): Obj => ({ key: "Enter", shiftKey: false, ctrlKey: false, metaKey: false, isComposing: false, keyCode: 13, preventDefault: () => prevented++, ...o });
  call(ta, "onKeyDown", key({ shiftKey: true }));
  assert.equal(prevented, 0);
  assert.equal(c.calls.at(-1), `key 5 ${JSON.stringify({ key: "Enter", shift: true, ctrl: false, meta: false, composing: false })}`);
  // 変換中は isComposing か keyCode 229
  call(ta, "onKeyDown", key({ isComposing: true }));
  assert.equal(c.calls.at(-1), `key 5 ${JSON.stringify({ key: "Enter", shift: false, ctrl: false, meta: false, composing: true })}`);
  call(ta, "onKeyDown", key({ keyCode: 229, ctrlKey: true, metaKey: true }));
  assert.equal(c.calls.at(-1), `key 5 ${JSON.stringify({ key: "Enter", shift: false, ctrl: true, meta: true, composing: true })}`);
  assert.equal(prevented, 0);
  // 真なら preventDefault
  const t = composeOf(input({ draft: "はい" }), true);
  let stopped = 0;
  call(byType(t.tree, "textarea")[0] as El, "onKeyDown", key({ preventDefault: () => stopped++ }));
  assert.equal(stopped, 1);
  // 押す: aria-disabled でも on.send(id) は呼ぶ（押せるかは配線が決める）。mousedown で焦点を奪わない
  assert.equal(btn.props["aria-disabled"], "true");
  call(btn, "onClick", {});
  assert.equal(c.calls.at(-1), "send 5");
  let down = 0;
  call(btn, "onMouseDown", { preventDefault: () => down++ });
  assert.equal(down, 1);
  // 焦点の出入り
  call(ta, "onFocus", {});
  call(ta, "onBlur", {});
  assert.deepEqual(c.calls.slice(-2), ["focus", "blur"]);
  // 手が無くても投げない（focus・blur・key が無ければ呼ばない）
  const bare = expand(Compose({ view: input({ draft: "はい" }) }));
  const bta = byType(bare, "textarea")[0] as El;
  let bareStop = 0;
  call(bta, "onInput", { currentTarget: { value: "x" } });
  call(bta, "onKeyDown", key({ preventDefault: () => bareStop++ }));
  call(bta, "onFocus", {});
  call(bta, "onBlur", {});
  call(find(bare, "n-compose-send")[0] as El, "onClick", {});
  assert.equal(bareStop, 0);
  const half = expand(Compose({ view: input(), on: { input: () => undefined } }));
  call(byType(half, "textarea")[0] as El, "onFocus", {});
});
