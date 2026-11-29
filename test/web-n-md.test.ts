import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { parseCss, stripCssComments, stripJsComments } from "./helpers/css.ts";
import { find, one, textOf, type El, type Tree } from "./helpers/vnode.ts";

// 新しい入口の文の木を描く部品（src/web/static/n-md.js）と時刻の字（n-time.js）。docs/plan/web-ui-home.md §4.6 の N1a-3。
// 部品は import して呼び、要素の木にして見る（DOM は使わない）。木は n-text.js の parseBlocks の返す物か、壊れた形を直に書いた物
const STATIC_DIR = fileURLToPath(new URL("../src/web/static/", import.meta.url));
const read = (name: string): string => readFileSync(join(STATIC_DIR, name), "utf8");

type Md = { Md: (props: { blocks: unknown; names?: unknown }) => unknown };
type Zoned = { year: number; month: number; day: number; hour: number; minute: number; weekday: number; date: string };
type Time = {
  zoned: (at: unknown, zone?: unknown) => Zoned | null;
  hm: (at: unknown, zone?: unknown) => string;
  dayText: (at: unknown, zone?: unknown) => string;
  stamp: (at: unknown, now: unknown, zone?: unknown) => string;
};
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-n-text.test.ts と同じ）
const mdUrl = new URL("../src/web/static/n-md.js", import.meta.url).href;
const timeUrl = new URL("../src/web/static/n-time.js", import.meta.url).href;
const textUrl = new URL("../src/web/static/n-text.js", import.meta.url).href;
const { Md } = (await import(mdUrl)) as Md;
const nt = (await import(timeUrl)) as Time;
const { parseBlocks } = (await import(textUrl)) as { parseBlocks: (text: string) => unknown[] };

/** 本文を木にして描き、外側の div.n-md を返す */
const draw = (text: string, names: unknown = {}): El => one(Md({ blocks: parseBlocks(text), names }));
/** 要素の種類（タグ）の要素を全部（木の順） */
function tags(tree: Tree | Tree[], type: string): El[] {
  const list = Array.isArray(tree) ? tree : [tree];
  return list.flatMap((t) => (typeof t === "string" ? [] : [...(t.type === type ? [t] : []), ...tags(t.children, type)]));
}
/** 子の要素（字の子は除く） */
const kids = (el: El): El[] => el.children.filter((c): c is El => typeof c !== "string");
const FENCE = "```";

// ===== 読み込み・字の見張り =====
test("n-md・n-time: hook・html の字の口を使わず、n-time は今の時刻を読まない", () => {
  for (const name of ["n-md.js", "n-time.js"]) {
    const js = stripJsComments(read(name));
    assert.doesNotMatch(js, /\buse[A-Z]\w*\s*\(|dangerouslySetInnerHTML|innerHTML/, name);
  }
  const time = stripJsComments(read("n-time.js"));
  assert.doesNotMatch(time, /Date\.now|new Date\(\s*\)|performance/);
  assert.doesNotMatch(time, /\b(?:import|from)\b/);
});

test("n-md.css: @media の条件は (min-width: 1024px) だけ（n-shell.css の広い幅と同じ値）", () => {
  const css = read("n-md.css");
  assert.deepEqual([...new Set([...stripCssComments(css).matchAll(/@[a-z-]+[^{]*/g)].map((m) => m[0].trim()))], ["@media (min-width: 1024px)"]);
  assert.ok(parseCss(read("n-shell.css")).some((r) => r.at.includes("@media (min-width: 1024px)")));
  // 広い幅だけがふつうの表（狭い幅の行の積みは @media の外）
  const wide = parseCss(css).filter((r) => r.at.length > 0);
  assert.ok(wide.length > 0 && wide.every((r) => r.selectors.every((s) => s.startsWith(".n-md-t"))));
});

/** 規則の宣言（名前 → 値） */
function declsOf(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of body.split(";")) {
    const at = part.indexOf(":");
    if (at >= 0) out.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return out;
}
const WIDE = "@media (min-width: 1024px)";
/** そのセレクタを持つ規則の宣言（狭い幅 = @media の外・広い幅 = @media の中）。同じセレクタの規則が幾つ在っても重ねる */
function declsFor(selector: string, wide: boolean): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of parseCss(read("n-md.css"))) {
    if (r.selectors.includes(selector) && r.at.includes(WIDE) === wide) for (const [k, v] of declsOf(r.body)) out.set(k, v);
  }
  return out;
}

