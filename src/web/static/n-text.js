// 新しい入口の文の解釈（docs/plan/web-ui-home.md §4.4 の P2b）: 返事の最小限の Markdown をブロックの木と行の中の節に分け、本文の話題への札（<#番号>）の番号を拾う。
// 純粋な関数だけ。画面の物に触らず、html の字を組み立てない（木だけを返し、描くのは部品）。読み込んだだけでは何も起きない。import は無い。
// 写した元: c-talk.js（parseBlocks・parseInline・splitLinks。正規表現は元のまま）・shell.js（cardIds）。足したのは引用・表・札の 3 つ。
// 札の番号から題名を引くのはここではしない（会話を描く段の入口が話題の一覧から引く）

/** 本文から拾う札の数（shell.js の cardIds と同じ数） */
export const REF_MAX = 5;
/** 表にする列の数の上限（各行を見出しの列の数まで埋めるので、列が多いと木が入力の 2 乗に膨らむ。超えたら段落の行） */
export const TABLE_MAX_COLS = 20;

// ===== 返事の最小限の Markdown（c-talk.js と同じ。足したのは引用・表） =====
// 見出し（# 〜 ###）・太字 **x**・箇条書き（- * と 1.。入れ子は 1 段まで）・フェンス ```（情報文字列は使わない）・
// インラインコード `x`・リンク（http(s) の URL だけ）・引用（> 。1 段だけ）・表（見出しの行と区切りの行で始まる）・札 <#番号>。
// 画像・HTML はそのまま文字。閉じない ** も文字のまま。閉じないフェンスは末尾までコード
const FENCE_RE = /^\s*```/;
const FENCE_CLOSE_RE = /^\s*```\s*$/;
const HEADING_RE = /^#{1,3}[ \t]+(\S.*)$/;
const ITEM_RE = /^([ \t]*)([-*]|\d{1,9}\.)[ \t]+(\S.*)$/;
const QUOTE_RE = /^[ \t]{0,3}>[ \t]?(.*)$/;
// 逆斜線の付かない縦棒（\| はセルの字の縦棒）
const PIPE_RE = /(?<!\\)\|/;
const DELIM_RE = /^:?-+:?$/;

/**
 * 本文をブロックに分ける。{ type: "paragraph"|"heading"|"code", text }・{ type: "list", ordered, start, items: [{ text, children }] }・
 * { type: "quote", blocks }（中に quote は入らない）・{ type: "table", head, align, rows }（セルは文字列。head・align・rows の各行は同じ長さ）
 */
export function parseBlocks(text) {
  return parseLines(String(text).replace(/\r\n?/g, "\n").split("\n"), false);
}

/** 行の配列をブロックに分ける。quoted は引用の中（中では引用を見ない） */
function parseLines(lines, quoted) {
  const blocks = [];
  let para = [];
  let list = null;
  const flushPara = () => {
    if (para.length > 0) blocks.push({ type: "paragraph", text: para.join("\n") });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(list);
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE_RE.test(line)) {
      // 閉じないフェンスは末尾までコード
      let end = i + 1;
      while (end < lines.length && !FENCE_CLOSE_RE.test(lines[end])) end++;
      flushPara();
      flushList();
      blocks.push({ type: "code", text: lines.slice(i + 1, end).join("\n") });
      i = end;
      continue;
    }
    if (line.trim() === "") {
      flushPara();
      flushList();
      continue;
    }
    if (!quoted && QUOTE_RE.test(line)) {
      // 続いている引用の行をまとめ、> と後ろの空白 1 つを外した行をもう一度分ける
      let end = i;
      const inner = [];
      let m;
      while (end < lines.length && (m = QUOTE_RE.exec(lines[end])) !== null) {
        inner.push(m[1]);
        end++;
      }
      const body = parseLines(inner, true);
      if (body.length > 0) {
        flushPara();
        flushList();
        blocks.push({ type: "quote", blocks: body });
      } else {
        // 中身が無い（> だけの行）なら段落の行にする（字を落とさない）
        flushList();
        // 1 行ずつ足す（行がとても多いと、引数に広げる形は呼び出しの深さを超える）
        for (let k = i; k < end; k++) para.push(lines[k]);
      }
      i = end - 1;
      continue;
    }
    const heading = HEADING_RE.exec(line);
    if (heading) {
      flushPara();
      flushList();
      blocks.push({ type: "heading", text: heading[1].trim() });
      continue;
    }
    const item = ITEM_RE.exec(line);
    if (item) {
      flushPara();
      const ordered = item[2] !== "-" && item[2] !== "*";
      const nested = item[1].replace(/\t/g, "  ").length >= 2 && list !== null && list.items.length > 0;
      if (nested) {
        // 入れ子は 1 段まで（それより深いものも同じ段）
        const parent = list.items[list.items.length - 1];
        if (!parent.children) parent.children = { ordered, start: ordered ? Number.parseInt(item[2], 10) : 1, items: [] };
        parent.children.items.push({ text: item[3] });
        continue;
      }
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { type: "list", ordered, start: ordered ? Number.parseInt(item[2], 10) : 1, items: [] };
      list.items.push({ text: item[3], children: null });
      continue;
    }
    const table = tableAt(lines, i);
    if (table) {
      // 段落の途中からでも始まる（「説明:」の次の行にすぐ書かれる表）
      flushPara();
      flushList();
      blocks.push(table.block);
      i = table.end - 1;
      continue;
    }
    // 箇条書きの後の地の行は段落にする（項目の続きとはみなさない）
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return blocks;
}

