// 新しい入口の会話の面（docs/plan/web-ui-home.md §4.6 の N1a-4・N1a-5）: n-talk.js の talkView が作った表を描く。props だけで描く（状態を持たない）。
// 行は ol と li（key は行の id）。自分の行は解析せず字のまま、返事は文の木（Md）。手順の開閉は details が持つ。札を押すと on.open(チャンネルの番号)、［右腕を開く］は on.hand()。
// 読めた会話だけ: 上端の行（［前の会話を読む］は on.older()・読んでいる間は同じボタンが「読み込み中」で押せない）、「↓ 新しい返事」は on.end()、縦に送る箱の scroll は on.scroll({ scrollTop, clientHeight, scrollHeight })。
// §4.6 の N1b-2: 送っている最中の仮の行は「あなた」の後ろに「送っています」。入力欄（Compose。view.compose が在る時だけ）は箱の外の foot に置き、打つ・送る・鍵は on.input・on.send・on.key へ。
// §4.6 の N1b-3: 入力欄の焦点の出入りは on.focus()・on.blur() へ
import { html } from "./c-lib.js";
import { Compose } from "./n-compose.js";
import { Md } from "./n-md.js";
import { View } from "./n-view.js";

/** 知らせの行のクラス（改行を含む知らせは左寄せ。字をつないで作らない） */
const NOTE = { line: { class: "n-conv-note" }, block: { class: "n-conv-note n-conv-nb" } };

/** 止まった印（字の前の小さい四角。読み上げには出さない） */
const mark = (end) => (end.tone === "stop" ? html`<span class="n-conv-mk" aria-hidden="true"></span>` : null);

/** 終わり方の 1 行。手順が在れば details（summary の字に「 · 手順 n」） */
function endRow(end) {
  if (!end || typeof end !== "object") return null;
  const steps = Array.isArray(end.steps) ? end.steps : [];
  if (steps.length === 0) return html`<p class="n-conv-end">${mark(end)}${end.text}</p>`;
  return html`<details class="n-conv-steps">
    <summary class="n-conv-sum"><span class="n-conv-end">${mark(end)}${end.text} · 手順 ${steps.length}</span></summary>
    <ol class="n-conv-sl">${steps.map((step) => html`<li>${step}</li>`)}</ol>
  </details>`;
}

/** 札（ほかの話題へ）。題は 1 行で省き、下の行に場所・状態 */
function refList(refs, open) {
  if (!Array.isArray(refs) || refs.length === 0) return null;
  return html`<ul class="n-conv-refs">
    ${refs.map(
      (ref) => html`<li key=${ref.id}>
        <button type="button" class="n-ref" onClick=${() => open(ref.id)}>
          <span class="n-ref-b"><span class="n-ref-t">${ref.title}</span>${ref.meta ? html`<span class="n-ref-m">${ref.meta}</span>` : null}</span>
          <span class="n-ref-go" aria-hidden="true">›</span>
        </button>
      </li>`,
    )}
  </ul>`;
}

/** 1 行 */
function row(r, names, open) {
  if (r.kind === "me") {
    // 仮の行も文の見た目は同じ（薄くしない。読める事が先）
    return html`<li key=${r.key} class="n-conv-me"><span class="n-conv-who">あなた${r.pending === true ? html`<span class="n-conv-state">送っています</span>` : null}</span><p class="n-conv-mt">${r.text}</p></li>`;
  }
  if (r.kind === "ai") {
    return html`<li key=${r.key} class="n-conv-ai">
      <span class="n-vh">返事</span>
      ${Array.isArray(r.blocks) && r.blocks.length > 0 ? html`<${Md} blocks=${r.blocks} names=${names} />` : null}
      ${endRow(r.end)}
      ${refList(r.refs, open)}
    </li>`;
  }
  if (r.kind === "note") {
    return html`<li key=${r.key} class=${r.block === true ? NOTE.block.class : NOTE.line.class}>
      <p class="n-conv-nt">${r.text}${r.time ? html`<span class="n-conv-time">${r.time}</span>` : null}</p>
      ${refList(r.refs, open)}
    </li>`;
  }
  if (r.kind === "cut") return html`<li key=${r.key} class="n-conv-cut">${r.text}</li>`;
  return null;
}