test("n-md.css: 改行・表の見出しの字・行の積み・見出しの行の隠し方・揃え・字下げ・箇条書きの印の宣言", () => {
  // 段落は改行を保つ
  assert.equal(declsFor(".n-md-p", false).get("white-space"), "pre-wrap");
  // 狭い幅のセルの前の字は、JS がセルに付ける属性から取る
  const content = declsFor(".n-md-t > tbody > tr > td::before", false).get("content") ?? "";
  const attr = /^attr\(([\w-]+)\)$/.exec(content)?.[1] ?? "";
  const [td] = tags(draw("| 名前 |\n|---|\n| a |"), "td");
  assert.ok(attr !== "" && Object.hasOwn(td?.props ?? {}, attr), content);
  assert.equal(td?.props[attr], "名前");
  // 狭い幅は行の積み（表・本体・行・セルが block）
  for (const sel of [".n-md-t", ".n-md-t > tbody", ".n-md-t > tbody > tr", ".n-md-t > tbody > tr > td"]) assert.equal(declsFor(sel, false).get("display"), "block", sel);
  // 隠す見出しの行は表の囲みの中に置く
  assert.equal(declsFor(".n-md-tw", false).get("position"), "relative");
  // 見出しの行を隠すのは本体の行が在る時だけ（見出しの行だけの表は隠さない）
  const hidden = parseCss(read("n-md.css")).filter((r) => r.at.length === 0 && /position: absolute/.test(r.body));
  assert.deepEqual(hidden.map((r) => r.selectors), [[".n-md-t > thead:not(:only-child)"]]);
  assert.equal(declsFor(".n-md-t > thead:not(:only-child)", false).get("clip"), "rect(0 0 0 0)");
  assert.equal(declsFor(".n-md-t > thead:not(:only-child)", true).get("position"), "static");
  // 見出しのセルの面は @media の外（見出しの行だけの表は、狭い幅でも見出しのセルが面で見える）
  assert.equal(declsFor(".n-md-t th", false).get("background"), "var(--surface)");
  // 揃えは広い幅だけ（行の積みでは全部左）
  const aligned = parseCss(read("n-md.css")).filter((r) => r.selectors.some((s) => /\.n-md-[cr]\b/.test(s)));
  assert.deepEqual(aligned.map((r) => [r.at, r.selectors, declsOf(r.body).get("text-align")]), [
    [[WIDE], [".n-md-t .n-md-c"], "center"],
    [[WIDE], [".n-md-t .n-md-r"], "right"],
  ]);
  // 箇条書きの字下げはトークン（入れ子も同じクラスなので同じ値）
  for (const sel of [".n-md-ul", ".n-md-ol"]) assert.equal(declsFor(sel, false).get("padding-inline-start"), "var(--s5)", sel);
  // 箇条書きの印は置き場によらず 1 段目が黒丸・入れ子が白丸（会話の行の ol の中でも同じ）。番号付きは既定のまま
  assert.equal(declsFor(".n-md-ul", false).get("list-style-type"), "disc");
  assert.equal(declsFor(".n-md-ul .n-md-ul", false).get("list-style-type"), "circle");
  assert.equal(declsFor(".n-md-ol", false).get("list-style-type"), undefined);
});

// ===== n-md =====
test("n-md: 段落・見出し・コードは決まったタグとクラスで出る", () => {
  const root = draw(`段落の 1 行目\n2 行目\n\n## 見出し\n\n${FENCE}\n**x** https://example.com/a <#5> \`y\`\n${FENCE}`, { "5": "集計" });
  assert.equal(root.type, "div");
  assert.equal(root.props.class, "n-md");
  const [p, h, pre] = kids(root);
  assert.deepEqual([p?.type, p?.props.class], ["p", "n-md-p"]);
  assert.equal(textOf(p as El), "段落の 1 行目\n2 行目");
  assert.deepEqual([h?.type, h?.props.class], ["h3", "n-md-h"]);
  assert.equal(textOf(h as El), "見出し");
  assert.deepEqual([pre?.type, pre?.props.class, pre?.props.tabindex], ["pre", "n-md-pre", "0"]);
  // コードの中は解釈しない（字の子 1 つだけ。太字・リンク・札・行の中のコードにしない）
  const [code] = kids(pre as El);
  assert.equal(code?.type, "code");
  assert.deepEqual(code?.children, ["**x** https://example.com/a <#5> `y`"]);
  assert.equal(kids(root).length, 3);
});

