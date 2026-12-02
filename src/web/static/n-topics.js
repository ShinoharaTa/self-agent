// 新しい入口の話題のタブの面（docs/plan/web-ui-home.md §4.6 の N2a）: n-topic.js の topicsView が作った表を描く。props だけで描く（状態を持たない）。
// 頭の下に探す欄（打つと on.find(text)）。中身は 右腕の行（on.hand()）・入口の会話・待機・場所ごとの群・ほかのプロジェクト・足元の「ほか」。
// 行を押すと on.open(channelId)。cc: の行は取り込み（#/cc/<id>。§4.6 の N2d）へのリンク。済みの開け閉めは on.done(key)、ほかのプロジェクトは on.others()、足元の［設定］は on.look()。
// 探す欄の下の［話題を始める］（§4.6 の N2b）は on.start()、群の見出しの［+］は on.start(群の key)。閉じた後に始められなかった理由（view.startNote）は［話題を始める］の下に 1 行。`⋯`（N2c）は次の段で足す（押せない物は置かない）
import { html } from "./c-lib.js";
import { Icon } from "./n-icon.js";
import { OLD_SHELL, oldHref } from "./n-route.js";
import { DONE_MAX } from "./n-topic.js";
import { View } from "./n-view.js";

/** 行のクラス（字をつないで作らない） */
const ROW = { plain: { class: "n-tp-row" }, unread: { class: "n-tp-row n-tp-unread" }, done: { class: "n-tp-row n-tp-done" } };
/** 印のクラス */
const MARK = {
  turn: { class: "n-tp-mk n-tp-mk-turn" },
  stop: { class: "n-tp-mk n-tp-mk-stop" },
  run: { class: "n-tp-mk n-tp-mk-run" },
  queued: { class: "n-tp-mk n-tp-mk-queued" },
  limit: { class: "n-tp-mk n-tp-mk-limit" },
  unread: { class: "n-tp-mk n-tp-mk-unread" },
  done: { class: "n-tp-mk n-tp-mk-done" },
  idle: { class: "n-tp-mk" },
};
/** 開け閉めの矢印（開いている間は上向き） */
const CHEV = { closed: { class: "n-tp-chev" }, open: { class: "n-tp-chev n-tp-chev-open" } };
/** 足元の「ほか」の行き先（今の画面へ。会話ログは dev モードの時だけ） */
const OLD = [
  { href: oldHref("#/memories"), label: "記憶" },
  { href: oldHref("#/knowledge"), label: "ナレッジ" },
  { href: oldHref("#/usage"), label: "使用量" },
  { href: oldHref("#/status"), label: "状態" },
];
const DEVLOG = { href: oldHref("#/devlog"), label: "会話ログ" };

const markOf = (mark) => (Object.hasOwn(MARK, mark) ? MARK[mark] : MARK.idle).class;
// 未読の済みは未読の形（太字）。読んだ済みは題を薄く
const rowClass = (r) => (r.unread ? ROW.unread : r.done === true ? ROW.done : ROW.plain).class;

/** 行の中身（印・題・添え字・右の印） */
function rowInner(r) {
  return html`<span class=${markOf(r.mark)} aria-hidden="true"></span>
    <span class="n-tp-b">
      <span class="n-tp-t">${r.title}</span>
      ${r.sub ? html`<span class="n-tp-s">${r.unread ? html`<span class="n-vh">未読。</span>` : null}${r.sub}</span>` : r.unread ? html`<span class="n-vh">未読</span>` : null}
    </span>
    ${r.hand || r.pin
      ? html`<span class="n-tp-a">
          ${r.hand ? html`<span class="n-tp-by">右腕から</span>` : null}
          ${r.pin ? html`<span class="n-tp-pin" role="img" aria-label="留めている"><${Icon} name="pin" size="xs" /></span>` : null}
        </span>`
      : null}`;
}

/** 話題の 1 行（ch: はボタン、cc: は取り込みへのリンク） */
function topicRow(r, call) {
  const inner = rowInner(r);
  return html`<li key=${r.key}>
    ${r.href !== null
      ? html`<a class=${rowClass(r)} href=${r.href} data-k=${r.key}>${inner}</a>`
      : html`<button type="button" class=${rowClass(r)} data-k=${r.key} aria-current=${r.current ? "true" : undefined} onClick=${() => call("open", r.id)}>${inner}</button>`}
  </li>`;
}

const rows = (list, call) => html`<ul class="n-tp-list">${list.map((r) => topicRow(r, call))}</ul>`;

/** 右腕の行（右腕が無ければ押せない行と文） */
function handRow(h, call) {
  if (h.none) {
    return html`<div class="n-tp-hand n-tp-hand-none">
      <span class="n-tp-av" aria-hidden="true">右</span>
      <span class="n-tp-b"><span class="n-tp-t">右腕</span><span class="n-tp-s">${h.note}</span></span>
    </div>`;
  }
  return html`<button type="button" class="n-tp-hand" data-k="hand" aria-current=${h.current ? "true" : undefined} onClick=${() => call("hand")}>
    <span class="n-tp-av" aria-hidden="true">右</span>
    <span class="n-tp-b"><span class="n-tp-t">右腕</span><span class="n-tp-s">${h.sub}</span></span>
    ${h.mark !== "idle" ? html`<span class=${markOf(h.mark)} aria-hidden="true"></span>` : null}
  </button>`;
}

