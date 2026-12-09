// 新しい入口の設定の中身（docs/plan/web-ui-home.md §4.5 の N0b）: 明るさ（1 列）と色の組（2 列・見本の丸）。説明の文は足さない。props だけで描く。
// 「場所」の節（docs/plan/models.md の PR-4。#451）: 場所の札・既定のモデルの札・担当の表示名・［保存］・結果の 1 行。形は n-place-set.js の placeSetView。
// 表示名の欄は制御しない（value を渡さない。変換中の字を壊さない。読んだ値だけ defaultValue で、読み直すたびに key で作り直す）
import { html } from "./c-lib.js";
import { Picks } from "./n-pick.js";
import { COLORS, THEMES } from "./n-pref.js";

/** 結果の 1 行のクラス（字をつないで作らない） */
const MSG = { ok: { class: "n-look-msg" }, err: { class: "n-look-msg n-look-err" } };
const FORM = "n-look-place";

/** 場所の節。view は placeSetView の結果（無ければ出さない）、on = { place(id), model(id), label(text), save() } */
function Places({ view, on }) {
  if (!view || typeof view !== "object") return null;
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  const busy = view.busy === true;
  const ready = view.state === "ready";
  const msg = view.msg;
  return html`<section class="n-look-places" aria-labelledby="n-look-places-h">
    <h2 id="n-look-places-h" class="n-look-h">場所の担当</h2>
    <${Picks} legend="場所" name="n-look-place" value=${view.place} options=${view.places} columns=${2} disabled=${busy} onPick=${(id) => call("place", id)} />
    ${view.state === "wait" ? html`<p class="n-look-wait" aria-busy="true">読み込み中</p>` : null}
    ${ready
      ? html`<form id=${FORM} class="n-look-form" noValidate onSubmit=${(event) => {
          event.preventDefault();
          call("save");
        }}>
          <div class="n-look-field">
            <label class="n-look-lb" for="n-look-label">担当の表示名</label>
            <input key=${view.place + ":" + view.ver} id="n-look-label" class="n-look-in" type="text" defaultValue=${view.initial} disabled=${busy} placeholder="例: 家計係" autocomplete="off"
              aria-describedby=${msg ? "n-look-msg" : undefined} onInput=${(event) => call("label", event.currentTarget.value)} />
          </div>
          ${Array.isArray(view.models)
            ? html`<${Picks} legend="既定のモデル" name="n-look-model" value=${view.model} options=${view.models} columns=${2} disabled=${busy} onPick=${(id) => call("model", id)} />`
            : null}
          <button type="submit" class="n-look-save" disabled=${busy}>${busy ? "保存しています" : "保存"}</button>
        </form>`
      : null}
    ${msg ? html`<p id="n-look-msg" class=${msg.kind === "err" ? MSG.err.class : MSG.ok.class} role=${msg.kind === "err" ? "alert" : "status"}>${msg.text}</p>` : null}
  </section>`;
}

/** theme・color は今の id。選ぶと onTheme(id)・onColor(id)。places・placeOn は場所の節（無ければ出さない） */
export function Look({ theme, color, onTheme, onColor, places, placeOn }) {
  return html`<div class="n-look">
    <${Picks} legend="明るさ" name="n-theme" value=${theme} options=${THEMES} columns=${1} onPick=${onTheme} />
    <${Picks} legend="色" name="n-color" value=${color} options=${COLORS} columns=${2} swatch=${true} onPick=${onColor} />
    <${Places} view=${places} on=${placeOn} />
  </div>`;
}