test("n-md: 箇条書きは入れ子 1 段、番号は start を持つ", () => {
  const root = draw("- a\n  - a1\n  - a2\n- b\n\n3. c\n4. d\n\n1. e\n  1. e1");
  const [ul, ol3, ol1] = kids(root);
  assert.deepEqual([ul?.type, ul?.props.class], ["ul", "n-md-ul"]);
  assert.equal(kids(ul as El).length, 2);
  const inner = kids(kids(ul as El)[0] as El);
  assert.deepEqual(inner.map((e) => [e.type, e.props.class]), [["ul", "n-md-ul"]]);
  assert.deepEqual(kids(inner[0] as El).map(textOf), ["a1", "a2"]);
  assert.deepEqual([ol3?.type, ol3?.props.class, ol3?.props.start], ["ol", "n-md-ol", 3]);
  assert.deepEqual(kids(ol3 as El).map(textOf), ["c", "d"]);
  // 1 から始まる番号も数をそのまま渡す（start を外すと、同じ位置の ol を描き直した時に番号が崩れる）。入れ子の番号も同じ形
  assert.deepEqual([ol1?.type, ol1?.props.start], ["ol", 1]);
  const nested = kids(kids(ol1 as El)[0] as El);
  assert.deepEqual(nested.map((e) => [e.type, e.props.class, e.props.start]), [["ol", "n-md-ol", 1]]);
  // 入れ子の中の入れ子（木が返さない形）は描かない
  const deep = one(Md({ blocks: [{ type: "list", ordered: false, start: 1, items: [{ text: "x", children: { ordered: false, start: 1, items: [{ text: "y", children: { ordered: false, start: 1, items: [{ text: "z" }] } }] } }] }] }));
  assert.equal(tags(deep, "ul").length, 2);
  assert.equal(textOf(deep), "xy");
});

test("n-md: 引用は中のブロックを同じ形で描く", () => {
  const root = draw("> 引用の段落\n> - x\n> - y\n\nあと");
  const [q, after] = kids(root);
  assert.deepEqual([q?.type, q?.props.class], ["blockquote", "n-md-q"]);
  assert.deepEqual(kids(q as El).map((e) => [e.type, e.props.class]), [["p", "n-md-p"], ["ul", "n-md-ul"]]);
  assert.equal(textOf(q as El), "引用の段落xy");
  assert.deepEqual([after?.type, textOf(after as El)], ["p", "あと"]);
  // 引用の中の引用（木が返さない形）は描かない
  const nested = one(Md({ blocks: [{ type: "quote", blocks: [{ type: "paragraph", text: "外" }, { type: "quote", blocks: [{ type: "paragraph", text: "中" }] }] }] }));
  assert.equal(tags(nested, "blockquote").length, 1);
  assert.equal(textOf(nested), "外");
});

