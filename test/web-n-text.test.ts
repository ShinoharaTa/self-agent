import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import vm from "node:vm";

// 新しい入口の文の解釈（src/web/static/n-text.js。docs/plan/web-ui-home.md §4.4 の P2b）。DOM は使わず木だけを見る。
// 決めた答えを直に書いた検査（場合の表）と、「古い … と同じ」（今の c-talk.js・shell.js と同じ入力で同じ答え）の検査。後者は古いファイルを消す段（Z）で消す
const STATIC_DIR = fileURLToPath(new URL("../src/web/static/", import.meta.url));
const read = (name: string): string => readFileSync(join(STATIC_DIR, name), "utf8");

type Inline = { type: string; text: string; id?: string };
type Text = {
  REF_MAX: number;
  TABLE_MAX_COLS: number;
  parseBlocks(text: unknown): unknown[];
  parseInline(text: string): Inline[];
  splitLinks(text: string): Inline[];
  refIds(text: unknown, max?: number): string[];
};
// 素の JS で型が無いので、URL を変数にして型の解決を避ける（test/web-render-text.test.ts と同じ）
const textUrl = new URL("../src/web/static/n-text.js", import.meta.url).href;
const nt = (await import(textUrl)) as Text;
const json = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

// ===== 木の形 =====
const P = (text: string): unknown => ({ type: "paragraph", text });
const H = (text: string): unknown => ({ type: "heading", text });
const C = (text: string): unknown => ({ type: "code", text });
const Q = (...blocks: unknown[]): unknown => ({ type: "quote", blocks });
const T = (head: string[], align: (string | null)[], rows: string[][]): unknown => ({ type: "table", head, align, rows });
const L = (...texts: string[]): unknown => ({ type: "list", ordered: false, start: 1, items: texts.map((text) => ({ text, children: null })) });
const FENCE = "```";

// ===== 読み込み・字の見張り =====
test("n-text: 画面の物・時計・タイマー・保存・通信の字が無い（コメントも見る）", () => {
  const text = read("n-text.js");
  for (const re of [
    /\bdocument\b/,
    /\bwindow\b/,
    /\bSA\b/,
    /Date\.now/,
    /new Date\(\s*\)/,
    /\bsetTimeout\b/,
    /\bsetInterval\b/,
    /\bclearTimeout\b/,
    /\blocalStorage\b/,
    /\bnavigator\b/,
    /\blocation\b/,
    /\bfetch\b/,
    /Math\.random/,
  ]) {
    assert.doesNotMatch(text, re);
  }
});

test("n-text: import が無く、export は名前付きだけで、頭の階層で関数を呼ばない", () => {
  const text = read("n-text.js");
  assert.deepEqual([...text.matchAll(/from "([^"]+)"/g)].map((m) => m[1]), []);
  assert.doesNotMatch(text, /^\s*import\b/m);
  assert.doesNotMatch(text, /\bimport\(/);
  assert.doesNotMatch(text, /export default/);
  // 頭の階層の行は コメント・export・const・function・閉じ括弧 だけ（読み込んだだけで何も起きない）
  for (const line of text.split("\n")) {
    if (line === "" || line.startsWith(" ")) continue;
    assert.match(line, /^(\/\/|\/\*\*|export (const|function) |const |function |\}|\);)/, line);
  }
  assert.deepEqual(Object.keys(nt).sort(), ["REF_MAX", "TABLE_MAX_COLS", "parseBlocks", "parseInline", "refIds", "splitLinks"]);
  assert.equal(nt.REF_MAX, 5);
  assert.equal(nt.TABLE_MAX_COLS, 20);
});

