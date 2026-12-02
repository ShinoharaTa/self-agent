// 新しい入口の会話の面（docs/plan/web-ui-home.md §4.6 の N1a-4・N1a-5）: n-talk.js の talkView が作った表を描く。props だけで描く（状態を持たない）。
// 行は ol と li（key は行の id）。自分の行は解析せず字のまま、返事は文の木（Md）。手順の開閉は details が持つ。札を押すと on.open(チャンネルの番号)、［右腕を開く］は on.hand()。
// 読めた会話だけ: 上端の行（［前の会話を読む］は on.older()・読んでいる間は同じボタンが「読み込み中」で押せない）、「↓ 新しい返事」は on.end()、縦に送る箱の scroll は on.scroll({ scrollTop, clientHeight, scrollHeight })。
// §4.6 の N1b-2: 送っている最中の仮の行は「あなた」の後ろに「送っています」。入力欄（Compose。view.compose が在る時だけ）は箱の外の foot に置き、打つ・送る・鍵は on.input・on.send・on.key へ。
// §4.6 の N1b-3: 入力欄の焦点の出入りは on.focus()・on.blur() へ
// §4.6 の N1c: 読めた会話の行の後ろに尾（「動いている」行と［止める］・順番待ちの文・［続ける］・利用枠待ちの文と［やり直さない］（#483。on.noretry(id)））。頭の題の右に「動いている N · 待ち N」（押すと on.live()）、開いている間は頭の下に一覧（行は on.goLive(id)、［止める］は on.stop(id)）。
// ［止める］・［続ける］は押している間 disabled。経過の字は 1 秒ごとに替わるので aria-live を付けない
// §4.6 の N1d: 行と尾の間にカード（n-card.js の Cards。view.cards）。押す・選ぶは on.card(name, ...args) へ
// §4.6 の N5: 頭のすぐ下に 1 段（Strip。view.strip は n-strip.js の stripView。右腕 → 留めた話題 → 仮の 1 つ。横に送る）。札を押すと on.open(チャンネルの番号)。どの状態の会話でも出す
// §4.6 の N2c: 読めた会話の頭の右端に `⋯`（n-more.js の More。view.more）。押すと on.more()、一覧の外は on.moreOff()、行は on.moreGo(key)
import { html } from "./c-lib.js";
import { Cards } from "./n-card.js";
import { Compose } from "./n-compose.js";
import { Icon } from "./n-icon.js";
import { Md } from "./n-md.js";
import { More } from "./n-more.js";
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

/** 動いている印（明滅する輪）・順番待ちの印（点線の輪）・利用枠待ちの印（--stop の輪。#483）のクラス（字をつないで作らない） */
const LIVE_MK = { run: { class: "n-live-mk" }, wait: { class: "n-live-mk n-live-mk-wait" }, limit: { class: "n-live-mk n-live-mk-limit" } };

/** ［止める］（stop が null なら出さない。busy の間は「止めています」で押せない） */
function stopButton(id, stop, call) {
  if (!stop || typeof stop !== "object") return null;
  const busy = stop.busy === true;
  return html`<button type="button" class="n-live-stop" disabled=${busy} onClick=${() => call("stop", id)}>${busy ? "止めています" : "止める"}</button>`;
}

/** 頭の「動いている N · 待ち N」（live が null なら出さない。どちらかが 0 ならその片方だけ） */
function liveToggle(live, call) {
  if (!live || typeof live !== "object") return null;
  return html`<button type="button" class="n-live-tog" aria-expanded=${live.open === true ? "true" : "false"} aria-controls="n-live-list" onClick=${() => call("live")}>
    ${live.run > 0 ? html`<span class=${LIVE_MK.run.class} aria-hidden="true"></span><span>動いている <b class="n-num">${live.run}</b></span>` : null}
    ${live.run > 0 && live.wait > 0 ? html`<span aria-hidden="true">·</span>` : null}
    ${live.wait > 0 ? html`<span>待ち <b class="n-num">${live.wait}</b></span>` : null}
    <${Icon} name="down" size="xs" />
  </button>`;
}