test("n-md: 表は見出しのセルに scope、中のセルに見出しの字を持つ", () => {
  const root = draw("| 名前 | **数** | 中 <#5> | 左 |\n|---|--:|:-:|:--|\n| a | 1 | https://example.com/t | l |\n| b |", { "5": "集計" });
  const [tw] = kids(root);
  assert.deepEqual([tw?.type, tw?.props.class], ["div", "n-md-tw"]);
  const [t] = kids(tw as El);
  assert.deepEqual([t?.type, t?.props.class], ["table", "n-md-t"]);
  assert.deepEqual(kids(t as El).map((e) => e.type), ["thead", "tbody"]);
  const ths = tags(t as El, "th");
  assert.deepEqual(ths.map((e) => e.props.scope), ["col", "col", "col", "col"]);
  // 揃えのクラスは center・right だけ（left と揃えなしは付けない）
  assert.deepEqual(ths.map((e) => e.props.class), [undefined, "n-md-r", "n-md-c", undefined]);
  assert.deepEqual(ths.map(textOf), ["名前", "数", "中 「集計」", "左"]);
  const rows = tags(tags(t as El, "tbody")[0] as El, "tr");
  assert.equal(rows.length, 2);
  // 列の数は行ごとに同じ（足りない行は空のセル）
  for (const tr of rows) {
    const tds = kids(tr);
    assert.deepEqual(tds.map((e) => e.type), ["td", "td", "td", "td"]);
    // 見出しの字は描いた時の字（太字の記法を除き、札は題に替える）
    assert.deepEqual(tds.map((e) => e.props["data-l"]), ["名前", "数", "中 「集計」", "左"]);
    assert.deepEqual(tds.map((e) => e.props.class), [undefined, "n-md-r", "n-md-c", undefined]);
  }
  assert.deepEqual(kids(rows[0] as El).map(textOf), ["a", "1", "https://example.com/t", "l"]);
  assert.deepEqual(kids(rows[1] as El).map(textOf), ["b", "", "", ""]);
  assert.equal(tags(rows[0] as El, "a")[0]?.props.href, "https://example.com/t");
  // 見出しのセルの中の太字・リンクも strong・a として出る
  const marked = draw("| **太** | https://example.com/h |\n|---|---|\n| x | y |");
  const [th1, th2] = tags(marked, "th");
  assert.deepEqual(kids(th1 as El).map((e) => [e.type, textOf(e)]), [["strong", "太"]]);
  assert.deepEqual(kids(th2 as El).map((e) => [e.type, e.props.class, e.props.href]), [["a", "n-md-a", "https://example.com/h"]]);
  // 本体の行が無い表は tbody を出さない
  const bare = draw("| a | b |\n|---|---|");
  assert.deepEqual(kids(tags(bare, "table")[0] as El).map((e) => e.type), ["thead"]);
});

test("n-md: リンクは新しい窓で開き、rel を持つ", () => {
  const root = draw("見て https://example.com/a と **太字 https://example.com/b 終わり**\n\n- https://example.com/c\n\n## https://example.com/d");
  const links = tags(root, "a");
  assert.deepEqual(links.map((a) => a.props.href), ["https://example.com/a", "https://example.com/b", "https://example.com/c", "https://example.com/d"]);
  for (const a of links) {
    assert.equal(a.props.class, "n-md-a");
    assert.equal(a.props.target, "_blank");
    assert.equal(a.props.rel, "noopener noreferrer");
    assert.deepEqual(a.children, [a.props.href]);
  }
  // 太字の中の URL も同じリンク（太字の中に a）
  const [strong] = tags(root, "strong");
  assert.deepEqual(strong?.children.map((c) => (typeof c === "string" ? c : c.type)), ["太字 ", "a", " 終わり"]);
  // 行の中のコードは code.n-md-c1 で、中の URL はリンクにしない
  const coded = draw("`https://example.com/e` と <#5>");
  assert.deepEqual(tags(coded, "code").map((c) => [c.props.class, c.children]), [["n-md-c1", ["https://example.com/e"]]]);
  assert.equal(tags(coded, "a").length, 0);
  // http(s) でない字はリンクにしない
  assert.equal(tags(draw("javascript:alert(1) と ftp://example.com/f"), "a").length, 0);
});

test("n-md: 札の字は題に替え、引けなければ元の字", () => {
  const body = "前 <#5> 後";
  assert.equal(textOf(draw(body, { "5": "集計" })), "前 「集計」 後");
  assert.equal(textOf(draw(body, {})), "前 <#5> 後");
  assert.equal(textOf(draw(body, { "6": "別" })), "前 <#5> 後");
  // names が無い・null・題が空文字・文字列でない、でも投げず元の字
  for (const names of [null, undefined, "x", { "5": "" }, { "5": 3 }, { "5": null }]) {
    assert.equal(textOf(one(Md({ blocks: parseBlocks(body), names }))), "前 <#5> 後", JSON.stringify(names));
  }
  // 箇条書きの項目・入れ子の項目・引用の中・見出し・表の中のセルにも届く
  const deep = draw("- <#5>\n  - <#5>\n\n> <#5>\n\n## <#5>\n\n| a |\n|---|\n| <#5> |", { "5": "集計" });
  const [outer, inner] = tags(deep, "li");
  assert.equal(outer?.children[0], "「集計」");
  assert.equal(textOf(inner as El), "「集計」");
  assert.equal(textOf(tags(deep, "blockquote")[0] as El), "「集計」");
  assert.equal(textOf(tags(deep, "h3")[0] as El), "「集計」");
  assert.equal(textOf(tags(deep, "td")[0] as El), "「集計」");
  assert.equal(textOf(deep).includes("<#5>"), false);
  // 札は押せない字（リンクにしない）。太字の中の <#5> は札にしない（木の決まり）
  assert.equal(tags(draw(body, { "5": "集計" }), "a").length, 0);
  assert.equal(textOf(draw("**<#5>**", { "5": "集計" })), "<#5>");
});

