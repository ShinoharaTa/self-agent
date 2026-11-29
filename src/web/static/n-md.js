// 新しい入口の文の木を描く部品（docs/plan/web-ui-home.md §4.6 の N1a-3）: n-text.js の parseBlocks の木と、行の中の parseInline の節を描く。props だけで描く。
// 解析は呼ぶ側（ここは木を受け取るだけ）。html の字は組み立てず、本文は字の子として渡す。リンクの href は木が link と決めた字だけ。
// 壊れた木（配列でない・知らない type・欄が無い）は、その節を描かずに進む（投げない）。まだどの画面からも呼ばない
import { html } from "./c-lib.js";
import { parseInline, splitLinks } from "./n-text.js";

/** 表のセルの揃えのクラス（left と揃えなしは付けない。字をつないで作らない） */
const ALIGN = { center: { class: "n-md-c" }, right: { class: "n-md-r" } };

const str = (value) => (typeof value === "string" ? value : "");

/** 札の題（names に空でない文字列で在る時だけ。ほかは null） */
function nameOf(names, id) {
  const name = names && typeof names === "object" && Object.hasOwn(names, id) ? names[id] : null;
  return typeof name === "string" && name !== "" ? name : null;
}

/** 札の字: 引けたら「題」（押せない字）、引けなければ元の <#番号> */
const refText = (part, names) => {
  const name = nameOf(names, part.id);
  return name === null ? part.text : `「${name}」`;
};

/** リンク（href と字は同じ URL） */
const link = (url) => html`<a class="n-md-a" href=${url} target="_blank" rel="noopener noreferrer">${url}</a>`;

/** 1 行の中の節（字・太字・行の中のコード・リンク・札）。太字の中の URL もリンクにする */
function inline(text, names) {
  return parseInline(str(text)).map((part) => {
    if (part.type === "strong") return html`<strong>${splitLinks(part.text).map((p) => (p.type === "link" ? link(p.text) : p.text))}</strong>`;
    if (part.type === "code") return html`<code class="n-md-c1">${part.text}</code>`;
    if (part.type === "link") return link(part.text);
    if (part.type === "ref") return refText(part, names);
    return part.text;
  });
}

/** 行の中の節を、描いた時の字だけにする（狭い幅の表で、セルの前に出す見出しの字） */
const plainOf = (text, names) => parseInline(str(text)).map((part) => (part.type === "ref" ? refText(part, names) : part.text)).join("");

/** 箇条書き。nested は入れ子の中（その中の入れ子は描かない。入れ子は 1 段） */
function list(block, names, nested) {
  if (!block || typeof block !== "object" || !Array.isArray(block.items)) return null;
  const items = block.items.map((item) =>
    item && typeof item === "object" ? html`<li>${inline(item.text, names)}${nested ? null : list(item.children, names, true)}</li>` : null,
  );
  if (block.ordered !== true) return html`<ul class="n-md-ul">${items}</ul>`;
  // 番号は 1 の時もそのまま渡す（同じ位置の ol の start を外すと、Preact が空の字を書いて 0 から数える）。整数でなければ属性なし
  const start = Number.isInteger(block.start) ? block.start : undefined;
  return html`<ol class="n-md-ol" start=${start}>${items}</ol>`;
}

/** 表。列の数は見出しの数（行ごとに同じ）。本体の行が無ければ tbody を出さない */
function table(block, names) {
  if (!Array.isArray(block.head) || block.head.length === 0) return null;
  const align = Array.isArray(block.align) ? block.align : [];
  const cls = (k) => (typeof align[k] === "string" && Object.hasOwn(ALIGN, align[k]) ? ALIGN[align[k]].class : undefined);
  const labels = block.head.map((cell) => plainOf(cell, names));
  const rows = Array.isArray(block.rows) ? block.rows.filter(Array.isArray) : [];
  return html`<div class="n-md-tw"><table class="n-md-t">
    <thead><tr>${block.head.map((cell, k) => html`<th scope="col" class=${cls(k)}>${inline(cell, names)}</th>`)}</tr></thead>
    ${rows.length > 0 ? html`<tbody>${rows.map((row) => html`<tr>${labels.map((label, k) => html`<td class=${cls(k)} data-l=${label}>${inline(row[k], names)}</td>`)}</tr>`)}</tbody>` : null}
  </table></div>`;
}

/** 1 つのブロック。quoted は引用の中（中の引用は描かない。木の決まりで入らない） */
function block(b, names, quoted) {
  if (!b || typeof b !== "object") return null;
  if (b.type === "paragraph") return html`<p class="n-md-p">${inline(b.text, names)}</p>`;
  if (b.type === "heading") return html`<h3 class="n-md-h">${inline(b.text, names)}</h3>`;
  // コードの中は解釈しない。横に送れる面なので、キーボードでも送れるよう焦点を受ける
  if (b.type === "code") return html`<pre class="n-md-pre" tabindex="0"><code>${str(b.text)}</code></pre>`;
  if (b.type === "list") return list(b, names, false);
  if (b.type === "quote") return quoted || !Array.isArray(b.blocks) ? null : html`<blockquote class="n-md-q">${blocksOf(b.blocks, names, true)}</blockquote>`;
  if (b.type === "table") return table(b, names);
  return null;
}

const blocksOf = (blocks, names, quoted) => (Array.isArray(blocks) ? blocks.map((b) => block(b, names, quoted)) : []);

/** 本文の木（parseBlocks の返す配列）。names は { [番号]: 題 }（本文の <#番号> を題に替える表。無ければ元の字） */
export function Md({ blocks, names }) {
  return html`<div class="n-md">${blocksOf(blocks, names, false)}</div>`;
}