/** 頭の下の一覧（開いている時だけ）。行は 印・題・経過 と いま・手順の数、動いている行の右に［止める］ */
function liveList(live, call) {
  if (!live || typeof live !== "object" || live.open !== true) return null;
  const rows = Array.isArray(live.rows) ? live.rows : [];
  return html`<div id="n-live-list" class="n-live-list">
    <ul class="n-live-rows" aria-label="動いている話題">
      ${rows.map(
        (r) => html`<li key=${r.id} class="n-live-row">
          <button type="button" class="n-live-go" onClick=${() => call("goLive", r.id)}>
            <span class=${r.kind === "run" ? LIVE_MK.run.class : LIVE_MK.wait.class} aria-hidden="true"></span>
            <span class="n-live-t">${r.title}</span>
            <span class="n-live-r n-num">${r.elapsed || ""}</span>
            <span class="n-live-now">${r.now}</span>
            <span class="n-live-r">${typeof r.steps === "number" ? html`手順 <span class="n-num">${r.steps}</span>` : ""}</span>
          </button>
          ${stopButton(r.id, r.stop, call)}
        </li>`,
      )}
    </ul>
  </div>`;
}

/** 会話の尾（tail が null なら出さない）: 「動いている」行（印・いま · 経過 · 手順 n・［止める］）・順番待ちの文・［続ける］か［もう一度送る］・利用枠待ちの文と［やり直さない］（押している間は「取り消しています」で押せない。文が null なら返事の下にボタンだけ） */
function tailRow(tail, id, call) {
  if (!tail || typeof tail !== "object") return null;
  const run = tail.run && typeof tail.run === "object" ? tail.run : null;
  const cont = tail.cont && typeof tail.cont === "object" ? tail.cont : null;
  const limit = tail.limit && typeof tail.limit === "object" ? tail.limit : null;
  return html`<div class="n-live-tail">
    ${run
      ? html`<div class="n-live-line" role="group" aria-label="動いている">
          <span class=${LIVE_MK.run.class} aria-hidden="true"></span>
          <p class="n-live-tx"><span class="n-live-now">${run.now}</span><span class="n-live-meta">· <span class="n-num">${run.elapsed}</span> · 手順 <span class="n-num">${run.steps}</span></span></p>
          ${stopButton(id, run.stop, call)}
        </div>`
      : null}
    ${tail.wait ? html`<p class="n-live-wait"><span class=${LIVE_MK.wait.class} aria-hidden="true"></span>${tail.wait}</p>` : null}
    ${cont ? html`<div class="n-live-cont"><button type="button" class="n-conv-btn" disabled=${cont.busy === true} onClick=${() => call("cont", id)}>${cont.kind === "resend" ? "もう一度送る" : "続ける"}</button></div>` : null}
    ${limit && typeof limit.text !== "string"
      ? html`<div class="n-live-cont n-live-nr"><button type="button" class="n-live-stop" disabled=${limit.busy === true} onClick=${() => call("noretry", id)}>${limit.busy === true ? "取り消しています" : "やり直さない"}</button></div>`
      : limit
      ? html`<div class="n-live-limit" role="group" aria-label="利用枠待ち">
          <span class=${LIVE_MK.limit.class} aria-hidden="true"></span>
          <p class="n-live-lt">${limit.text}</p>
          <button type="button" class="n-live-stop" disabled=${limit.busy === true} onClick=${() => call("noretry", id)}>${limit.busy === true ? "取り消しています" : "やり直さない"}</button>
        </div>`
      : null}
  </div>`;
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

/** 1 段の印のクラス（話題のタブと同じ見た目。字をつないで作らない） */
const STRIP_MK = Object.freeze({
  turn: { class: "n-tp-mk n-tp-mk-turn" },
  stop: { class: "n-tp-mk n-tp-mk-stop" },
  run: { class: "n-tp-mk n-tp-mk-run" },
  queued: { class: "n-tp-mk n-tp-mk-queued" },
  limit: { class: "n-tp-mk n-tp-mk-limit" },
  unread: { class: "n-tp-mk n-tp-mk-unread" },
  done: { class: "n-tp-mk n-tp-mk-done" },
  idle: { class: "n-tp-mk" },
});
/** 右腕・札のクラス（字をつないで作らない） */
const STRIP_CHIP = { hand: { class: "n-strip-chip n-strip-hand" }, plain: { class: "n-strip-chip" } };

/** 1 段（items が空なら出さない）。押すと onOpen(チャンネル)。今の会話の札は aria-current */
function Strip({ items, onOpen }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return html`<nav class="n-strip" aria-label="右腕と留めた話題">
    ${items.map((it) => {
      const hand = it.kind === "hand";
      const mk = hand && it.mark === "idle" ? null : html`<span class=${(STRIP_MK[it.mark] || STRIP_MK.idle).class} aria-hidden="true"></span>`;
      return html`<button key=${it.key} type="button" class=${hand ? STRIP_CHIP.hand.class : STRIP_CHIP.plain.class} aria-current=${it.current ? "true" : undefined} aria-label=${it.label} onClick=${() => onOpen && onOpen(it.id)}>
        <span class="n-strip-in">${mk}<span class="n-strip-t">${it.title}</span></span>
      </button>`;
    })}
  </nav>`;
}

/**
 * 会話の面。view は talkView の結果に配線が below・compose・live・tail を足した物（無ければ読み込み中）、
 * on = { open(id), hand(), older(), end(), scroll(box), input(id, text), send(id), key(id, k) → boolean, focus(), blur(), live(), goLive(id), stop(id), cont(id), noretry(id), card(name, ...args), more(), moreOff(), moreGo(key) }
 */
export function Conv({ view, on }) {
  const v = view && typeof view === "object" ? view : { state: "wait", title: "会話" };
  const h = on || {};
  const call = (name, ...args) => {
    if (typeof h[name] === "function") h[name](...args);
  };
  const open = (id) => {
    if (typeof h.open === "function") h.open(id);
  };
  // 頭のすぐ下: 1 段（§4.6 の N5）と、開いている時の「動いている」の一覧
  const drop = html`<${Strip} items=${v.strip} onOpen=${open} />${liveList(v.live, call)}`;
  let body;
  if (v.state === "ready") {
    const rows = Array.isArray(v.rows) ? v.rows : [];
    body = html`<div class="n-conv">
      ${olderRow(v.older, call)}
      ${intro(v.intro)}
      ${rows.length > 0 ? html`<ol class="n-conv-rows">${rows.map((r) => row(r, v.names, open))}</ol>` : null}
      ${v.empty === true ? html`<p class="n-conv-msg">まだ何も書かれていません。</p>` : null}
      <${Cards} cards=${v.cards} on=${(name, ...args) => call("card", name, ...args)} />
      ${tailRow(v.tail, v.id, call)}
    </div>`;
    const over = v.below === true
      ? html`<button type="button" class="n-conv-new" onClick=${() => call("end")}><span aria-hidden="true">↓</span> 新しい返事</button>`
      : null;
    const compose = v.compose && typeof v.compose === "object"
      ? html`<${Compose} view=${v.compose} on=${{ input: (id, text) => call("input", id, text), send: (id) => call("send", id), key: (id, k) => typeof h.key === "function" && h.key(id, k) === true, focus: () => call("focus"), blur: () => call("blur") }} />`
      : null;
    const tools = html`${liveToggle(v.live, call)}<${More} more=${v.more} on=${{ toggle: () => call("more"), off: () => call("moreOff"), go: (key) => call("moreGo", key) }} />`;
    return html`<${View} title=${v.title || "会話"} onScroll=${(event) => call("scroll", boxOf(event))} over=${over} foot=${compose} tools=${tools} drop=${drop}>${body}<//>`;
  } else if (v.state === "missing") {
    body = html`<div class="n-conv">
      <p class="n-conv-msg">${v.id === null ? "開ける会話がありません。" : "この話題は開けません。"}</p>
      ${v.canHand === true ? html`<button type="button" class="n-conv-btn" onClick=${() => typeof h.hand === "function" && h.hand()}>右腕を開く</button>` : null}
    </div>`;
  } else {
    body = html`<div class="n-conv"><p class="n-conv-msg" aria-busy="true">読み込み中</p></div>`;
  }
  return html`<${View} title=${v.title || "会話"} tools=${liveToggle(v.live, call)} drop=${drop}>${body}<//>`;
}