test("n-md: 壊れた木でも投げない", () => {
  const empty = (blocks: unknown): void => {
    const root = one(Md({ blocks, names: {} }));
    assert.equal(root.props.class, "n-md");
    assert.deepEqual(root.children, [], JSON.stringify(blocks));
  };
  for (const blocks of [null, undefined, "本文", 3, {}, [{ type: "x" }], [null, 3, "s", [], { text: "型なし" }]]) empty(blocks);
  for (const blocks of [[{ type: "list" }], [{ type: "list", items: "x" }], [{ type: "quote" }], [{ type: "quote", blocks: "x" }], [{ type: "table" }], [{ type: "table", head: [] }], [{ type: "table", head: "ab" }]]) empty(blocks);
  // 項目が壊れていればその項目だけ落とす
  const li = one(Md({ blocks: [{ type: "list", ordered: false, items: [null, 3, { text: "a" }, { text: 5 }] }] }));
  assert.deepEqual(tags(li, "li").map(textOf), ["a", ""]);
  // 番号の start が整数でなければ属性なし（0 は整数なのでそのまま）
  for (const [start, want] of [[Number.NaN, undefined], [1.5, undefined], ["3", undefined], [null, undefined], [0, 0], [1, 1]] as const) {
    const ol = one(Md({ blocks: [{ type: "list", ordered: true, start, items: [{ text: "a" }] }] }));
    assert.equal(kids(ol)[0]?.props.start, want, String(start));
  }
  // 字が文字列でない段落・見出し・コードは空の段（投げない）
  const odd = one(Md({ blocks: [{ type: "paragraph", text: null }, { type: "heading" }, { type: "code", text: 7 }] }));
  assert.deepEqual(kids(odd).map((e) => [e.type, textOf(e)]), [["p", ""], ["h3", ""], ["pre", ""]]);
  // 表の揃え・行が壊れていても見出しの数で描く（行でない物は落とす）
  const t = one(Md({ blocks: [{ type: "table", head: ["a", "b"], align: "x", rows: [null, ["1"], "r"] }] }));
  assert.deepEqual(tags(t, "th").map((e) => e.props.class), [undefined, undefined]);
  assert.deepEqual(tags(t, "tr").slice(1).map((tr) => kids(tr).map(textOf)), [["1", ""]]);
  // 揃えに知らない字・継いだ名前が来ても付けない
  const t2 = one(Md({ blocks: [{ type: "table", head: ["a", "b", "c"], align: ["toString", "middle", "right"], rows: [] }] }));
  assert.deepEqual(tags(t2, "th").map((e) => e.props.class), [undefined, undefined, "n-md-r"]);
});

test("n-md: n-text.js の木をそのまま描ける", () => {
  const body = [
    "# 大見出し",
    "最初の段落 **太い字** と `行の中` と https://example.com/z と <#5> と <#7>",
    "",
    "- 一つ目",
    "  - 入れ子",
    "- 二つ目",
    "",
    "5. 五番",
    "6. 六番",
    "",
    FENCE,
    "const a = 1;",
    FENCE,
    "",
    "> 引用の字",
    "> 1. 引用の番号",
    "",
    "| 列 A | 列 B |",
    "|:--|--:|",
    "| セル 1 | セル 2 |",
  ].join("\n");
  const root = draw(body, { "5": "集計" });
  const text = textOf(root);
  for (const part of ["大見出し", "最初の段落 ", "太い字", "行の中", "https://example.com/z", "「集計」", "<#7>", "一つ目", "入れ子", "二つ目", "五番", "六番", "const a = 1;", "引用の字", "引用の番号", "列 A", "列 B", "セル 1", "セル 2"]) {
    assert.ok(text.includes(part), part);
  }
  // 記法の字は残らない（コードの中のほか）
  for (const mark of ["# ", "**", "`", "> ", "|", ":--", "<#5>"]) assert.equal(text.includes(mark), false, mark);
  assert.deepEqual(kids(root).map((e) => e.type), ["h3", "p", "ul", "ol", "pre", "blockquote", "div"]);
  assert.equal(find(root, "n-md-ol")[0]?.props.start, 5);
});

