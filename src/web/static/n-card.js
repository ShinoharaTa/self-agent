// 新しい入口の会話の中のカード（docs/plan/web-ui-home.md §4.6 の N1d）: n-ask.js の cardsView が作った形を描く。props だけで描く（状態を持たない）。
// 種類は 許可（［許可］［いつも許可］［断る］。［いつも許可］はルールが在る時だけ）・質問（問ごとの選択肢と「その他」・［答える］［やめる］）・締めの確認（候補を選ぶ・［全部登録］［選んだものを登録］［登録しない］）・
// 付け替えの提案（［替える］［このまま］）。止まったターンはカードにしない（今の画面と同じ）。一番上のカードだけ強い色（strong）。
// 押す・選ぶは on へ（送るか・押せるかは配線が決める）。送っている間（busy）はボタンも選びも disabled。「その他」の欄は制御しない（最初の字だけ defaultValue で入れ、いつも木に置いて hidden で隠す）
// あなたの番のカードの中（§4.6 の N3b）は CardBody: 頭の行を描かず、中身とボタンだけ（種類・場所・待ち始めは番のカードの頭が持つ）。許可・質問の残り時間だけは先頭に 1 行（今の殻と同じ。締め・付け替えの右の字は出さない）
import { html } from "./c-lib.js";
import { BOTH_PLACES, MOVE_TEXT, OTHER_MAX, PERMISSION_NOTE, QUESTION_NOTE } from "./n-ask.js";

/** 種類の字 */
const KIND = Object.freeze({ permission: "許可", question: "質問", close: "締めの確認", move: "付け替えの提案" });
/** 押せない理由（送っている間） */
const SENDING = "答えを送っています";

/** カードの枠のクラス（字をつないで作らない） */
const BOX = { plain: { class: "n-card" }, strong: { class: "n-card n-card-strong" } };
/** 番のカードの中に置く時の枠（地は番のカードの物） */
const BARE = { plain: { class: "n-card-bare" }, strong: { class: "n-card-bare n-card-strong" } };
/** ボタンのクラス（p = 主・n = ふつう・q = 控えめ） */
const BTN = { p: { class: "n-card-btn n-card-btn-p" }, n: { class: "n-card-btn" }, q: { class: "n-card-btn n-card-btn-q" } };

const str = (value) => (typeof value === "string" ? value : "");

/** ボタン（busy か off の間は disabled。title に押せない理由） */
function Btn({ kind, label, busy, off, reason, press }) {
  const disabled = busy === true || off === true;
  return html`<button type="button" class=${(BTN[kind] || BTN.n).class} disabled=${disabled} title=${disabled ? (busy === true ? SENDING : reason) || undefined : undefined} onClick=${press}>${label}</button>`;
}

/** 枠（頭の行: 種類 · あなたの番 と右の字。urgent なら右の字に印）。card.bare なら頭の行を描かない */
function Frame({ card, label, side, urgent, children }) {
  if (card.bare === true) {
    const left = (card.kind === "permission" || card.kind === "question") && side ? html`<p class="n-card-left" data-urgent=${urgent ? "true" : undefined}>${side}</p>` : null;
    return html`<div class=${card.strong === true ? BARE.strong.class : BARE.plain.class} data-kind=${card.kind}>${left}${children}</div>`;
  }
  return html`<section class=${card.strong === true ? BOX.strong.class : BOX.plain.class} aria-label=${label} data-kind=${card.kind}>
    <p class="n-card-h">
      <span class="n-card-kd">${KIND[card.kind] || ""}</span>
      <span aria-hidden="true">·</span><span>あなたの番</span>
      ${side ? html`<span class="n-card-side" data-urgent=${urgent ? "true" : undefined}>${side}</span>` : null}
    </p>
    ${children}
  </section>`;
}

/** 許可 */
function Permission({ card, on }) {
  const busy = card.busy === true;
  const rule = str(card.rule);
  return html`<${Frame} card=${card} label="許可の要求" side=${card.left} urgent=${card.urgent === true}>
    <p class="n-card-q"><span class="n-card-mono">${str(card.tool)}</span> を使って良いですか</p>
    ${card.mode ? html`<p class="n-card-sub">${card.mode}</p>` : null}
    <pre class="n-card-code">${str(card.summary)}</pre>
    ${rule === "" ? null : html`<p class="n-card-sub">いつも許可: <code class="n-card-mono">${rule}</code>${card.ruleNote ? "（" + card.ruleNote + "）" : ""}</p>`}
    <div class="n-card-acts">
      <${Btn} kind="p" label="許可" busy=${busy} press=${() => on("permit", card.id, "allow")} />
      ${rule === "" ? null : html`<${Btn} kind="n" label="いつも許可" busy=${busy} press=${() => on("permit", card.id, "always")} />`}
      <${Btn} kind="q" label="断る" busy=${busy} press=${() => on("permit", card.id, "deny")} />
    </div>
    <p class="n-card-note">${PERMISSION_NOTE}</p>
  <//>`;
}

