import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import vm from "node:vm";
import { staticFileFor } from "../src/web/static.ts";
import {
  COLOR_VALUE,
  FINE,
  UNIT_NUMBER,
  classesInJs,
  classesInSelector,
  contrast,
  importsOf,
  parseCss,
  squash,
  stripCssComments,
  stripJsComments,
  varsIn,
  type CssRule,
} from "./helpers/css.ts";

// 新しい入口（next.html と n-*。docs/plan/web-ui-home.md §4.5 の N0a）の見張り。
// 今の画面の見張り（web-static・web-components）はそのまま。n-* の決まりはここが持つ。n-* のファイルは実物を読んで集める（後の段が足した物も入る）
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const STATIC_DIR = join(ROOT, "src/web/static");
const DIRS = { staticDir: STATIC_DIR, templateSiteDir: join(ROOT, "templates/web/site") };
const read = (name: string): string => readFileSync(join(STATIC_DIR, name), "utf8");
const N_CSS = readdirSync(STATIC_DIR).filter((n) => /^n-.*\.css$/.test(n)).sort();
const N_JS = readdirSync(STATIC_DIR).filter((n) => /^n-.*\.js$/.test(n)).sort();
/** トークンのほかの n-*.css（土台と部品） */
const PART_CSS = N_CSS.filter((n) => n !== "n-tokens.css");
/** 画面と時計に触って良い n-*.js */
const ENTRY_JS: ReadonlySet<string> = new Set(["n-app.js", "n-boot.js"]);

const HTML = read("next.html");
const HEAD = /<head>([\s\S]*?)<\/head>/.exec(HTML)?.[1] ?? "";
/** head の中のタグ（meta・title・link・script。title と script は閉じまで）を、空白を 1 つに縮めて上から */
const headTags = (head: string): string[] =>
  [...head.matchAll(/<title>[^<]*<\/title>|<script\b[^>]*><\/script>|<(?:meta|link)\b[^>]*>/g)].map((m) => squash(m[0]));
/** next.html が指すファイル（link の href と script の src） */
const refsOf = (html: string): string[] => [...html.matchAll(/<(?:link|script)\b[^>]*\b(?:href|src)="([^"]+)"/g)].map((m) => m[1] ?? "");

// ===== トークン =====
const TOKENS = parseCss(read("n-tokens.css"));
/** 規則の宣言（名前 → 値。前後の空白を落とす） */
function declsOf(rule: CssRule | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const part of (rule?.body ?? "").split(";")) {
    const at = part.indexOf(":");
    if (at < 0) continue;
    out.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return out;
}
const DARK_OS = "@media (prefers-color-scheme: dark)";
/** 規則 1〜14 の外側の at-rule とセレクタ（docs/plan/web-ui-home.md §4.5 の案 A の並び。14 は §4.6 の N1b-4） */
const TOKEN_RULES: Array<{ at: string[]; selector: string }> = [
  { at: [], selector: ":root" },
  { at: [DARK_OS], selector: ':root:not([data-theme="light"])' },
  { at: [], selector: ':root[data-theme="dark"]' },
  ...["wakatake", "kaki", "nezumi"].flatMap((c) => [
    { at: [], selector: `:root[data-color="${c}"]` },
    { at: [DARK_OS], selector: `:root[data-color="${c}"]:not([data-theme="light"])` },
    { at: [], selector: `:root[data-color="${c}"][data-theme="dark"]` },
  ]),
  { at: ["@media (prefers-reduced-motion: reduce)"], selector: ":root" },
  { at: [], selector: ".n-root[data-kb]" },
];
/** 規則の番号（1 始まり）の宣言 */
const rule = (n: number): Map<string, string> => declsOf(TOKENS[n - 1]);
/** 明暗で替わる色の名前（規則 1・2・3 が持つ） */
const COLOR_NAMES = [
  "--ground", "--surface", "--surface-2", "--surface-3", "--ink", "--mute", "--line", "--accent", "--on-accent", "--on-accent-2", "--on-accent-3", "--on-accent-4",
  "--sw-ai", "--sw-wakatake", "--sw-kaki", "--sw-nezumi", "--stop", "--live", "--scrim", "--shadow",
];
/** 色の組が替える 9 つ */
const SET_NAMES = ["--ground", "--surface", "--surface-2", "--surface-3", "--accent", "--on-accent", "--on-accent-2", "--on-accent-3", "--on-accent-4"];
/** 色の組の明・暗（指定）の規則の番号 */
const SETS: Record<string, { light: number; dark: number } | null> = { ai: null, wakatake: { light: 4, dark: 6 }, kaki: { light: 7, dark: 9 }, nezumi: { light: 10, dark: 12 } };
/** n-*.css が var() で使って良い名前（規則 1 に在る物） */
const KNOWN_VARS: ReadonlySet<string> = new Set(rule(1).keys());

/** 明暗 × 色の組の 1 通りで根に掛かる値（規則 1 → 暗なら 3 → 色の組の明 → 暗なら色の組の暗（指定）の順に重ねる） */
function valuesFor(theme: "light" | "dark", color: string): Map<string, string> {
  const set = SETS[color];
  const layers = [1, ...(theme === "dark" ? [3] : []), ...(set === null || set === undefined ? [] : [set.light, ...(theme === "dark" ? [set.dark] : [])])];
  const out = new Map<string, string>();
  for (const n of layers) for (const [k, v] of rule(n)) out.set(k, v);
  return out;
}

