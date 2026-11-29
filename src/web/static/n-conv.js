// 新しい入口の会話の面（docs/plan/web-ui-home.md §4.6 の N1a-4）: n-talk.js の talkView が作った表を描く。props だけで描く（状態を持たない）。
// 行は ol と li（key は行の id）。自分の行は解析せず字のまま、返事は文の木（Md）。手順の開閉は details が持つ。札を押すと on.open(チャンネルの番号)、［右腕を開く］は on.hand()
import { html } from "./c-lib.js";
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
  if (r.kind === "me") return html`<li key=${r.key} class="n-conv-me"><span class="n-conv-who">あなた</span><p class="n-conv-mt">${r.text}</p></li>`;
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

/** 会話の面。view は talkView の結果（無ければ読み込み中）、on = { open(id), hand() } */
export function Conv({ view, on }) {
  const v = view && typeof view === "object" ? view : { state: "wait", title: "会話" };
  const h = on || {};
  const open = (id) => {
    if (typeof h.open === "function") h.open(id);
  };
  let body;
  if (v.state === "ready") {
    const rows = Array.isArray(v.rows) ? v.rows : [];
    body = html`<div class="n-conv">
      ${intro(v.intro)}
      ${rows.length > 0 ? html`<ol class="n-conv-rows">${rows.map((r) => row(r, v.names, open))}</ol>` : null}
      ${v.empty === true ? html`<p class="n-conv-msg">まだ何も書かれていません。</p>` : null}
    </div>`;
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