/** 質問の 1 問（fieldset。選択肢と「その他」は label が包む行、「その他」の欄は選んだ時だけ見える） */
function questionSet(card, q, index, on) {
  const busy = card.busy === true;
  const type = q.multi ? "checkbox" : "radio";
  const name = "n-q-" + card.id + "-" + index;
  const picked = Array.isArray(q.picked) ? q.picked : [];
  const options = Array.isArray(q.options) ? q.options : [];
  return html`<fieldset key=${"q" + index} class="n-card-set" disabled=${busy}>
    <legend class="n-card-lg">${str(q.legend)}</legend>
    <p class="n-card-q">${str(q.text)}</p>
    ${q.multi ? html`<p class="n-card-sub">いくつでも選べます</p>` : null}
    ${options.map(
      (o, i) => html`<label key=${"o" + i} class="n-card-opt">
        <input class="n-card-in" type=${type} name=${name} checked=${q.other !== true && picked.includes(o.label)} onChange=${(event) => on("pick", card.id, index, o.label, event.currentTarget.checked)} />
        <span class="n-card-ot"><span class="n-card-ol">${o.label}</span>${o.description ? html`<span class="n-card-od">${o.description}</span>` : null}</span>
      </label>`,
    )}
    <label key="other" class="n-card-opt">
      <input class="n-card-in" type=${type} name=${name} checked=${q.other === true} onChange=${(event) => on("pickOther", card.id, index, event.currentTarget.checked)} />
      <span class="n-card-ot"><span class="n-card-ol">その他</span></span>
    </label>
    <textarea key="field" class="n-card-other" rows="2" maxlength=${OTHER_MAX} aria-label=${"その他の答え（" + str(q.legend) + "）"} hidden=${q.other !== true}
      defaultValue=${str(q.otherText)} onInput=${(event) => on("other", card.id, index, event.currentTarget.value)}></textarea>
  </fieldset>`;
}

/** 質問 */
function Question({ card, on }) {
  const busy = card.busy === true;
  const questions = Array.isArray(card.questions) ? card.questions : [];
  return html`<${Frame} card=${card} label="質問" side=${card.left} urgent=${card.urgent === true}>
    ${questions.map((q, i) => questionSet(card, q || {}, i, on))}
    <div class="n-card-acts">
      <${Btn} kind="p" label="答える" busy=${busy} off=${card.ready !== true} reason="すべての問に答えると押せます" press=${() => on("answer", card.id)} />
      <${Btn} kind="q" label="やめる" busy=${busy} press=${() => on("dismiss", card.id)} />
    </div>
    <p class="n-card-note">${QUESTION_NOTE}</p>
  <//>`;
}

/** 締めの確認 */
function Close({ card, on }) {
  const busy = card.busy === true;
  const tasks = Array.isArray(card.tasks) ? card.tasks : [];
  const picked = Array.isArray(card.picked) ? card.picked : [];
  return html`<${Frame} card=${card} label="締めの確認" side=${BOTH_PLACES}>
    <p class="n-card-q">この話題を締めますか</p>
    ${card.summary ? html`<p class="n-card-sum">${card.summary}</p>` : null}
    <fieldset class="n-card-set" disabled=${busy}>
      <legend class="n-card-lg">タスクにする候補</legend>
      ${tasks.length === 0
        ? html`<p class="n-card-sub">やることの候補はありません。</p>`
        : tasks.map(
            (text, i) => html`<label key=${"t" + i} class="n-card-opt">
              <input class="n-card-in" type="checkbox" checked=${picked.includes(i)} onChange=${(event) => on("task", i, event.currentTarget.checked)} />
              <span class="n-card-ot"><span class="n-card-ol">${text}</span></span>
            </label>`,
          )}
    </fieldset>
    <div class="n-card-acts">
      ${tasks.length === 0
        ? null
        : [
            html`<${Btn} key="all" kind="p" label="全部登録" busy=${busy} press=${() => on("close", "all")} />`,
            html`<${Btn} key="picked" kind="n" label="選んだものを登録" busy=${busy} off=${picked.length === 0} reason="候補を選ぶと押せます" press=${() => on("close", "picked")} />`,
          ]}
      <${Btn} key="none" kind=${tasks.length === 0 ? "p" : "q"} label="登録しない" busy=${busy} press=${() => on("close", "none")} />
    </div>
  <//>`;
}

/** 付け替えの提案 */
function Move({ card, on }) {
  const busy = card.busy === true;
  return html`<${Frame} card=${card} label="付け替えの提案" side=${BOTH_PLACES}>
    <p class="n-card-q">場所を替えますか</p>
    <dl class="n-card-dl">
      <div class="n-card-dr"><dt class="n-card-dt">今の場所</dt><dd class="n-card-dd">${card.from}</dd></div>
      <div class="n-card-dr"><dt class="n-card-dt">替える先</dt><dd class="n-card-dd">${card.to}</dd></div>
    </dl>
    <p class="n-card-sub">${MOVE_TEXT}</p>
    <div class="n-card-acts">
      <${Btn} kind="p" label="替える" busy=${busy} press=${() => on("move", card.id, "accept")} />
      <${Btn} kind="q" label="このまま" busy=${busy} press=${() => on("move", card.id, "keep")} />
    </div>
  <//>`;
}

const KINDS = { permission: Permission, question: Question, close: Close, move: Move };

/**
 * カードの並び（空なら出さない）。on(name, ...args) は 押す・選ぶ を配線へ渡す口（name は permit・answer・dismiss・pick・pickOther・other・task・close・move）
 */
export function Cards({ cards, on }) {
  if (!Array.isArray(cards) || cards.length === 0) return null;
  const call = typeof on === "function" ? on : () => undefined;
  return html`<div class="n-cards">
    ${cards.map((card) => {
      const Kind = card && Object.hasOwn(KINDS, card.kind) ? KINDS[card.kind] : null;
      return Kind === null ? null : html`<${Kind} key=${card.key} card=${card} on=${call} />`;
    })}
  </div>`;
}

/** 番のカードの中の 1 枚（頭の行なし）。card は cardsView の 1 枚、on は Cards と同じ口 */
export function CardBody({ card, on }) {
  const Kind = card && typeof card === "object" && Object.hasOwn(KINDS, card.kind) ? KINDS[card.kind] : null;
  if (Kind === null) return null;
  return html`<${Kind} card=${{ ...card, bare: true }} on=${typeof on === "function" ? on : () => undefined} />`;
}
