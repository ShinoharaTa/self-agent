// 新しい入口の「話題を始める」の中身（docs/plan/web-ui-home.md §4.6 の N2b）: n-start.js の startView が作った形を描く。props だけで描く（状態を持たない）。
// 場所（2 列の札と 1 行）・最初の一言・モデル（口が在る時だけ。名前の下に「この場所の既定」）。題名の欄は無い。［始める］は押して入る画面の下（StartFoot）。
// textarea は制御しない（value を渡さない。変換中の字と caret を壊さない。開いた時の一言だけ defaultValue）。打つと on.input(text)、場所・モデルを選ぶと on.place(id)・on.model(id)、送ると on.submit()。
// 送っている間（view.busy）は一言と札も disabled
import { html } from "./c-lib.js";
import { Picks } from "./n-pick.js";
import { INPUT_HARD_MAX } from "./n-send.js";

/** 字数のクラス（超えたら太字。字をつないで作らない） */
const COUNT = { plain: { class: "n-new-count n-num" }, over: { class: "n-new-count n-num n-new-over" } };
/** form の id（［始める］は form の外に在り、form 属性で指す） */
const FORM = "n-new-form";

/** 中身。view は startView の結果（無ければ何も描かない）、on = { place(id), model(id), input(text), submit() } */
export function Start({ view, on }) {
  if (!view || typeof view !== "object") return null;
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  // Ctrl+Enter・⌘+Enter で送る（ただの Enter は改行。変換の確定中は何もしない。今の画面と同じ）
  const keyDown = (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      call("submit");
    }
  };
  const count = view.count && typeof view.count === "object" ? view.count : null;
  const bad = view.field === "text";
  const busy = view.busy === true;
  return html`<form id=${FORM} class="n-new" noValidate onSubmit=${(event) => {
    event.preventDefault();
    call("submit");
  }}>
    <${Picks} legend="場所" name="n-new-place" value=${view.place} options=${view.places} columns=${2} disabled=${busy} onPick=${(id) => call("place", id)}
      after=${html`<p class="n-new-hint">${view.hint}</p>`} />
    <div class="n-new-field">
      <label class="n-new-lb" for="n-new-text">最初の一言</label>
      <textarea id="n-new-text" class="n-new-ta" rows="4" maxlength=${INPUT_HARD_MAX} defaultValue=${typeof view.initial === "string" ? view.initial : ""} disabled=${busy} placeholder="例: 明細の検索を速くしたい" autocomplete="off"
        aria-invalid=${bad ? "true" : undefined} aria-describedby=${view.error ? "n-new-err" : undefined}
        onInput=${(event) => call("input", event.currentTarget.value)}
        onKeyDown=${keyDown}></textarea>
      ${count ? html`<p class=${count.over === true ? COUNT.over.class : COUNT.plain.class}>${count.text}</p>` : null}
      ${view.error ? html`<p id="n-new-err" class="n-new-err" role="alert">${view.error}</p>` : null}
    </div>
    ${Array.isArray(view.models)
      ? html`<${Picks} legend="モデル" name="n-new-model" value=${view.model} options=${view.models} columns=${view.models.length <= 3 ? 3 : 2} disabled=${busy} onPick=${(id) => call("model", id)} />`
      : null}
  </form>`;
}

/** 押して入る画面の下の［始める］（送っている間は disabled で「始めています」） */
export function StartFoot({ view }) {
  const busy = !!(view && view.busy === true);
  return html`<div class="n-new-foot">
    <button type="submit" form=${FORM} class="n-new-go" disabled=${busy}>${busy ? "始めています" : "始める"}</button>
  </div>`;
}
