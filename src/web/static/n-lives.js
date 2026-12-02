// 新しい入口の右の柱の「動いている」の札（docs/plan/web-ui-home.md §4.6 の N6b。1024px 以上だけ。あなたの番の面の下）: n-live.js の livesView に配線が form を足した表を描く。props だけで描く（状態を持たない）。
// 札は 印・題（押すと on.open(id)）・［止める］（on.stop(id)。押している間は「止めています」で押せない）・直近 3 行・いま · 経過・入力欄の上の 1 行・小さい入力欄。札の下に順番待ちの行と利用枠待ちの行（#483。押すと on.open(id)）。
// 入力欄は会話の入力欄（n-compose.js）と同じく制御しない（字を書くのは n-app.js）。id は n-lv-ta-<会話の id>（会話の入力欄の n-compose-ta-<id> と別）。打つ・鍵・押すは会話の id を付けて on.input・on.key・on.send へ。
// 札の form が null の時は入力欄を出さない（その会話の入力欄が真ん中に出ている・まだ読めていない）。経過の字は 1 秒ごとに替わるので aria-live を付けない
import { html } from "./c-lib.js";
import { Icon } from "./n-icon.js";
import { INPUT_HARD_MAX } from "./n-send.js";

/** 札が 1 枚も無く、順番待ちも無い時の字 */
export const CARDS_EMPTY = "いま動いている話題はありません。";

/** 行のクラス（自分の行は弱い字。字をつないで作らない） */
const LINE = { me: { class: "n-lv-l n-lv-me" }, ai: { class: "n-lv-l" } };
/** 待ちの行の印のクラス（順番待ち = 点線の輪・利用枠待ち = --stop の輪） */
const WAIT_MK = { queued: { class: "n-live-mk n-live-mk-wait" }, limit: { class: "n-live-mk n-live-mk-limit" } };
/** 字数のクラス（超えたら太字） */
const COUNT = { plain: { class: "n-lv-count n-num" }, over: { class: "n-lv-count n-num n-lv-over" } };

/** ［止める］（stop が null なら出さない。会話の尾の［止める］と同じ見た目と決まり） */
function stopButton(id, stop, call) {
  if (!stop || typeof stop !== "object") return null;
  const busy = stop.busy === true;
  return html`<button type="button" class="n-live-stop" disabled=${busy} onClick=${() => call("stop", id)}>${busy ? "止めています" : "止める"}</button>`;
}

/** 小さい入力欄（form は composeView の結果。kind が input の時だけ） */
function field(form, call, key) {
  if (!form || typeof form !== "object" || form.kind !== "input") return null;
  const id = form.id;
  const keyDown = (event) => {
    const k = { key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, composing: event.isComposing || event.keyCode === 229 };
    if (key(id, k)) event.preventDefault();
  };
  const count = form.count && typeof form.count === "object" ? form.count : null;
  return html`<div class="n-lv-f">
    <label class="n-vh" for=${"n-lv-ta-" + id}>${form.label}</label>
    <textarea id=${"n-lv-ta-" + id} class="n-lv-ta" rows="1" maxlength=${INPUT_HARD_MAX} placeholder=${form.placeholder} enterkeyhint=${form.hint} autocomplete="off"
      onInput=${(event) => call("input", id, event.currentTarget.value)}
      onKeyDown=${keyDown}></textarea>
    <button type="button" class="n-lv-send" aria-label="送る" aria-disabled=${form.gate === "ok" ? "false" : "true"} title=${form.gate === "ok" ? undefined : form.title || undefined}
      onMouseDown=${(event) => event.preventDefault()}
      onClick=${() => call("send", id)}><${Icon} name="send" /></button>
  </div>
  ${count ? html`<p class=${count.over === true ? COUNT.over.class : COUNT.plain.class}>${count.text}</p>` : null}`;
}

/** 1 枚の札 */
function card(c, call, key) {
  const lines = Array.isArray(c.lines) ? c.lines : [];
  return html`<li key=${c.id} class="n-lv-card" data-k=${c.id}>
    <div class="n-lv-top">
      <span class="n-live-mk" aria-hidden="true"></span>
      <button type="button" class="n-lv-t" onClick=${() => call("open", c.id)}>${c.title}</button>
      ${stopButton(c.id, c.stop, call)}
    </div>
    ${lines.length > 0 ? html`<div class="n-lv-log">${lines.map((l) => html`<p key=${l.key} class=${l.me ? LINE.me.class : LINE.ai.class}>${l.me ? "あなた: " : ""}${l.text}</p>`)}</div>` : null}
    <p class="n-lv-now"><span class="n-lv-nt">${c.now}</span><span class="n-lv-el">· <span class="n-num">${c.elapsed}</span></span></p>
    ${c.form && c.form.note ? html`<p class="n-lv-note" role="alert">${c.form.note}</p>` : null}
    ${field(c.form, call, key)}
  </li>`;
}

/**
 * 右の柱の札の節。view は livesView の結果に、札ごとの form（composeView の結果か null）を足した物（null なら描かない）。
 * on = { open(id), stop(id), input(id, text), send(id), key(id, k) → boolean }
 */
export function Lives({ view, on }) {
  if (!view || typeof view !== "object") return null;
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  const key = (id, k) => typeof h.key === "function" && h.key(id, k) === true;
  const cards = Array.isArray(view.cards) ? view.cards : [];
  const waits = Array.isArray(view.waits) ? view.waits : [];
  return html`<section class="n-lv" aria-labelledby="n-lv-h">
    <h2 id="n-lv-h" class="n-lv-h">動いている<span class="n-lv-n n-num">${cards.length}</span>${waits.length > 0 ? html`<span class="n-lv-n">· 待ち <span class="n-num">${waits.length}</span></span>` : null}</h2>
    ${cards.length === 0 && waits.length === 0 ? html`<p class="n-lv-empty">${CARDS_EMPTY}</p>` : null}
    ${cards.length > 0 ? html`<ul class="n-lv-list">${cards.map((c) => card(c, call, key))}</ul>` : null}
    ${waits.length > 0
      ? html`<ul class="n-lv-waits" aria-label="待ち">
          ${waits.map((w) => html`<li key=${w.id}><button type="button" class="n-lv-wait" onClick=${() => call("open", w.id)}>
            <span class=${(w.limit ? WAIT_MK.limit : WAIT_MK.queued).class} aria-hidden="true"></span><span class="n-lv-wt">${w.title}</span><span class="n-lv-wq">${w.limit || "順番待ち"}</span>
          </button></li>`)}
        </ul>`
      : null}
  </section>`;
}