/** rgba(r,g,b,a) を下の色（#RRGGBB）に重ねた色（#RRGGBB）。#RRGGBB はそのまま */
function over(value: string, under: string): string {
  if (/^#[0-9A-F]{6}$/.test(value)) return value;
  const m = /^rgba\((\d+),(\d+),(\d+),(\d*\.?\d+)\)$/.exec(value);
  assert.ok(m !== null, `読めない色 ${value}`);
  const alpha = Number(m[4]);
  const base = [1, 3, 5].map((i) => parseInt(under.slice(i, i + 2), 16));
  const mixed = [m[1], m[2], m[3]].map((c, i) => Math.round(alpha * Number(c) + (1 - alpha) * (base[i] ?? 0)));
  return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

// ===== CSS と JS の決まり（17 で、悪い物を渡して効く事を見る） =====
/** n-*.css（トークンのほか）の値の決まり: at-rule・色の値・単位付きの数（0px だけ可）・知らない var()・細かいポインタの外の :hover */
function valueProblems(name: string, text: string, known: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  for (const m of stripCssComments(text).matchAll(/@([a-z-]+)/g)) {
    if (!["media", "keyframes", "supports"].includes(m[1] ?? "")) problems.push(`${name}: at-rule @${m[1]}`);
  }
  for (const r of parseCss(text)) {
    const where = r.selectors.join(",");
    if (COLOR_VALUE.test(r.body)) problems.push(`${name}: 色の値 ${where} { ${r.body} }`);
    for (const v of varsIn(r.body)) if (!known.has(v)) problems.push(`${name}: n-tokens.css に無い変数 ${v}（${where}）`);
    for (const m of r.body.matchAll(UNIT_NUMBER)) {
      if (!((m[2] ?? "").toLowerCase() === "px" && Number(m[1]) === 0)) problems.push(`${name}: 単位付きの数 ${m[0]}（${where}）`);
    }
    if (!r.keyframe) {
      for (const s of r.selectors) if (s.includes(":hover") && !r.at.some((at) => at.includes(FINE))) problems.push(`${name}: ${FINE} の外の :hover ${s}`);
    }
  }
  return problems;
}

/** 土台のほかの n-*.css のセレクタの決まり: .n- 始まりで、クラスは全部 n- 始まり（:root も書かない） */
function selectorProblems(name: string, text: string): string[] {
  const problems: string[] = [];
  for (const r of parseCss(text)) {
    if (r.keyframe) continue;
    for (const s of r.selectors) {
      if (!s.startsWith(".n-")) problems.push(`${name}: .n- 始まりでないセレクタ ${s}`);
      for (const cls of classesInSelector(s)) if (!cls.startsWith("n-")) problems.push(`${name}: n- 始まりでないクラス .${cls}（${s}）`);
    }
  }
  return problems;
}

/** 入口のほかの n-*.js が触ってはいけない語（語の単位で。コメントを除いて見る） */
const SCREEN_WORDS = /\b(document|window|globalThis|location|history|localStorage|sessionStorage|navigator|matchMedia|fetch|setTimeout|setInterval|requestAnimationFrame)\b/g;

/** n-app.js が見えている所を根に書く文（値までこの字のままの時だけ .style を許す） */
const VVH_WRITES = ['root.style.setProperty("--vvh", f.h + "px")', 'root.style.setProperty("--vvt", f.top + "px")', 'root.style.removeProperty("--vvh")', 'root.style.removeProperty("--vvt")'];

/** n-*.js の決まり: 入口のほかは画面と時計の語が無い。どれも色の値・.style・style= が無く、import は ./n-*.js と ./c-lib.js だけ（動的な import も無い） */
function jsProblems(name: string, text: string): string[] {
  const js = stripJsComments(text);
  const problems: string[] = [];
  if (!ENTRY_JS.has(name)) for (const m of js.matchAll(SCREEN_WORDS)) problems.push(`${name}: ${m[1]}`);
  if (COLOR_VALUE.test(js)) problems.push(`${name}: 色の値`);
  // 入口だけ、見えている所を根に書く 4 つの文は許す（§4.6 の N1b-4。名前と既定値は n-tokens.css に在る。ほかの .style は拾う）
  const styled = name === "n-app.js" ? VVH_WRITES.reduce((s, w) => s.split(w).join(""), js) : js;
  if (/\.style\b/.test(styled)) problems.push(`${name}: .style`);
  if (/\bstyle=/.test(js)) problems.push(`${name}: style=`);
  const imports = importsOf(text);
  for (const from of imports.from) if (from !== "./c-lib.js" && !/^\.\/n-[a-z0-9-]+\.js$/.test(from)) problems.push(`${name}: import ${from}`);
  if (imports.dynamic) problems.push(`${name}: 動的な import`);
  return problems;
}

/** 読む先（from 付き・from の無い import "…"）と動的な import の有無。コメントを剥がして見る（importsOf は写しなので from 付きしか見ない） */
function moduleRefs(text: string): { refs: string[]; dynamic: boolean } {
  const js = stripJsComments(text);
  return { refs: [...js.matchAll(/\b(?:from|import)\s*(["'])([^"']+)\1/g)].map((m) => m[2] ?? ""), dynamic: /\bimport\s*\(/.test(js) };
}

/** 読む先の決まり: ./n-*.js と ./c-lib.js だけ（from の無い import も）。動的な import は無い。n-boot.js（classic script）は何も読まない */
function importProblems(name: string, text: string): string[] {
  const { refs, dynamic } = moduleRefs(text);
  const problems: string[] = [];
  for (const ref of refs) {
    if (name === "n-boot.js") problems.push(`${name}: import ${ref}`);
    else if (ref !== "./c-lib.js" && !/^\.\/n-[a-z0-9-]+\.js$/.test(ref)) problems.push(`${name}: import ${ref}`);
  }
  if (dynamic) problems.push(`${name}: 動的な import`);
  return problems;
}

/** テーマの仕組みを n-tokens.css の外で迂回しない: prefers-color-scheme・-- 始まりの宣言（トークンの定義・上書き）が無い。どの n-*.css も !important が無い */
function themeProblems(name: string, text: string): string[] {
  const problems: string[] = [];
  const src = stripCssComments(text);
  if (/!\s*important/i.test(src)) problems.push(`${name}: !important`);
  if (name === "n-tokens.css") return problems;
  if (/prefers-color-scheme/i.test(src)) problems.push(`${name}: prefers-color-scheme`);
  for (const r of parseCss(text)) for (const name2 of declsOf(r).keys()) if (name2.startsWith("--")) problems.push(`${name}: トークンの宣言 ${name2}（${r.selectors.join(",")}）`);
  return problems;
}

/** n-tokens.css の外で直に書けない単位（画面の大きさ・印刷の単位。% は見ない）。画面の高さなどのトークンは n-tokens.css に置く */
const OTHER_UNIT = /(?<![\w.])-?(\d*\.?\d+)(dvh|svh|lvh|vh|vw|vmin|vmax|pt|cm|mm|in|pc)\b/gi;
function unitProblems(name: string, text: string): string[] {
  if (name === "n-tokens.css") return [];
  return parseCss(text).flatMap((r) => [...r.body.matchAll(OTHER_UNIT)].map((m) => `${name}: 単位 ${m[0]}（${r.selectors.join(",")}）`));
}

/** n-app.js が読む物（この並び） */
const N_APP_IMPORTS = ["./c-lib.js", "./n-route.js", "./n-run.js", "./n-shell.js", "./n-store.js"];

/** CSS にだけ在って良いクラス（土台の道具。使う部品が出るまで JS に無くて良い）。足すなら、この表に名前で足す */
const CSS_ONLY_CLASSES: ReadonlySet<string> = new Set(["n-vh", "n-num"]);

// ===== next.html =====
test("web next: next.html に inline の script・style・style= と on…= が無く、指すファイルは配れて実在する", () => {
  for (const m of HTML.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    assert.match(m[1] ?? "", /\bsrc="\/static\/[A-Za-z0-9_-]+\.js"/, "src の無い script");
    assert.equal((m[2] ?? "").trim(), "", "script の中身");
  }
  assert.doesNotMatch(HTML, /<style\b/i);
  assert.doesNotMatch(HTML, /\sstyle=/i);
  assert.doesNotMatch(HTML, /\son[a-z]+=/i);
  assert.doesNotMatch(HTML, /(src|href)="(https?:)?\/\//i);
  const refs = refsOf(HTML);
  assert.ok(refs.length > 0);
  for (const ref of refs) {
    assert.match(ref, /^\/static\/[A-Za-z0-9_-]+\.[a-z]+$/, ref);
    const target = staticFileFor(ref, DIRS);
    assert.ok(target !== undefined, `${ref}: 配れない名前`);
    assert.ok(existsSync(target.file), `${ref}: ${target.file} が無い`);
  }
});

test("web next: next.html は古い見た目のファイルを読まない", () => {
  const OLD = [
    "base.css", "tokens.css", "app.css", "shell.css", "icons.svg", "icons-app.svg",
    "ui.js", "api.js", "chat.js", "views.js", "shell.js", "topics.js", "flows.js", "pins.js", "sound.js", "takeover.js", "c-app.js",
  ];
  // n-base.css・n-tokens.css は名前の途中に base.css・tokens.css を含むので、/ の直後から比べる
  for (const name of OLD) assert.equal(HTML.includes(`/${name}`), false, name);
  assert.doesNotMatch(HTML, /\/c-[A-Za-z0-9_-]*\.css/);
  const names = refsOf(HTML).map((ref) => ref.slice(ref.lastIndexOf("/") + 1));
  for (const name of names) {
    assert.equal(OLD.includes(name), false, name);
    if (/\.(?:css|js)$/.test(name)) assert.match(name, /^n-/, `${name}: n- 始まりでない CSS・JS`);
  }
});

test("web next: next.html の head の順（トークン → 土台 → n-boot.js → 部品の CSS → n-app.js）と、根に属性を書かない事", () => {
  const tags = headTags(HEAD).slice(13);
  assert.deepEqual(tags.slice(0, 4), [
    '<link rel="stylesheet" href="/static/n-tokens.css">',
    '<link rel="stylesheet" href="/static/n-base.css">',
    '<script src="/static/n-boot.js"></script>',
    '<link rel="stylesheet" href="/static/n-app.css">',
  ]);
  assert.equal(tags.at(-1), '<script type="module" src="/static/n-app.js"></script>');
  // n-app.css の後ろから n-app.js の前までは部品の CSS の link だけで、n-*.css（トークン・土台・n-app.css のほか）が漏れなく 1 回ずつ
  const parts = tags.slice(4, -1);
  for (const tag of parts) assert.match(tag, /^<link rel="stylesheet" href="\/static\/n-[a-z0-9-]+\.css">$/, tag);
  const linked = parts.map((tag) => /href="\/static\/([^"]+)"/.exec(tag)?.[1] ?? "");
  assert.deepEqual([...linked].sort(), PART_CSS.filter((n) => n !== "n-base.css" && n !== "n-app.css"));
  assert.equal(new Set(linked).size, linked.length);
  // 組み立て（n-shell.css）は部品の後ろ
  assert.equal(linked.at(-1), "n-shell.css");
  // n-boot.js は classic script（前の CSS を待ってから動き、最初の描画の前に属性を付ける）。n-app.js は module
  const boot = /<script\b([^>]*)\bsrc="\/static\/n-boot\.js"([^>]*)>/.exec(HEAD);
  assert.ok(boot !== null, "head に n-boot.js が無い");
  assert.doesNotMatch(`${boot[1]} ${boot[2]}`, /\b(?:type|defer|async)\b/);
  assert.match(HEAD, /<script type="module" src="\/static\/n-app\.js"><\/script>/);
  const open = /<html\b[^>]*>/.exec(HTML)?.[0] ?? "";
  assert.equal(open, '<html lang="ja">');
  assert.doesNotMatch(open, /data-theme|data-color/);
  // body は根の 1 つだけ
  assert.equal(squash(/<body>([\s\S]*?)<\/body>/.exec(HTML)?.[1] ?? ""), '<div id="n-root" class="n-root"></div>');
});

test("web next: next.html の meta（viewport・color-scheme・theme-color 2 つ・ホーム画面の 4 つ・試し用の manifest・アイコン）", () => {
  assert.deepEqual(headTags(HEAD).slice(0, 13), [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">',
    '<meta name="color-scheme" content="light dark">',
    '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#E9ECF2">',
    '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#10132A">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
    '<meta name="apple-mobile-web-app-title" content="self-agent next">',
    "<title>self-agent</title>",
    '<link rel="manifest" href="/static/manifest-next.webmanifest">',
    '<link rel="icon" href="/static/app-icon.svg" type="image/svg+xml">',
    '<link rel="apple-touch-icon" href="/static/apple-touch-icon.png">',
  ]);
  // 頭の 13・トークン・土台・n-boot.js・n-app.css・部品の CSS・n-app.js
  assert.equal(headTags(HEAD).length, 13 + 4 + PART_CSS.filter((n) => n !== "n-base.css" && n !== "n-app.css").length + 1);
  // 今の manifest（start_url = /）は指さない（ホーム画面に置くと今の画面が入るため）。指すのは試し用だけ
  assert.deepEqual([...HTML.matchAll(/<link rel="manifest" href="([^"]+)">/g)].map((m) => m[1]), ["/static/manifest-next.webmanifest"]);
  assert.equal(HTML.match(/rel="manifest"/g)?.length, 1);
  // theme-color の既定は、藍の明・暗の地（n-boot.js が読めない端末でも合う）
  assert.match(HEAD, new RegExp(`media="\\(prefers-color-scheme: light\\)" content="${rule(1).get("--ground")}"`));
  assert.match(HEAD, new RegExp(`media="\\(prefers-color-scheme: dark\\)" content="${rule(3).get("--ground")}"`));
});

test("web next: 試し用の manifest は今の manifest の写しで、名前・id・start_url・色だけが違い、今の入口は指さない", () => {
  const next = JSON.parse(read("manifest-next.webmanifest")) as Record<string, unknown>;
  const now = JSON.parse(read("manifest.webmanifest")) as Record<string, unknown>;
  assert.deepEqual(Object.keys(next), Object.keys(now));
  assert.equal(next.name, "self-agent next");
  assert.equal(next.short_name, "self-agent next");
  assert.equal(next.id, "/static/next.html");
  assert.equal(next.start_url, "/static/next.html");
  // 色は藍の暗の地（manifest の色は 1 つだけ）
  assert.equal(next.background_color, rule(3).get("--ground"));
  assert.equal(next.theme_color, rule(3).get("--ground"));
  for (const key of ["scope", "display", "lang", "dir", "icons"]) assert.deepEqual(next[key], now[key], key);
  assert.equal(next.scope, "/");
  const changed = Object.keys(now).filter((k) => JSON.stringify(now[k]) !== JSON.stringify(next[k])).sort();
  assert.deepEqual(changed, ["background_color", "id", "name", "short_name", "start_url", "theme_color"]);
  // 今の入口（index.html）は試し用を指さない
  assert.equal(read("index.html").includes("manifest-next"), false);
  assert.match(read("index.html"), /<link rel="manifest" href="\/static\/manifest\.webmanifest">/);
});

test("web next: next.html は <!doctype html> で始まり、script・link・style は head の中だけで、base は無い", () => {
  assert.match(HTML, /^<!doctype html>\n/i);
  const open = HTML.indexOf("<head>");
  const close = HTML.indexOf("</head>");
  assert.ok(open > 0 && close > open, "head が無い");
  const OUTSIDE = /<(?:script|link|style|base)\b/gi;
  assert.deepEqual([...HTML.slice(0, open).matchAll(OUTSIDE)].map((m) => m[0]), [], "head の前");
  assert.deepEqual([...HTML.slice(close).matchAll(OUTSIDE)].map((m) => m[0]), [], "head の後ろ（body の中・</body> の後ろ）");
  assert.doesNotMatch(HTML, /<base\b/i);
  assert.equal(HTML.match(/<head>/g)?.length, 1);
  assert.equal(HTML.match(/<\/head>/g)?.length, 1);
});

// ===== n-tokens.css =====
test("web next: n-tokens.css の規則は決めた 14 個だけで、宣言は -- 始まりと color-scheme だけ", () => {
  const text = read("n-tokens.css");
  assert.deepEqual(
    TOKENS.map((r) => ({ at: r.at, selector: r.selectors.join(",") })),
    TOKEN_RULES,
  );
  for (const r of TOKENS) assert.equal(r.keyframe, false);
  const src = stripCssComments(text);
  assert.deepEqual([...new Set([...src.matchAll(/@([a-z-]+)/g)].map((m) => m[1]))], ["media"]);
  assert.doesNotMatch(src, /@import|@font-face|url\(/i);
  for (const [i, r] of TOKENS.entries()) {
    const names = [...declsOf(r).keys()];
    assert.ok(names.length > 0, `規則 ${i + 1} が空`);
    for (const name of names) assert.ok(name.startsWith("--") || name === "color-scheme", `規則 ${i + 1}: ${name}`);
    // 宣言の数と、; で切った数が同じ（同じ名前を 2 回書かない）
    assert.equal(names.length, r.body.split(";").filter((p) => p.trim() !== "").length, `規則 ${i + 1}: 同じ名前が 2 回`);
  }
  assert.equal(rule(1).get("color-scheme"), "light");
  assert.equal(rule(2).get("color-scheme"), "dark");
  assert.equal(rule(3).get("color-scheme"), "dark");
  // 14 はソフトキーボードが出ている間だけ下の安全域を足さない（根の高さの既定値は今までの 100%・上のずれは 0px）
  assert.deepEqual([...rule(14)], [["--safe-b", "0px"]]);
  assert.equal(rule(1).get("--vvh"), "100%");
  assert.equal(rule(1).get("--vvt"), "0px");
});

test("web next: n-tokens.css の暗の 2 つの書き方（OS・指定）は、名前も値も同じ", () => {
  for (const [os, set] of [[2, 3], [5, 6], [8, 9], [11, 12]] as const) {
    assert.ok(rule(os).size > 0, `規則 ${os}`);
    assert.deepEqual([...rule(os)].sort(), [...rule(set)].sort(), `規則 ${os} と ${set}`);
  }
});

test("web next: n-tokens.css の色の組はどれも同じ 9 つの名前を定義している", () => {
  for (let n = 4; n <= 12; n++) assert.deepEqual([...rule(n).keys()].sort(), [...SET_NAMES].sort(), `規則 ${n}`);
  for (const n of [2, 3]) assert.deepEqual([...rule(n).keys()].sort(), [...COLOR_NAMES, "color-scheme"].sort(), `規則 ${n}`);
  for (const name of [...COLOR_NAMES, "color-scheme"]) assert.ok(rule(1).has(name), `規則 1 に ${name} が無い`);
});

test("web next: n-tokens.css は 8 通り（明暗 × 色の組 4 つ）で、字は 4.5、印は 3 以上のコントラスト", () => {
  // 色の値は大文字の 6 桁（字で比べるため）と rgba(…) だけ
  for (const m of stripCssComments(read("n-tokens.css")).matchAll(/#[0-9A-Fa-f]+\b/g)) assert.match(m[0], /^#[0-9A-F]{6}$/, m[0]);
  const TEXT: Array<[string, string[]]> = [
    ["--ink", ["--ground", "--surface", "--surface-2", "--surface-3"]],
    ["--mute", ["--ground", "--surface", "--surface-2"]],
    ["--accent", ["--ground", "--surface", "--surface-2"]],
    ["--on-accent", ["--accent"]],
    ["--on-accent-3", ["--accent"]],
    // 状態の帯・選んだ札・番の数の札（--ink の地に --ground の字）
    ["--ground", ["--ink"]],
  ];
  const MARK: Array<[string, string[]]> = [
    ["--stop", ["--ground", "--surface", "--surface-2"]],
    ["--live", ["--ground", "--surface", "--surface-2"]],
    ...["--sw-ai", "--sw-wakatake", "--sw-kaki", "--sw-nezumi"].map((sw): [string, string[]] => [sw, ["--surface"]]),
  ];
  // 見張らない物: --mute・--accent／--surface-3（押した時の地と浮かせる小さい札の地。その上の字は --ink だけの決まり）、--sw-*／--ink（選んだ札の丸は飾り。選んだ事は札の地・太字・丸の中の印・checked が運ぶ）、
  // --line・--on-accent-2・--scrim・--shadow（字でも印でもない）、--on-accent-4（押せないボタンの字。決まりの外）。半分透ける --on-accent-3 は --accent に重ねてから比べる
  let count = 0;
  for (const theme of ["light", "dark"] as const) {
    for (const color of Object.keys(SETS)) {
      const v = valuesFor(theme, color);
      for (const [group, pairs, min] of [["字", TEXT, 4.5], ["印", MARK, 3]] as const) {
        for (const [fg, bgs] of pairs) {
          for (const bg of bgs) {
            const back = v.get(bg) ?? "";
            assert.match(back, /^#[0-9A-F]{6}$/, `${theme}・${color}: ${bg}`);
            const front = over(v.get(fg) ?? "", back);
            const ratio = contrast(front, back);
            assert.ok(ratio >= min, `${theme}・${color}: ${group} ${fg}（${front}）／${bg}（${back}）= ${ratio.toFixed(2)} < ${min}`);
            count++;
          }
        }
      }
    }
  }
  assert.equal(count, 8 * (4 + 3 + 3 + 1 + 1 + 1 + 3 + 3 + 4));
});

test("web next: n-tokens.css は動きを減らす設定で、速さが全部 1ms", () => {
  const speeds = [...rule(1).keys()].filter((k) => k.startsWith("--d-"));
  assert.deepEqual(speeds.sort(), ["--d-fast", "--d-mid", "--d-slow"]);
  assert.deepEqual([...rule(13)].sort(), speeds.map((k) => [k, "1ms"]));
});

test("web next: n-tokens.css の字の並びに、外から読むフォントの名前が無い", () => {
  const text = read("n-tokens.css");
  for (const word of ["Zen Kaku", "Archivo", "fonts.googleapis", "fonts.gstatic"]) assert.equal(text.includes(word), false, word);
  for (const name of ["--f-jp", "--f-num", "--f-mono"]) assert.ok((rule(1).get(name) ?? "") !== "", name);
});

// ===== n-*.css =====
test("web next: n-*.css（n-tokens.css のほか）に色の値と単位付きの数が無く、var() は n-tokens.css に在る名前だけ", () => {
  assert.ok(PART_CSS.includes("n-base.css") && PART_CSS.includes("n-app.css"));
  for (const name of PART_CSS) assert.deepEqual(valueProblems(name, read(name), KNOWN_VARS), [], name);
});

test("web next: n-base.css のセレクタは決めた一覧だけ。ほかの n-*.css は .n- 始まりで、クラスは n- 始まり", () => {
  const base = parseCss(read("n-base.css"));
  assert.deepEqual(base.map((r) => r.selectors.join(", ")), [
    "html", "*, *::before, *::after", "body", "button, input, textarea", "button", "input, textarea", ":focus-visible", "[hidden]", ".n-vh", ".n-num",
    ".n-ic", ".n-ic-tab", ".n-ic-back", ".n-ic-s", ".n-ic-xs",
  ]);
  for (const r of base) assert.deepEqual(r.at, [], r.selectors.join(", "));
  for (const name of PART_CSS.filter((n) => n !== "n-base.css")) assert.deepEqual(selectorProblems(name, read(name)), [], name);
});

test("web next: n-*.css のクラスと、n-*.js・next.html が書くクラスが同じ集まり", () => {
  const classesOf = (name: string): string[] => parseCss(read(name)).filter((r) => !r.keyframe).flatMap((r) => r.selectors.flatMap(classesInSelector));
  const inCss = new Set(PART_CSS.flatMap(classesOf));
  const inJs = new Set([...N_JS.flatMap((name) => classesInJs(stripJsComments(read(name)))), ...classesInJs(HTML)]);
  // CSS にだけ在って良いのは名前の表（CSS_ONLY_CLASSES）の物だけ。表の物は n-base.css に在る
  const base = new Set(classesOf("n-base.css"));
  for (const c of CSS_ONLY_CLASSES) assert.ok(base.has(c), `${c} が n-base.css に無い`);
  assert.deepEqual([...inCss].filter((c) => !inJs.has(c) && !CSS_ONLY_CLASSES.has(c)).sort(), [], "CSS にだけ在るクラス");
  assert.deepEqual([...inJs].filter((c) => !inCss.has(c)).sort(), [], "JS・html にだけ在るクラス");
  assert.ok(inJs.has("n-root") && inJs.has("n-shell"));
});

test("web next: n-*.css は n-tokens.css の外でテーマの仕組みを迂回しない（prefers-color-scheme・トークンの宣言・!important）", () => {
  for (const name of N_CSS) {
    const problems = themeProblems(name, read(name));
    // n-base.css の [hidden] { display: none !important } だけは §2.5 の決まりの物（扱いは統括に戻してある）
    const known = name === "n-base.css" ? [`${name}: !important`] : [];
    assert.deepEqual(problems, known, name);
  }
  assert.deepEqual(parseCss(read("n-base.css")).filter((r) => /!\s*important/.test(r.body)).map((r) => `${r.selectors.join(",")} { ${r.body} }`), ["[hidden] { display: none !important; }"]);
});

test("web next: n-*.css は n-tokens.css の外で、画面の大きさ・印刷の単位の数を直に書かない", () => {
  for (const name of N_CSS) assert.deepEqual(unitProblems(name, read(name)), [], name);
});

// ===== n-*.js =====
test("web next: n-*.js は、入口（n-app.js・n-boot.js）のほかは画面と時計に触らず、どれも色の値と style を書かない", () => {
  for (const name of ["n-app.js", "n-boot.js", "n-calc.js", "n-text.js", "n-store.js"]) assert.ok(N_JS.includes(name), name);
  for (const name of N_JS) assert.deepEqual(jsProblems(name, read(name)), [], name);
  // n-boot.js は classic script（import・export を書かない）。n-app.js は c-lib.js から描き、古い画面の道（n-route.js）・組み立て（n-shell.js）とデータ層（n-store.js）を読む
  assert.doesNotMatch(stripJsComments(read("n-boot.js")), /\b(?:import|export)\b/);
  assert.deepEqual(importsOf(read("n-app.js")).from, N_APP_IMPORTS);
});

test("web next: n-*.js が読むのは ./n-*.js と ./c-lib.js だけ（from の無い import・動的な import も見る。n-boot.js は何も読まない）", () => {
  for (const name of N_JS) assert.deepEqual(importProblems(name, read(name)), [], name);
  assert.deepEqual(moduleRefs(read("n-app.js")).refs, N_APP_IMPORTS);
  assert.deepEqual(moduleRefs(read("n-boot.js")), { refs: [], dynamic: false });
});

/** 根の属性の組で決まる --ground（OS はライトとみなす。n-tokens.css の値を重ねて引く） */
const groundOf = (attrs: Record<string, string>): string =>
  valuesFor(attrs["data-theme"] === "dark" ? "dark" : "light", attrs["data-color"] ?? "ai").get("--ground") ?? "";

// n-boot.js を偽の localStorage・document・getComputedStyle の上で動かす。getComputedStyle は「その時に根に付いている属性」から --ground を返す
// （属性を付ける前に読むと、付けた後と違う値になって分かる）。ground を渡すと、属性によらずその字を返す
type BootRun = { attrs: Record<string, string>; metas: string[]; calls: string[]; error: unknown };
function runBoot(items: Record<string, unknown> | "throw" | "throw-color", ground?: string): BootRun {
  const attrs: Record<string, string> = {};
  const metas = ["#E9ECF2", "#10132A"];
  const calls: string[] = [];
  const localStorage = {
    getItem(key: string): unknown {
      calls.push(`getItem ${key}`);
      if (items === "throw" || (items === "throw-color" && key === "self-agent-web:color")) throw new Error("読めない");
      if (items === "throw-color") return "dark";
      return Object.hasOwn(items, key) ? items[key] : null;
    },
    setItem: () => calls.push("setItem"),
    removeItem: () => calls.push("removeItem"),
    clear: () => calls.push("clear"),
  };
  const root = {
    setAttribute: (name: string, value: string) => void (attrs[name] = value),
    removeAttribute: () => calls.push("removeAttribute"),
    toggleAttribute: () => calls.push("toggleAttribute"),
  };
  const document = {
    documentElement: root,
    querySelectorAll(selector: string) {
      calls.push(`querySelectorAll ${selector}`);
      return metas.map((_, i) => ({ setAttribute: (name: string, value: string) => void (name === "content" ? (metas[i] = value) : calls.push(`meta ${name}`)) }));
    },
  };
  const getComputedStyle = (el: unknown) => {
    calls.push("getComputedStyle");
    assert.equal(el, root);
    return { getPropertyValue: (name: string) => (name !== "--ground" ? "" : ground ?? groundOf(attrs)) };
  };
  let error: unknown = null;
  try {
    vm.runInNewContext(read("n-boot.js"), { localStorage, document, getComputedStyle });
  } catch (e) {
    error = e;
  }
  return { attrs, metas, calls, error };
}

test("web next: n-boot.js は知らない値を捨て、読めなければ何も付けない", () => {
  const THEME = "self-agent-web:theme";
  const COLOR = "self-agent-web:color";
  const ODD = ["", "DARK", "auto", "x", 1, " dark", "dark ", " kaki", "kaki "];
  const cases: Array<[Record<string, unknown>, Record<string, string>]> = [
    [{ [THEME]: "dark" }, { "data-theme": "dark" }],
    [{ [THEME]: "light" }, { "data-theme": "light" }],
    [{ [THEME]: "system" }, {}],
    [{}, {}],
    ...ODD.map((v): [Record<string, unknown>, Record<string, string>] => [{ [THEME]: v }, {}]),
    [{ [COLOR]: "wakatake" }, { "data-color": "wakatake" }],
    [{ [COLOR]: "kaki" }, { "data-color": "kaki" }],
    [{ [COLOR]: "nezumi" }, { "data-color": "nezumi" }],
    [{ [COLOR]: "ai" }, {}],
    ...ODD.map((v): [Record<string, unknown>, Record<string, string>] => [{ [COLOR]: v }, {}]),
    [{ [THEME]: "light", [COLOR]: "kaki" }, { "data-theme": "light", "data-color": "kaki" }],
    [{ [THEME]: "Light", [COLOR]: "KAKI" }, {}],
  ];
  for (const [items, want] of cases) {
    const run = runBoot(items);
    const label = JSON.stringify(items);
    assert.equal(run.error, null, label);
    assert.deepEqual(run.attrs, want, label);
    // meta は属性を付けた後の --ground（付ける前に読むと、属性の無い時の値になる）
    const after = groundOf(want);
    assert.notEqual(after, "", label);
    assert.deepEqual(run.metas, [after, after], label);
    for (const call of ["setItem", "removeItem", "clear", "removeAttribute", "toggleAttribute"]) assert.equal(run.calls.includes(call), false, `${label}: ${call}`);
    assert.ok(run.calls.includes('querySelectorAll meta[name="theme-color"]'), label);
  }
  // 読めない端末: 属性も meta も触らず、投げない（片方だけ読めない時も同じ）
  for (const items of ["throw", "throw-color"] as const) {
    const run = runBoot(items);
    assert.equal(run.error, null, items);
    assert.deepEqual(run.attrs, {}, items);
    assert.deepEqual(run.metas, ["#E9ECF2", "#10132A"], items);
    assert.deepEqual(run.calls.filter((c) => !c.startsWith("getItem")), [], items);
  }
  // --ground の前後の空白は落とす。空なら meta に触らない
  assert.deepEqual(runBoot({ [THEME]: "dark" }, " #10132A ").metas, ["#10132A", "#10132A"]);
  assert.deepEqual(runBoot({ [COLOR]: "kaki" }, "#F0ECE7").metas, ["#F0ECE7", "#F0ECE7"]);
  const empty = runBoot({ [THEME]: "dark" }, "  ");
  assert.deepEqual(empty.metas, ["#E9ECF2", "#10132A"]);
  assert.deepEqual(empty.attrs, { "data-theme": "dark" });
  assert.equal(empty.calls.some((c) => c.startsWith("querySelectorAll")), false);
  // 外に名前を出さない（全体が即時関数）
  const sandbox: Record<string, unknown> = { localStorage: { getItem: () => null }, document: { documentElement: { setAttribute: () => {} }, querySelectorAll: () => [] }, getComputedStyle: () => ({ getPropertyValue: () => "" }) };
  vm.runInNewContext(read("n-boot.js"), sandbox);
  assert.deepEqual(Object.keys(sandbox).sort(), ["document", "getComputedStyle", "localStorage"]);
  assert.match(stripJsComments(read("n-boot.js")).trim(), /^\(\(\) => \{\s*"use strict";[\s\S]*\}\)\(\);$/);
});

// ===== 道具の写し =====
/** 宣言 1 つの字（頭の export を除く）。頭の行から、空でなく、字下げか } ・) で始まる行が続く所まで */
function declText(text: string, name: string): string {
  const lines = text.split("\n");
  const head = new RegExp(`^(?:export )?(?:const|function|type) ${name}\\b`);
  const starts = lines.flatMap((line, i) => (head.test(line) ? [i] : []));
  assert.equal(starts.length, 1, `${name} の宣言が ${starts.length} 個`);
  const start = starts[0] ?? 0;
  let end = start + 1;
  while (end < lines.length && /^[ })]/.test(lines[end] ?? "")) end++;
  return lines.slice(start, end).join("\n").replace(/^export /, "");
}

test("web next: test/helpers/css.ts の写しは、test/web-components.test.ts の同じ名前の物と同じ字", () => {
  const copy = readFileSync(join(ROOT, "test/helpers/css.ts"), "utf8");
  const original = readFileSync(join(ROOT, "test/web-components.test.ts"), "utf8");
  const names = [...copy.matchAll(/^export (?:const|function|type) (\w+)/gm)].map((m) => m[1] ?? "");
  assert.deepEqual([...names].sort(), [
    "COLOR_VALUE", "CssRule", "FINE", "UNIT_NUMBER", "classesInJs", "classesInSelector", "contrast", "importsOf", "luminance", "nestSelectors", "parseCss", "squash",
    "stripCssComments", "stripJsComments", "varsIn",
  ]);
  for (const name of names) assert.equal(declText(copy, name), declText(original, name), `${name}: 元と違う。test/web-components.test.ts から写し直す`);
});

test("web next: test/helpers/vnode.ts の写しは、test/web-components.test.ts の同じ名前の物と同じ字", () => {
  const copy = readFileSync(join(ROOT, "test/helpers/vnode.ts"), "utf8");
  const original = readFileSync(join(ROOT, "test/web-components.test.ts"), "utf8");
  const names = [...copy.matchAll(/^export (?:const|function|type) (\w+)/gm)].map((m) => m[1] ?? "");
  assert.deepEqual([...names].sort(), ["El", "Fn", "Tree", "VNode", "expand", "find", "one", "textOf"]);
  for (const name of names) assert.equal(declText(copy, name), declText(original, name), `${name}: 元と違う。test/web-components.test.ts から写し直す`);
});

test("web next: 見張りが効く事（悪い CSS・JS を渡すと問題を拾う）", () => {
  const known: ReadonlySet<string> = new Set(["--ink", "--s1"]);
  const bad: Array<[string, RegExp]> = [
    [".n-x { color: #fff; }", /色の値/],
    [".n-x { background: rgba(0,0,0,.5); }", /色の値/],
    [".n-x { color: white; }", /色の値/],
    [".n-x { width: 12px; }", /単位付きの数 12px/],
    [".n-x { transition: opacity 200ms; }", /単位付きの数 200ms/],
    [".n-x:hover { color: var(--ink); }", /の外の :hover/],
    [".n-x { color: var(--nope); }", /に無い変数 --nope/],
    ["@import url(x.css);", /at-rule @import/],
    ["@font-face { font-family: x; }", /at-rule @font-face/],
  ];
  for (const [css, want] of bad) {
    const problems = valueProblems("x.css", css, known);
    assert.equal(problems.length, 1, `${css}: ${problems.join(" / ")}`);
    assert.match(problems[0] ?? "", want, css);
  }
  // 拾わない物: 0px・%・単位の無い数・コメントの中・細かいポインタの中の :hover・media の条件の数
  const good = [
    ".n-x { margin: 0px; width: 50%; line-height: 1.7; color: var(--ink); }",
    "/* #fff 12px var(--nope) */ .n-x { padding: var(--s1); }",
    `@media ${FINE} { .n-x:hover { color: var(--ink); } }`,
    "@media (min-width: 1024px) { .n-x { margin: 0; } }",
  ];
  for (const css of good) assert.deepEqual(valueProblems("x.css", css, known), [], css);
  assert.equal(selectorProblems("x.css", ".c-x { margin: 0; }").length, 2);
  assert.equal(selectorProblems("x.css", ".n-x .c-y { margin: 0; }").length, 1);
  assert.equal(selectorProblems("x.css", ":root { --x: 0; }").length, 1);
  assert.deepEqual(selectorProblems("x.css", ".n-x > .n-y, .n-z:focus-visible { margin: 0; }"), []);
  // JS: 部品の中の document・時計、色の値、style、知らない import。入口は画面に触って良い
  const part = "n-part.js";
  assert.deepEqual(jsProblems(part, "export const a = () => document.body;"), [`${part}: document`]);
  assert.deepEqual(jsProblems(part, "export const a = () => setTimeout(f, 1);"), [`${part}: setTimeout`]);
  assert.deepEqual(jsProblems(part, 'export const c = "#123456";'), [`${part}: 色の値`]);
  assert.deepEqual(jsProblems(part, "el.style.color = x;"), [`${part}: .style`]);
  assert.deepEqual(jsProblems(part, "const t = html`<i style=${x}></i>`;"), [`${part}: style=`]);
  assert.deepEqual(jsProblems(part, 'import { h } from "./vendor-preact.js";'), [`${part}: import ./vendor-preact.js`]);
  assert.deepEqual(jsProblems(part, 'const m = import("./n-x.js");'), [`${part}: 動的な import`]);
  assert.deepEqual(jsProblems(part, '// document #fff\nimport { html } from "./c-lib.js";\nimport { a } from "./n-calc.js";'), []);
  assert.deepEqual(jsProblems("n-app.js", "render(x, document.getElementById(id));"), []);
  // 見えている所: n-app.js の決めた 4 つの文だけ通す（値の違う書き方・ほかの書き方・ほかのファイルの同じ行は拾う）
  assert.deepEqual(
    jsProblems("n-app.js", 'root.style.setProperty("--vvh", f.h + "px");\nroot.style.setProperty("--vvt", f.top + "px");\nroot.style.removeProperty("--vvh");\nroot.style.removeProperty("--vvt");'),
    [],
  );
  assert.deepEqual(jsProblems("n-app.js", 'root.style.setProperty("--vvh", "320px");'), ["n-app.js: .style"]);
  assert.deepEqual(jsProblems("n-app.js", "root.style.color = x;"), ["n-app.js: .style"]);
  assert.deepEqual(jsProblems("n-run.js", 'root.style.setProperty("--vvh", f.h + "px");'), ["n-run.js: .style"]);
  // from の無い import・動的な import・n-boot.js の import
  assert.deepEqual(importProblems("n-app.js", 'import "./c-talk.js";'), ["n-app.js: import ./c-talk.js"]);
  assert.deepEqual(importProblems("n-app.js", "import './shell.js';"), ["n-app.js: import ./shell.js"]);
  assert.deepEqual(importProblems("n-app.js", 'export { a } from "./vendor-htm.js";'), ["n-app.js: import ./vendor-htm.js"]);
  assert.deepEqual(importProblems("n-app.js", 'await import("./n-x.js");'), ["n-app.js: 動的な import"]);
  assert.deepEqual(importProblems("n-boot.js", 'import "./n-x.js";'), ["n-boot.js: import ./n-x.js"]);
  assert.deepEqual(importProblems("n-app.js", '// import "./shell.js"\nimport "./n-x.js";\nimport { html } from "./c-lib.js";'), []);
  // テーマの迂回（n-tokens.css の外）と !important（どこでも）
  assert.deepEqual(themeProblems("n-x.css", "@media (prefers-color-scheme: dark) { .n-x { color: var(--ink); } }"), ["n-x.css: prefers-color-scheme"]);
  assert.deepEqual(themeProblems("n-x.css", ".n-x { --ground: var(--surface); }"), ["n-x.css: トークンの宣言 --ground（.n-x）"]);
  assert.deepEqual(themeProblems("n-x.css", ".n-x { color: var(--ink) !important; }"), ["n-x.css: !important"]);
  assert.deepEqual(themeProblems("n-tokens.css", ":root { --x: 1px !important; }"), ["n-tokens.css: !important"]);
  assert.deepEqual(themeProblems("n-tokens.css", "@media (prefers-color-scheme: dark) { :root { --x: 1px; } }"), []);
  assert.deepEqual(themeProblems("n-x.css", "/* prefers-color-scheme !important */ .n-x { width: var(--x); }"), []);
  // 画面の大きさ・印刷の単位（n-tokens.css の中は可。% と media の条件は見ない）
  for (const unit of ["100vh", "100dvh", "50svh", "1lvh", "4vw", "2vmin", "3vmax", "1pt", "1cm", "1mm", "1in", "1pc", "-.5VH"]) {
    assert.equal(unitProblems("n-x.css", `.n-x { height: ${unit}; }`).length, 1, unit);
  }
  assert.deepEqual(unitProblems("n-tokens.css", ":root { --h: 100dvh; }"), []);
  assert.deepEqual(unitProblems("n-x.css", "@media (min-width: 40vw) { .n-x { width: 100%; } } /* 100vh */"), []);
});