test("n-text: html の字を組み立てない（< で始まる文字列を書かず、木の中の字は全部入力の一部）", () => {
  assert.doesNotMatch(read("n-text.js"), /["'`]</);
  for (const input of [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "> <b>x</b>\n\n| <i>a</i> | b |\n|---|---|\n| <u>1</u> | 2 |",
    "- <a href=x>y</a>\n\n" + FENCE + "\n<p>\n" + FENCE,
  ]) {
    const strings: string[] = [];
    const walk = (v: unknown): void => {
      if (typeof v === "string") strings.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk(nt.parseBlocks(input));
    for (const s of strings) if (s !== "paragraph" && s !== "quote" && s !== "table" && s !== "list" && s !== "code") assert.ok(input.includes(s), s);
  }
});

// ===== §3.7 の場合の表: 引用（1〜9） =====
const QUOTE_CASES: Array<[string, string, unknown[]]> = [
  ["1", "> a", [Q(P("a"))]],
  ["2", "> a\n> b\n\n後", [Q(P("a\nb")), P("後")]],
  ["3", "前\n> a", [P("前"), Q(P("a"))]],
  ["3 の続き: 前の箇条書きも閉じる", "- x\n> a", [L("x"), Q(P("a"))]],
  ["3 の続き: 引用でない行で終わる", "> a\nb", [Q(P("a")), P("b")]],
  ["4: 空白なし", ">a", [Q(P("a"))]],
  ["4: 頭に空白 3 つ", "   > a", [Q(P("a"))]],
  ["4 の続き: 頭に空白 4 つは引用にしない", "    > a", [P("    > a")]],
  ["4 の続き: 外す空白は 1 つだけ", ">  a", [Q(P(" a"))]],
  ["4 の続き: タブも空白 1 つとして外す", ">\ta", [Q(P("a"))]],
  ["5", "> - x\n> - y", [Q(L("x", "y"))]],
  ["6", "> " + FENCE + "\n> code\n> " + FENCE, [Q(C("code"))]],
  ["6 の続き: 中の見出しと表も効く", "> # 題\n> | a |\n> |---|\n> | 1 |", [Q(H("題"), T(["a"], [null], [["1"]]))]],
  ["7", "> > 深い", [Q(P("> 深い"))]],
  ["8", ">", [P(">")]],
  ["8 の続き: > だけの行が続いても段落", ">\n>", [P(">\n>")]],
  ["8 の続き: 段落の行として前の段落に続く", "前\n>", [P("前\n>")]],
  ["8 の続き: 前の箇条書きは閉じる", "- x\n>", [L("x"), P(">")]],
  ["8 の続き: 空の引用の行の後に中身があれば引用", ">\n> a", [Q(P("a"))]],
  ["9", FENCE + "\n> a\n" + FENCE, [C("> a")]],
  ["レビューの後の 4: 引用の中の > だけの行は段落を分ける", "> a\n>\n> b", [Q(P("a"), P("b"))]],
  ["レビューの後の 10: 頭のタブ", "\t> a", [Q(P("a"))]],
  ["レビューの後の 10: > の直後の全角の空白は外さない", ">\u3000a", [Q(P("\u3000a"))]],
  ["レビューの後の 10: 中身の末尾の空白は残す", "> a  ", [Q(P("a  "))]],
  ["レビューの後の 10: 前後に空白のある > だけの行は段落", " > ", [P(" > ")]],
];
test("n-text: §3.7 の場合の表 1〜9（引用）", () => {
  for (const [name, input, want] of QUOTE_CASES) assert.deepEqual(json(nt.parseBlocks(input)), want, name);
});

// ===== §3.7 の場合の表: 表（10〜21） =====
const TABLE_CASES: Array<[string, string, unknown[]]> = [
  ["10", "| a | b |\n|---|---|", [T(["a", "b"], [null, null], [])]],
  ["11", "| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |", [T(["a", "b"], [null, null], [["1", "2"], ["3", "4"]])]],
  ["12", "a | b\n--- | ---\n1 | 2", [T(["a", "b"], [null, null], [["1", "2"]])]],
  ["13", "| a | b | c | d |\n|:--|:-:|--:|---|", [T(["a", "b", "c", "d"], ["left", "center", "right", null], [])]],
  ["13 の続き: - が 1 つでも区切り", "| a | b | c |\n|:-|-:|-|", [T(["a", "b", "c"], ["left", "right", null], [])]],
  ["14", "| a | b |\n|---|---|---|", [P("| a | b |\n|---|---|---|")]],
  ["15", "| a |\n---", [P("| a |\n---")]],
  ["15 の続き: 見出しの行に逆斜線の付かない縦棒が無い", "a \\| b\n|---|", [P("a \\| b\n|---|")]],
  ["15 の続き: 区切りのセルに - と : 以外の字", "| a | b |\n| x | - |", [P("| a | b |\n| x | - |")]],
  ["15 の続き: 区切りのセルに - が無い", "| a |\n|::|", [P("| a |\n|::|")]],
  ["15 の続き: 区切りのセルの頭に字", "| a |\n|x-|", [P("| a |\n|x-|")]],
  ["15 の続き: 区切りのセルの末尾に字", "| a |\n|-x|", [P("| a |\n|-x|")]],
  ["15 の続き: 次の行が無い", "| a |", [P("| a |")]],
  ["16", "| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |", [T(["a", "b"], [null, null], [["1", ""], ["1", "2"]])]],
  ["17", "| a \\| b | c |\n|---|---|\n| 1 \\| 2 | 3 |", [T(["a | b", "c"], [null, null], [["1 | 2", "3"]])]],
  ["17 の続き: 末尾の逆斜線の付いた縦棒は外さない", "| a | b \\|\n|---|---|", [T(["a", "b |"], [null, null], [])]],
  ["17 の続き: 頭の縦棒は 1 つだけ外す", "|| a |\n|---|---|", [T(["", "a"], [null, null], [])]],
  ["17 の続き: 末尾の縦棒は 1 つだけ外す", "| a ||\n|---|---|", [T(["a", ""], [null, null], [])]],
  ["17 の続き: 行の前後の空白を外してから縦棒を外す", "  | a | b |  \n|---|---|", [T(["a", "b"], [null, null], [])]],
  ["18", "説明:\n| a | b |\n|---|---|\n| 1 | 2 |\n後", [P("説明:"), T(["a", "b"], [null, null], [["1", "2"]]), P("後")]],
  ["18 の続き: 前の箇条書きも閉じる", "- x\n| a |\n|---|", [L("x"), T(["a"], [null], [])]],
  ["18 の続き: 本体は逆斜線の付かない縦棒の無い行で終わる", "| a |\n|---|\n| 1 |\nb \\| c", [T(["a"], [null], [["1"]]), P("b \\| c")]],
  ["18 の続き: 本体は空の行で終わる", "| a |\n|---|\n| 1 |\n\n| 2 |", [T(["a"], [null], [["1"]]), P("| 2 |")]],
  ["18 の続き: 本体はフェンスの始まりで終わる", "| a |\n|---|\n" + FENCE + "|\ncode\n" + FENCE, [T(["a"], [null], []), C("code")]],
  ["19", "- a | b\n|---|---|", [L("a | b"), P("|---|---|")]],
  ["19 の続き: 見出しの行は表の始まりにしない", "# a | b\n|---|---|", [H("a | b"), P("|---|---|")]],
  ["19 の続き: 引用の行は表の始まりにしない", "> a | b\n|---|---|", [Q(P("a | b")), P("|---|---|")]],
  ["20", FENCE + "\n| a | b |\n|---|---|\n" + FENCE, [C("| a | b |\n|---|---|")]],
  ["20 の続き: フェンスの始まりの行は表の見出しにしない", FENCE + "|\n|---|", [C("|---|")]],
  ["レビューの後の C: 本体は箇条書きの形の行で終わる", "| a | b |\n|---|---|\n- x | y", [T(["a", "b"], [null, null], []), L("x | y")]],
  ["レビューの後の C: 本体は見出しの形の行で終わる", "| a |\n|---|\n| 1 |\n# h | x", [T(["a"], [null], [["1"]]), H("h | x")]],
  ["レビューの後の C: 本体は引用の形の行で終わる", "| a |\n|---|\n> q | r", [T(["a"], [null], []), Q(P("q | r"))]],
  ["レビューの後の C: 区切りの行が箇条書きの形でも表（今の答えを留める）", "a | b\n- | -", [T(["a", "b"], [null, null], [])]],
  ["レビューの後の 2: 区切りの - が長い", "| a |\n|----------|", [T(["a"], [null], [])]],
  ["レビューの後の 2: 区切りの - が長い（2 列）", "| a | b |\n|------|------|", [T(["a", "b"], [null, null], [])]],
  ["レビューの後の 3: 見出しの方がセルが多い", "| a | b | c |\n|---|---|", [P("| a | b | c |\n|---|---|")]],
  ["レビューの後の 3: 区切りの方がセルが多い", "| a |\n|---|---|", [P("| a |\n|---|---|")]],
  ["レビューの後の 5: 本体 3 行", "| a |\n|---|\n| 1 |\n| 2 |\n| 3 |", [T(["a"], [null], [["1"], ["2"], ["3"]])]],
  ["レビューの後の 6: \\| の戻しが複数", "| a \\| b \\| c |\n|---|", [T(["a | b | c"], [null], [])]],
  ["レビューの後の 7: 区切りのセル ::-", "| a |\n|::-|", [P("| a |\n|::-|")]],
  ["レビューの後の 7: 区切りのセル - -", "| a |\n|- -|", [P("| a |\n|- -|")]],
  ["レビューの後の 7: 区切りのセル ===", "| a |\n|===|", [P("| a |\n|===|")]],
  ["レビューの後の 11: 全部が空のセルの本体の行", "| a |\n|---|\n| |", [T(["a"], [null], [[""]])]],
  ["レビューの後の 12: インラインコードの中の縦棒でも分ける", "| `x | y` | 2 |\n|---|---|---|", [T(["`x", "y`", "2"], [null, null, null], [])]],
  ["レビューの後の 12: 逆斜線 2 つ + 縦棒は、後ろの逆斜線と縦棒を戻す（今の答えを留める）", "| a \\\\| b |\n|---|", [T(["a \\| b"], [null], [])]],
  ["改行が \\r\\n・\\r でも同じ（引用の中の行も直す）", "> a\r\n> b\r| x |\r\n|---|\r\n| 1 |", [Q(P("a\nb")), T(["x"], [null], [["1"]])]],
];
test("n-text: §3.7 の場合の表 10〜20（表）", () => {
  for (const [name, input, want] of TABLE_CASES) assert.deepEqual(json(nt.parseBlocks(input)), want, name);
});

test("n-text: §3.7 の 21 セルの中の太字・リンクは文字列のままで、parseInline に掛けると太字・リンクになる", () => {
  const blocks = json(nt.parseBlocks("| **太** | [x](https://a.example/y) |\n|---|---|\n| `c` | https://b.example/ |"));
  assert.deepEqual(blocks, [T(["**太**", "[x](https://a.example/y)"], [null, null], [["`c`", "https://b.example/"]])]);
  assert.deepEqual(json(nt.parseInline("**太**")), [{ type: "strong", text: "太" }]);
  assert.deepEqual(json(nt.parseInline("[x](https://a.example/y)")), [
    { type: "text", text: "[x](" },
    { type: "link", text: "https://a.example/y)" },
  ]);
  assert.deepEqual(json(nt.parseInline("`c`")), [{ type: "code", text: "c" }]);
});

// ===== §3.7 の場合の表: 札（22〜26） =====
test("n-text: §3.7 の 22〜24 parseInline の札", () => {
  // 22
  assert.deepEqual(json(nt.parseInline("見て <#12> と <#3>")), [
    { type: "text", text: "見て " },
    { type: "ref", id: "12", text: "<#12>" },
    { type: "text", text: " と " },
    { type: "ref", id: "3", text: "<#3>" },
  ]);
  // 23
  assert.deepEqual(json(nt.parseInline("<#012> <#0> <#a>")), [{ type: "text", text: "<#012> <#0> <#a>" }]);
  assert.deepEqual(json(nt.parseInline("<#12a> <#12")), [{ type: "text", text: "<#12a> <#12" }]);
  // 24
  assert.deepEqual(json(nt.parseInline("`<#12>`")), [{ type: "code", text: "<#12>" }]);
  assert.deepEqual(json(nt.parseInline("**<#12>**")), [{ type: "strong", text: "<#12>" }]);
  // 24 の続き: リンクは < の前で終わるので、URL の直後の札は札
  assert.deepEqual(json(nt.parseInline("https://a.example/x<#12>")), [
    { type: "link", text: "https://a.example/x" },
    { type: "ref", id: "12", text: "<#12>" },
  ]);
});

test("n-text: §3.7 の 25・26 refIds", () => {
  // 25
  assert.deepEqual(nt.refIds("a <#12> b <#012> <#12> <#3>"), ["12", "3"]);
  // 26
  const six = "<#1> <#2> <#3> <#4> <#5> <#6>";
  assert.deepEqual(nt.refIds(six), ["1", "2", "3", "4", "5"]);
  assert.deepEqual(nt.refIds(six, 2), ["1", "2"]);
  // 26 の続き: 同じ番号は数に入らない
  assert.deepEqual(nt.refIds("<#1> <#1> <#2> <#3>", 2), ["1", "2"]);
  // 文字列でない物・空は空
  assert.deepEqual(nt.refIds(null), []);
  assert.deepEqual(nt.refIds(undefined), []);
  assert.deepEqual(nt.refIds(""), []);
  assert.deepEqual(nt.refIds(123), []);
});

// ===== §3.7 の場合の表: 安全（27） =====
test("n-text: §3.7 の 27 HTML・危ない scheme は文字のまま（link は http:// と https:// だけ）", () => {
  for (const input of ["<script>alert(1)</script>", "[x](javascript:alert(1))", "<img src=x onerror=alert(1)>", "javascript:alert(1)", "[x](data:text/html,<b>x</b>)"]) {
    assert.deepEqual(json(nt.parseBlocks(input)), [P(input)], input);
    assert.deepEqual(json(nt.parseInline(input)), [{ type: "text", text: input }], input);
  }
  assert.deepEqual(json(nt.parseBlocks("> <script>x</script>")), [Q(P("<script>x</script>"))]);
  assert.deepEqual(json(nt.parseBlocks("| <img src=x onerror=y> |\n|---|")), [T(["<img src=x onerror=y>"], [null], [])]);
  assert.deepEqual(json(nt.parseInline("http://a.example/ ftp://b.example/")), [
    { type: "link", text: "http://a.example/" },
    { type: "text", text: " ftp://b.example/" },
  ]);
});

// ===== レビューの後の直し（A・B・D）と札の足し（1・8・9） =====
test("n-text: レビューの後の A: > だけの行がとても多くても落ちず、古い c-talk.js と同じ段落", () => {
  const input = ">\n".repeat(150000);
  let got: unknown;
  assert.doesNotThrow(() => {
    got = nt.parseBlocks(input);
  });
  assert.deepEqual(json(got), json(talk.parseBlocks(input)));
});

test("n-text: レビューの後の B: 表は 20 列まで。21 列は段落の行（古い c-talk.js と同じ）", () => {
  const tableOf = (n: number): string => {
    const cols = Array.from({ length: n }, (_, k) => "c" + k);
    return "| " + cols.join(" | ") + " |\n|" + "---|".repeat(n) + "\n| " + cols.join(" | ") + " |";
  };
  const twenty = Array.from({ length: 20 }, (_, k) => "c" + k);
  assert.deepEqual(json(nt.parseBlocks(tableOf(20))), [T(twenty, twenty.map(() => null), [twenty])]);
  assert.deepEqual(json(nt.parseBlocks(tableOf(21))), [P(tableOf(21))]);
  assert.deepEqual(json(nt.parseBlocks(tableOf(21))), json(talk.parseBlocks(tableOf(21))));
});

test("n-text: レビューの後の D: refIds の max が 1 以上の整数でなければ先頭 5 つ", () => {
  const six = "<#1> <#2> <#3> <#4> <#5> <#6>";
  for (const max of [0, -1, 1.5, "2", null]) assert.deepEqual(nt.refIds(six, max as number), ["1", "2", "3", "4", "5"], String(max));
  assert.deepEqual(nt.refIds(six, 1), ["1"]);
  assert.deepEqual(nt.refIds(six, 6), ["1", "2", "3", "4", "5", "6"]);
});

test("n-text: レビューの後の 1・8・9: 札の桁と頭の数字、refIds はコード・太字の中も拾う", () => {
  // 1: 長い番号（作り物）
  for (const id of ["10000000000000001", "100000000000000001", "1000000000000000001", "10000000000000000001", "123456789012345678901"]) {
    assert.deepEqual(json(nt.parseInline("<#" + id + ">")), [{ type: "ref", id, text: "<#" + id + ">" }], id);
    assert.deepEqual(nt.refIds("a <#" + id + "> b"), [id], id);
  }
  // 9
  assert.deepEqual(json(nt.parseInline("<#9>")), [{ type: "ref", id: "9", text: "<#9>" }]);
  assert.deepEqual(nt.refIds("<#9> <#90>"), ["9", "90"]);
  assert.deepEqual(json(nt.parseInline("<# 12>")), [{ type: "text", text: "<# 12>" }]);
  assert.deepEqual(json(nt.parseInline("<#0>")), [{ type: "text", text: "<#0>" }]);
  assert.deepEqual(json(nt.parseInline("<#012>")), [{ type: "text", text: "<#012>" }]);
  // 8（cardIds と同じ）
  assert.deepEqual(nt.refIds("`<#12>` **<#3>**"), ["12", "3"]);
});

// ===== §3.8 古い方との突き合わせ =====
type TalkParse = { parseBlocks: (text: string) => unknown[]; parseInline: (text: string) => Inline[]; splitLinks: (text: string) => Inline[] };
const talkUrl = new URL("../src/web/static/c-talk.js", import.meta.url).href;
const talk = (await import(talkUrl)) as TalkParse;

/** parseBlocks が返した全部の text（一覧の項目と入れ子も） */
function textsOf(list: unknown): string[] {
  const out: string[] = [];
  for (const block of list as { text?: string; items?: { text: string; children: { items: { text: string }[] } | null }[] }[]) {
    if (typeof block.text === "string") out.push(block.text);
    for (const item of block.items ?? []) {
      out.push(item.text);
      for (const child of item.children?.items ?? []) out.push(child.text);
    }
  }
  return out;
}

// test/web-render-text.test.ts の見本の写し。新しい文法に当たる 3 つ（表の 2 行・引用の行・見本の talk-md）は外し、§3.7 の決めた答えで見る
const OLD_SAMPLES = [
  "",
  "1 行",
  "一つ目の段落\n続き\n\n二つ目の段落",
  "# 大\n## 中\n### 小",
  "#### 見出しにならない",
  "前\n" + FENCE + "ts\nconst a = 1;\n" + FENCE + "\n後",
  "前\n" + FENCE + "\nconst a = 1;\n- item\n# comment",
  "- a\n* b\n- c",
  "3. x\n4. y",
  "- a\n  - a1\n  - a2\n- b",
  "前 **太** 後",
  "**https://a.example/x と https://b.example/y**",
  "`**a**` と **b**",
  "見て https://a.example/x。、) 終",
  // 安全に関わる入力（リンクの記法・危ない scheme・HTML は文字のまま）
  "[x](javascript:alert(1))",
  "[x](data:text/html,<b>x</b>)",
  "javascript:alert(1)",
  "<script>alert(1)</script>",
  "<img src=x onerror=alert(1)>",
  "HTTPS://EXAMPLE.COM/a",
  "//evil.example/a",
  "[x](file:///etc/passwd)",
];

test("n-text: 古い c-talk.js の parseBlocks・parseInline・splitLinks と同じ（引用の行・表の始まり・コードの外の札が無い入力）", () => {
  for (const text of OLD_SAMPLES) {
    const ours = json(nt.parseBlocks(text));
    assert.deepEqual(ours, json(talk.parseBlocks(text)), text);
    for (const t of textsOf(ours)) {
      assert.deepEqual(json(nt.parseInline(t)), json(talk.parseInline(t)), t);
      assert.deepEqual(json(nt.splitLinks(t)), json(talk.splitLinks(t)), t);
    }
  }
  // 縦棒を含むが表の始まりの 2 行が無い入力・コードの中の札も同じ
  for (const text of ["a | b", "a | b\nc | d", "- a | b\n- c", "`<#12>` と `x`", "| a |\n\n|---|"]) {
    assert.deepEqual(json(nt.parseBlocks(text)), json(talk.parseBlocks(text)), text);
    assert.deepEqual(json(nt.parseInline(text)), json(talk.parseInline(text)), text);
  }
});

test("n-text: 古い shell.js の cardIds と同じ", () => {
  const shell = read("shell.js");
  const ctx: { result?: (text: unknown) => string[] } = {};
  vm.runInNewContext(fnSource(shell, "cardIds") + "\nresult = cardIds;", ctx);
  const old = ctx.result!;
  for (const text of [
    "a <#12> b <#012> <#12> <#3>",
    "<#1> <#2> <#3> <#4> <#5> <#6> <#7>",
    "<#1> <#1> <#2>",
    "<#0> <#a> <#12a>",
    "",
    null,
    undefined,
    "本文だけ",
  ]) {
    assert.deepEqual(nt.refIds(text), json(old(text)), String(text));
  }
});

// ===== 関数の字の切り出し（test/web-static.test.ts の fnSource の写し。ほかの検査のファイルを import するとその検査が走るので写す） =====
function fnSource(js: string, name: string): string {
  const start = js.indexOf(`\n  function ${name}(`);
  assert.ok(start >= 0, name);
  const end = js.indexOf("\n  }\n", start);
  assert.ok(end > start, name);
  return js.slice(start, end + 4);
}
