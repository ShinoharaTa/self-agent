// 新しい入口の会話の頭の `⋯` と小さい一覧（docs/plan/web-ui-home.md §2.1 の「小さい物」・§4.6 の N2c）。下から出るシートにせず、ボタンのすぐ下に重ねる。props だけで描く（状態を持たない）。
// 開いている間は、一覧の後ろに画面を覆う透明の幕を敷き、幕を押すと on.off()（一覧の外を押すと閉じる）。行を押すと on.go(key)。Esc は配線（n-run.js の keyDown）が閉じる。
// 開いている間の Tab・Shift+Tab は `⋯` と押せる行の間で回し、一覧の外へ出さない
import { html } from "./c-lib.js";
import { Icon } from "./n-icon.js";

/** 押せない行のクラス（理由を下に添える。字をつないで作らない） */
const ROW = { plain: { class: "n-more-row" }, off: { class: "n-more-row n-more-off" } };

/**
 * more は { open, items: [{ key, label, off?, why? }] }（無ければ描かない）。off の行は押せず、why（字）を名前の下に小さく添える。
 * on = { toggle(), off(), go(key) }
 */
export function More({ more, on }) {
  if (!more || typeof more !== "object") return null;
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  const open = more.open === true;
  const items = Array.isArray(more.items) ? more.items.filter((i) => i && typeof i.key === "string") : [];
  // Tab を `⋯` と押せる行の間で回す（端で反対の端へ。焦点が中に無ければ何もしない）
  const trap = (event) => {
    if (!open || event.key !== "Tab") return;
    const all = [...event.currentTarget.querySelectorAll("button:not(:disabled)")];
    const at = all.indexOf(event.target);
    if (all.length === 0 || at < 0) return;
    const next = event.shiftKey ? (at === 0 ? all.length - 1 : at - 1) : at === all.length - 1 ? 0 : at + 1;
    event.preventDefault();
    all[next].focus();
  };
  return html`<div class="n-more" onKeyDown=${trap}>
    <button type="button" class="n-more-btn" aria-label="ほかの操作" aria-expanded=${open ? "true" : "false"} aria-controls="n-more-list" onClick=${() => call("toggle")}>
      <${Icon} name="more" />
    </button>
    ${open
      ? html`<div class="n-more-scrim" aria-hidden="true" onClick=${() => call("off")}></div>
          <div id="n-more-list" class="n-more-list">
            ${items.map(
              (i) => html`<button key=${i.key} type="button" class=${i.off === true ? ROW.off.class : ROW.plain.class} data-k=${i.key} disabled=${i.off === true} onClick=${() => call("go", i.key)}>
                <span class="n-more-lb">${i.label}</span>
                ${i.off === true && typeof i.why === "string" && i.why !== "" ? html`<span class="n-more-why">${i.why}</span>` : null}
              </button>`,
            )}
          </div>`
      : null}
  </div>`;
}
