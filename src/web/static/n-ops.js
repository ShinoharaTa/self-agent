// 新しい入口の「この話題」の 1 枚の中身（docs/plan/web-ui-home.md §2.4 の 5〜7・§4.6 の N2c）: n-op.js の opsView が作った表を描く。props だけで描く（状態を持たない）。
// 上に話題の題。操作の行（待ちにする・閉じる・会話を新しくする・モデルを変える）は押すと on.act(key)。閉じる・新しくする・モデルを変えるは配線がその行に確かめを出し、
// 確かめの［やめる］で on.keep()・確かめの押す字で on.yes(key)（モデルを変えるはモデルの行を押して on.yes("model", モデルの key)）。
// 押せない行は disabled で、理由をその下に 1 行。押した行の結果と失敗はその下に 1 行（結果は role=status、失敗は role=alert）。
// 「場所を替える」（Place。§4.6 の N2c）も同じ形と部品で描く。
// 許可のモード（プロジェクトのセッションだけ）は選ぶ札で、選ぶと on.mode(id)。リンク（ページを開く・Discord で開く）は新しいタブで、Claude Code のチャンネルの「今までの画面で開く」は同じタブで開く
import { html } from "./c-lib.js";
import { Icon } from "./n-icon.js";
import { Picks } from "./n-pick.js";

/** 1 行のクラス（字をつないで作らない） */
const MSG = { ok: { class: "n-ops-msg" }, err: { class: "n-ops-msg n-ops-err" } };
const BTN = { plain: { class: "n-ops-btn" }, yes: { class: "n-ops-btn n-ops-yes" } };

/** 押した行の 1 行 */
function msgLine(m) {
  if (!m || typeof m !== "object" || typeof m.text !== "string") return null;
  const err = m.kind === "err";
  return html`<p class=${err ? MSG.err.class : MSG.ok.class} role=${err ? "alert" : "status"}>${m.text}</p>`;
}

/** 確かめ（題・対象・本文・［やめる］と押す字）。choices があれば押す字の代わりにその行を並べ、押すと on.yes(key, 行の key)。今の行は押せず「今のモデル」 */
function askBlock(ask, call) {
  const choices = Array.isArray(ask.choices) ? ask.choices : null;
  return html`<div class="n-ops-ask" role="group" aria-label=${ask.title}>
    <p class="n-ops-q">${ask.title}</p>
    ${ask.target ? html`<p class="n-ops-target">${ask.target}</p>` : null}
    <p class="n-ops-body">${ask.body}</p>
    ${choices
      ? html`<ul class="n-ops-choices" aria-label="モデル">
          ${choices.map(
            (c) => html`<li key=${c.key} data-k=${"model-" + c.key}>
              <button type="button" class=${BTN.plain.class} disabled=${c.now === true} onClick=${() => call("yes", ask.key, c.key)}>${c.label}</button>
              ${c.now === true ? html`<p class="n-ops-why">今のモデル</p>` : null}
            </li>`,
          )}
        </ul>`
      : null}
    <div class="n-ops-acts">
      <button type="button" class=${BTN.plain.class} onClick=${() => call("keep")}>やめる</button>
      ${choices ? null : html`<button type="button" class=${BTN.yes.class} onClick=${() => call("yes", ask.key)}>${ask.ok}</button>`}
    </div>
  </div>`;
}

/** 操作の 1 行（確かめの間は、ボタンの代わりに確かめ） */
function actRow(a, ask, call) {
  return html`<li key=${a.key} data-k=${a.key}>
    ${a.ask && ask && ask.key === a.key
      ? askBlock(ask, call)
      : html`<button type="button" class=${BTN.plain.class} disabled=${a.off === true} onClick=${() => call("act", a.key)}>${a.label}</button>
          ${a.off === true && a.why ? html`<p class="n-ops-why">${a.why}</p>` : null}`}
    ${msgLine(a.msg)}
  </li>`;
}

/** 中身。view は opsView の結果（無ければ読み込み中）、on = { act(key), keep(), yes(key, choice?), mode(id) } */
export function Ops({ view, on }) {
  const v = view && typeof view === "object" ? view : { state: "wait" };
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  if (v.state === "missing") return html`<div class="n-ops"><p class="n-ops-note">この話題は開けません。</p></div>`;
  if (v.state !== "ready") return html`<div class="n-ops"><p class="n-ops-note" aria-busy="true">読み込み中</p></div>`;
  const acts = Array.isArray(v.acts) ? v.acts : [];
  const links = Array.isArray(v.links) ? v.links : [];
  const mode = v.mode && typeof v.mode === "object" ? v.mode : null;
  return html`<div class="n-ops">
    <p class="n-ops-for">${v.title}</p>
    ${acts.length > 0 ? html`<ul class="n-ops-list" aria-label="この話題の操作">${acts.map((a) => actRow(a, v.ask, call))}</ul>` : null}
    ${mode
      ? html`<div data-k="mode">
          <${Picks} legend="許可のモード" name="n-ops-mode" value=${mode.value} options=${mode.options} columns=${1} disabled=${mode.off === true} onPick=${(id) => call("mode", id)}
            after=${html`${mode.off === true && mode.why ? html`<p class="n-ops-why">${mode.why}</p>` : null}${msgLine(mode.msg)}`} />
        </div>`
      : null}
    ${links.length > 0
      ? html`<ul class="n-ops-links">
          ${links.map(
            (l) => html`<li key=${l.key}>${l.here === true
              ? html`<a class="n-ops-link" href=${l.href}><span>${l.label}</span><${Icon} name="next" size="s" /></a>`
              : html`<a class="n-ops-link" href=${l.href} target="_blank" rel="noreferrer"><span>${l.label}</span><${Icon} name="out" size="s" /></a>`}</li>`,
          )}
        </ul>`
      : null}
  </div>`;
}

/**
 * 「場所を替える」の中身（§4.6 の N2c）。view は n-place.js の placeView の結果（無ければ読み込み中）、on = { pick(id), keep(), yes(id) }。
 * 上に話題の題、変えられない時はその理由。場所の行は押すと on.pick(id)（配線がその行に確かめを出す）。今の場所は押せず「今の場所」。受け付けた字と失敗は場所の下に 1 行
 */
export function Place({ view, on }) {
  const v = view && typeof view === "object" ? view : { state: "wait" };
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  if (v.state === "missing") return html`<div class="n-ops"><p class="n-ops-note">この話題は場所を変えられません</p></div>`;
  if (v.state !== "ready") return html`<div class="n-ops"><p class="n-ops-note" aria-busy="true">読み込み中</p></div>`;
  const places = Array.isArray(v.places) ? v.places : [];
  return html`<div class="n-ops">
    <div>
      <p class="n-ops-for">${v.title}</p>
      ${v.why ? html`<p class="n-ops-why">${v.why}</p>` : null}
    </div>
    <ul class="n-ops-list" aria-label="場所">
      ${places.map(
        (x) => html`<li key=${x.id} data-k=${x.id}>
          ${v.ask && v.ask.key === x.id
            ? askBlock(v.ask, call)
            : html`<button type="button" class=${BTN.plain.class} disabled=${x.off === true} onClick=${() => call("pick", x.id)}>${x.label}</button>
                ${x.now === true ? html`<p class="n-ops-why">今の場所</p>` : null}`}
        </li>`,
      )}
    </ul>
    ${msgLine(v.msg)}
  </div>`;
}