/**
 * i 行目から始まる表。見出しの行（逆斜線の付かない縦棒を含む）と次の区切りの行（縦棒を含み、セルが全部 :?-+:?）のセルの数が同じで、
 * TABLE_MAX_COLS 以下なら { block, end }（end は表の次の行）。そうでなければ null
 */
function tableAt(lines, i) {
  const delimLine = lines[i + 1];
  if (delimLine === undefined || !PIPE_RE.test(lines[i]) || !delimLine.includes("|")) return null;
  const head = splitCells(lines[i]);
  if (head.length > TABLE_MAX_COLS) return null;
  const delims = splitCells(delimLine);
  // セルに分けると必ず 1 つ以上になる
  if (head.length !== delims.length || !delims.every((c) => DELIM_RE.test(c))) return null;
  const rows = [];
  let end = i + 2;
  // 本体は縦棒を含み、フェンス・引用・見出し・箇条書きの形でない行が続く間（空の行は縦棒を含まないのでここで終わる。終えた行は次のブロックになる）
  while (end < lines.length && PIPE_RE.test(lines[end]) && !startsBlock(lines[end])) {
    const cells = splitCells(lines[end]);
    rows.push(head.map((_, k) => (k < cells.length ? cells[k] : "")));
    end++;
  }
  return { block: { type: "table", head, align: delims.map(alignOf), rows }, end };
}

/** フェンス・引用・見出し・箇条書きの形の行（ブロックの判定と同じ正規表現） */
function startsBlock(line) {
  return FENCE_RE.test(line) || QUOTE_RE.test(line) || HEADING_RE.test(line) || ITEM_RE.test(line);
}

/** 表の 1 行をセルの字に分ける（前後の空白・頭の縦棒 1 つ・末尾の逆斜線の付かない縦棒 1 つを外し、逆斜線の付かない縦棒で分け、\| を | に戻す） */
function splitCells(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

/** 区切りのセルの揃え（:-- は left、:-: は center、--: は right、--- は null） */
function alignOf(cell) {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  if (left && right) return "center";
  if (left) return "left";
  if (right) return "right";
  return null;
}

/**
 * 1 行の中の記法。{ type: "text"|"strong"|"code"|"link", text } と { type: "ref", id, text }（text は元の <#番号>）の配列。
 * 左から先に始まるものを取るので、URL の中の ** や ` で URL は切れず、コード・太字の中の <#番号> は札にしない。太字の中の URL は splitLinks で分ける
 */
export function parseInline(text) {
  const out = [];
  const re = /`([^`\n]+)`|\*\*([^*\n](?:[^\n]*?[^*\n])??)\*\*|(https?:\/\/[^\s<>]+)|<#([1-9]\d*)>/g;
  let last = 0;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) out.push({ type: "text", text: text.slice(last, match.index) });
    if (match[1] !== undefined) out.push({ type: "code", text: match[1] });
    else if (match[2] !== undefined) out.push({ type: "strong", text: match[2] });
    else if (match[3] !== undefined) out.push({ type: "link", text: match[3] });
    else out.push({ type: "ref", id: match[4], text: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push({ type: "text", text: text.slice(last) });
  return out;
}

/** 太字の中の URL を分ける（c-talk.js と同じ）。[{ type: "text"|"link", text }]。空の文字の項は作らない */
export function splitLinks(text) {
  const parts = [];
  const re = /https?:\/\/[^\s<>]+/g;
  let last = 0;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) parts.push({ type: "text", text: text.slice(last, match.index) });
    parts.push({ type: "link", text: match[0] });
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ type: "text", text: text.slice(last) });
  return parts;
}

// ===== 札（shell.js の cardIds） =====

/**
 * 本文の <#番号> の番号（文字列）。出た順・同じ番号は 1 つ・先頭 max 個（<#012> は拾わない）。
 * max が 1 以上の整数でない（0・負・小数・文字列・null）ときは、渡さないときと同じ REF_MAX
 */
export function refIds(text, max = REF_MAX) {
  const limit = Number.isInteger(max) && max >= 1 ? max : REF_MAX;
  const ids = [];
  for (const m of String(text || "").matchAll(/<#([1-9]\d*)>/g)) {
    if (!ids.includes(m[1])) ids.push(m[1]);
    if (ids.length === limit) break;
  }
  return ids;
}