// ===== n-time =====
test("n-time: 同じ時刻を、タイムゾーンごとの字にする", () => {
  const at = "2026-11-28T15:30:00Z";
  assert.deepEqual(nt.zoned(at, "Asia/Tokyo"), { year: 2026, month: 11, day: 29, hour: 0, minute: 30, weekday: 0, date: "2026-11-29" });
  assert.deepEqual(nt.zoned(at, "UTC"), { year: 2026, month: 11, day: 28, hour: 15, minute: 30, weekday: 6, date: "2026-11-28" });
  assert.equal(nt.hm(at, "Asia/Tokyo"), "00:30");
  assert.equal(nt.hm(at, "UTC"), "15:30");
  assert.equal(nt.hm("2026-11-28T00:05:00Z", "UTC"), "00:05");
  assert.equal(nt.dayText(at, "Asia/Tokyo"), "11/29(日)");
  assert.equal(nt.dayText(at, "UTC"), "11/28(土)");
  // Date とミリ秒の数も読む
  assert.equal(nt.hm(new Date(at), "Asia/Tokyo"), "00:30");
  assert.equal(nt.hm(Date.parse(at), "UTC"), "15:30");
  // 無効な名前・空・文字列でない名前はブラウザの既定（投げない）
  const local = nt.zoned(at, "");
  assert.ok(local !== null);
  for (const zone of ["Not/A_Zone", "", undefined, null, 9]) {
    assert.deepEqual(nt.zoned(at, zone), local, String(zone));
    assert.equal(nt.hm(at, zone), nt.hm(at), String(zone));
  }
  // 読めない時刻
  for (const bad of ["x", "", null, undefined, Number.NaN, {}, [], true, new Date(Number.NaN)]) {
    assert.equal(nt.zoned(bad, "UTC"), null, String(bad));
    assert.equal(nt.hm(bad, "UTC"), "", String(bad));
    assert.equal(nt.dayText(bad, "UTC"), "", String(bad));
    assert.equal(nt.stamp(bad, at, "UTC"), "", String(bad));
  }
});

test("n-time: stamp は同じ日なら時分だけ、違う日は日付も", () => {
  const tz = "Asia/Tokyo";
  // 11/28 23:59 と 11/29 0:00（東京）は違う日
  assert.equal(nt.stamp("2026-11-28T14:59:00Z", "2026-11-28T15:00:00Z", tz), "11/28(土) 23:59");
  // 11/29 0:00 と 11/29 23:59 は同じ日
  assert.equal(nt.stamp("2026-11-28T15:00:00Z", "2026-11-29T14:59:00Z", tz), "00:00");
  // 同じ 2 つの時刻も UTC では同じ日
  assert.equal(nt.stamp("2026-11-28T14:59:00Z", "2026-11-28T15:00:00Z", "UTC"), "14:59");
  assert.equal(nt.stamp("2026-11-27T05:05:00Z", "2026-11-29T03:00:00Z", tz), "11/27(金) 14:05");
  // now が読めなければ日付も付ける
  assert.equal(nt.stamp("2026-11-27T05:05:00Z", "x", tz), "11/27(金) 14:05");
  assert.equal(nt.stamp(new Date("2026-11-27T05:05:00Z"), new Date("2026-11-27T10:00:00Z"), tz), "14:05");
  // 日の数が同じで月が違う・年が違う組は違う日
  assert.equal(nt.stamp("2026-10-29T03:00:00Z", "2026-11-29T03:00:00Z", tz), "10/29(木) 12:00");
  assert.equal(nt.stamp("2025-11-29T03:00:00Z", "2026-11-29T03:00:00Z", tz), "11/29(土) 12:00");
});

test("n-time: 月・日が 1 桁の時の字", () => {
  const at = "2026-03-05T09:07:00Z";
  assert.equal(nt.zoned(at, "UTC")?.date, "2026-03-05");
  assert.equal(nt.dayText(at, "UTC"), "3/5(木)");
  assert.equal(nt.hm(at, "UTC"), "09:07");
  assert.equal(nt.stamp(at, "2026-03-05T20:00:00Z", "UTC"), "09:07");
  assert.equal(nt.stamp(at, "2026-03-06T00:00:00Z", "UTC"), "3/5(木) 09:07");
});
