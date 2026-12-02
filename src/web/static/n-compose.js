// 新しい入口の入力欄（docs/plan/web-ui-home.md §4.6 の N1b-1）: n-send.js の composeView が作った形を描く。props だけで描く（状態を持たない）。
// textarea は制御しない（value を渡さない。変換中の字と caret を壊さない）。字を欄に書くのも、伸びの写し（div.n-compose-grow の data-v）を書くのも n-app.js で、部品は書かない。
// 打つ・鍵・押す は会話の id を付けて on に渡し、送れるか・Enter で送るかは配線が決める
import { html } from "./c-lib.js";
import { Icon } from "./n-icon.js";
import { INPUT_HARD_MAX } from "./n-send.js";

/** 字数のクラス（超えたら太字。字をつないで作らない） */
const COUNT = { plain: { class: "n-compose-count n-num" }, over: { class: "n-compose-count n-num n-compose-over" } };

/** 入力欄。view は composeView の結果（null は描かない）、on = { input(id, text), send(id), key(id, k) → boolean, focus(), blur() }（focus・blur は無ければ呼ばない） */
export function Compose({ view, on }) {
  if (!view || typeof view !== "object") return null;
  const h = on || {};
  if (view.kind === "old") {
    return html`<div class="n-compose">
      <p class="n-compose-old">${view.text}<a class="n-compose-link" href=${view.href}>${view.link}</a></p>
    </div>`;
  }
  if (view.kind !== "input") return null;
  const id = view.id;
  const call = (name, ...args) => (typeof h[name] === "function" ? h[name](...args) : undefined);
  const keyDown = (event) => {
    const k = { key: event.key, shift: event.shiftKey, ctrl: event.ctrlKey, meta: event.metaKey, composing: event.isComposing || event.keyCode === 229 };
    if (call("key", id, k)) event.preventDefault();
  };
  const count = view.count && typeof view.count === "object" ? view.count : null;
  return html`<div class="n-compose">
    <div class="n-compose-in">
      ${view.note ? html`<p class="n-compose-note" role="alert">${view.note}</p>` : null}
      <div class="n-compose-box">
        <label class="n-vh" for=${"n-compose-ta-" + id}>${view.label}</label>
        <div class="n-compose-grow">
          <textarea id=${"n-compose-ta-" + id} class="n-compose-ta" rows="1" maxlength=${INPUT_HARD_MAX} placeholder=${view.placeholder} enterkeyhint=${view.hint} autocomplete="off"
            onInput=${(event) => call("input", id, event.currentTarget.value)}
            onKeyDown=${keyDown}
            onFocus=${() => call("focus")}
            onBlur=${() => call("blur")}></textarea>
        </div>
        <button type="button" class="n-compose-send" aria-label="送る" aria-disabled=${view.gate === "ok" ? "false" : "true"} title=${view.gate === "ok" ? undefined : view.title || undefined}
          onMouseDown=${(event) => event.preventDefault()}
          onClick=${() => call("send", id)}><${Icon} name="send" /></button>
      </div>
      ${count ? html`<p class=${count.over === true ? COUNT.over.class : COUNT.plain.class}>${count.text}</p>` : null}
    </div>
  </div>`;
}