/** 開け閉めの見出し（済み・ほかのプロジェクト）。forced の間は押しても閉じない */
function foldHead(label, count, open, forced, onToggle) {
  return html`<button type="button" class="n-tp-fold" aria-expanded=${open ? "true" : "false"} aria-disabled=${forced ? "true" : undefined} onClick=${() => {
    if (!forced) onToggle();
  }}>
    <span>${label}</span>${typeof count === "number" ? html`<span class="n-tp-n n-num">${count}</span>` : null}
    <span class=${(open ? CHEV.open : CHEV.closed).class}><${Icon} name="down" size="xs" /></span>
  </button>`;
}

/** 群（見出し・行・足元の済み） */
function group(g, call) {
  const d = g.done;
  return html`<section key=${g.key} class="n-tp-sec" aria-label=${g.name}>
    ${g.add === true
      ? html`<h2 class="n-tp-h n-tp-h-add">${g.name}${g.empty ? html`<span>話題なし</span>` : null}
          <button type="button" class="n-tp-add" aria-label=${g.name + " で話題を始める"} onClick=${() => call("start", g.key)}><${Icon} name="plus" size="xs" /></button>
        </h2>`
      : html`<h2 class="n-tp-h">${g.name}${g.empty ? html`<span>話題なし</span>` : null}</h2>`}
    ${g.rows.length > 0 ? rows(g.rows, call) : null}
    ${d
      ? html`<div class="n-tp-dn">
          ${foldHead("済み", d.count, d.open, false, () => call("done", d.key))}
          ${d.open
            ? d.loading
              ? html`<p class="n-tp-msg" aria-busy="true">読み込み中</p>`
              : html`${d.rows.length > 0 ? rows(d.rows, call) : null}${d.more ? html`<p class="n-tp-msg">新しい ${DONE_MAX} 件を出しています</p>` : null}`
            : null}
        </div>`
      : null}
  </section>`;
}

/** 足元の「ほか」: 頭の下に 3 列の格子で ［設定］（この入口の明るさと色）と、今の画面の行き先（最後は今までの画面の入口） */
function more(dev, call) {
  const old = dev === true ? [...OLD, DEVLOG] : OLD;
  return html`<nav class="n-tp-more" aria-label="ほか">
    <h2 class="n-tp-h">ほか</h2>
    <div class="n-tp-grid">
      <button type="button" class="n-tp-go" onClick=${() => call("look")}>設定</button>
      ${old.map((o) => html`<a key=${o.href} class="n-tp-go" href=${o.href}>${o.label}</a>`)}
      <a class="n-tp-go" href=${OLD_SHELL}>今までの画面</a>
    </div>
  </nav>`;
}

/**
 * 話題のタブの面。view は topicsView の結果に、配線が dev（会話ログを出すか）を足した物（無ければ読み込み中）、
 * on = { find(text), open(channelId), hand(), done(key), others(), look(), start(place?) }
 */
export function Topics({ view, on }) {
  const v = view && typeof view === "object" ? view : { state: "wait", q: "" };
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  const find = html`<div class="n-tp-find">
    <label class="n-tp-search">
      <${Icon} name="search" size="s" />
      <input type="search" class="n-tp-q" placeholder="話題を探す" aria-label="話題を探す" autocomplete="off" enterkeyhint="search"
        value=${typeof v.q === "string" ? v.q : ""} onInput=${(event) => call("find", event.currentTarget.value)} />
    </label>
    <button type="button" class="n-tp-start" onClick=${() => call("start")}><${Icon} name="plus" size="s" />話題を始める</button>
    ${typeof v.startNote === "string" && v.startNote !== "" ? html`<p class="n-tp-start-note" role="alert">${v.startNote}</p>` : null}
  </div>`;
  if (v.state !== "ready") {
    return html`<${View} title="話題" drop=${find}><div class="n-tp"><p class="n-tp-msg" aria-busy="true">読み込み中</p>${more(v.dev, call)}</div><//>`;
  }
  const o = v.others;
  // 畳みは今の画面と同じ位置（畳んだ最初の群の所）
  const at = Number.isInteger(v.othersAt) ? v.othersAt : v.groups.length;
  return html`<${View} title="話題" drop=${find}>
    <div class="n-tp">
      <p class="n-tp-note" role="status">${v.note}</p>
      ${v.hand ? handRow(v.hand, call) : null}
      ${v.doors.length > 0 ? html`<section class="n-tp-sec n-tp-doors" aria-label="入口の会話">${rows(v.doors, call)}</section>` : null}
      ${v.waiting.length > 0
        ? html`<section class="n-tp-sec" aria-label="待機"><h2 class="n-tp-h"><b class="n-tp-hb">待機</b><span>次にやる事を選ぶ</span></h2>${rows(v.waiting, call)}</section>`
        : null}
      ${v.groups.slice(0, at).map((g) => group(g, call))}
      ${o
        ? html`<div key="others" class="n-tp-sec n-tp-others">
            ${foldHead(o.label, null, o.open, o.forced, () => call("others"))}
            ${o.open ? o.groups.map((g) => group(g, call)) : null}
          </div>`
        : null}
      ${v.groups.slice(at).map((g) => group(g, call))}
      ${more(v.dev, call)}
    </div>
  <//>`;
}