/** 読み込み中の上端のボタンのクラス（字をつないで作らない） */
const WAIT = { class: "n-conv-btn n-conv-wait" };

/**
 * 上端の行（"more" = ボタン・"busy" = 同じボタンのまま字を「読み込み中」にし、aria-disabled を付けて押しても何も呼ばない・ほかは出さない）。
 * 押した後も同じ要素なので焦点が落ちない（disabled は付けない）。替わっても高さは同じ
 */
function olderRow(older, call) {
  if (older === "more") return html`<div class="n-conv-top"><button key="older" type="button" class="n-conv-btn" onClick=${() => call("older")}>前の会話を読む</button></div>`;
  if (older === "busy") return html`<div class="n-conv-top"><button key="older" type="button" class=${WAIT.class} aria-disabled="true">読み込み中</button></div>`;
  return null;
}

/** 箱の今（scroll の event から。数でない値はそのまま渡す。判断は配線） */
const boxOf = (event) => {
  const el = event && event.currentTarget;
  return el ? { scrollTop: el.scrollTop, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight } : null;
};

/** 会話の頭（右腕は印・名前・1 文、話題は 人格 · 場所 · 始めた日 と題） */
function intro(i) {
  if (!i || typeof i !== "object") return null;
  if (i.kind === "hand") {
    return html`<header class="n-conv-intro n-conv-hand">
      <span class="n-conv-av" aria-hidden="true">右</span>
      <div class="n-conv-hb"><h2 class="n-conv-name">${i.name}</h2><p class="n-conv-about">${i.text}</p></div>
    </header>`;
  }
  return html`<header class="n-conv-intro">
    ${i.meta ? html`<p class="n-conv-meta">${i.meta}</p>` : null}
    <h2 class="n-conv-title">${i.title}</h2>
  </header>`;
}

/** 会話の面。view は talkView の結果に配線が below・compose を足した物（無ければ読み込み中）、on = { open(id), hand(), older(), end(), scroll(box), input(id, text), send(id), key(id, k) → boolean, focus(), blur() } */
export function Conv({ view, on }) {
  const v = view && typeof view === "object" ? view : { state: "wait", title: "会話" };
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  const open = (id) => {
    if (typeof h.open === "function") h.open(id);
  };
  let body;
  if (v.state === "ready") {
    const rows = Array.isArray(v.rows) ? v.rows : [];
    body = html`<div class="n-conv">
      ${olderRow(v.older, call)}
      ${intro(v.intro)}
      ${rows.length > 0 ? html`<ol class="n-conv-rows">${rows.map((r) => row(r, v.names, open))}</ol>` : null}
      ${v.empty === true ? html`<p class="n-conv-msg">まだ何も書かれていません。</p>` : null}
    </div>`;
    const over = v.below === true
      ? html`<button type="button" class="n-conv-new" onClick=${() => call("end")}><span aria-hidden="true">↓</span> 新しい返事</button>`
      : null;
    const compose = v.compose && typeof v.compose === "object"
      ? html`<${Compose} view=${v.compose} on=${{ input: (id, text) => call("input", id, text), send: (id) => call("send", id), key: (id, k) => typeof h.key === "function" && h.key(id, k) === true, focus: () => call("focus"), blur: () => call("blur") }} />`
      : null;
    return html`<${View} title=${v.title || "会話"} onScroll=${(event) => call("scroll", boxOf(event))} over=${over} foot=${compose}>${body}<//>`;
  } else if (v.state === "missing") {
    body = html`<div class="n-conv">
      <p class="n-conv-msg">${v.id === null ? "開ける会話がありません。" : "この話題は開けません。"}</p>
      ${v.canHand === true ? html`<button type="button" class="n-conv-btn" onClick=${() => typeof h.hand === "function" && h.hand()}>右腕を開く</button>` : null}
    </div>`;
  } else {
    body = html`<div class="n-conv"><p class="n-conv-msg" aria-busy="true">読み込み中</p></div>`;
  }
  return html`<${View} title=${v.title || "会話"}>${body}<//>`;
}
