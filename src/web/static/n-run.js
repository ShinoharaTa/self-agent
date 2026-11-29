// 新しい入口（next.html）の配線（docs/plan/web-ui-home.md §4.6 の N1a-2）。n-app.js が組んだ env（画面・時計・履歴・保存・データ層の口）の上で動く。読み込んだだけでは何も起きない。
// 持つ状態は経路と押して入る前のタブ・出の最中か・明るさと色・帯の 5 秒の起点・最後に開いていた会話。変わるたびに env.draw に Shell の props を渡す（部品は props だけで描く）。
// 会話のタブ（§4.6 の N1a-4）: #/ch/<id> はその会話、空の経路は右腕（一覧が届いてから決める）。ほかのタブから会話のタブへ戻ると、この画面で最後に開いていた会話（覚えるのはこの画面の間だけ）。
// 会話のタブが下に在る間だけ、その会話の行を読み、その会話の変化だけで描く。札・［右腕を開く］は履歴に積む。
// タブは履歴を置き換え、押して入る画面は履歴に積む（戻るで元のタブに帰る）。表に無い経路は、同じ hash を付けて今の入口 / へ送る。
// 会話を読む（§4.6 の N1a-5）: 開いた時・会話が替わった時は下端へ。下端の近くに居れば新しい行で下端へ付き、上端の近くまで送るか［前の会話を読む］で前の 50 行を読み足して見ていた位置を保つ。
// 既読は 表に出ていて・会話のタブで・押して入る画面とつなぎ直しの面が重ならず・下端の近くに居る時だけ送る（設計書 §3.2 の案 A。maybeRead）。上を読み返している間の返事は「↓ 新しい返事」。scroll のたびには描かない
// 新しい入口は ?query を使わない。hash が空になる時（会話のタブを押す・会話へ閉じる）は道だけに置き換えるので落ちる（hash の在るタブ・押して入る画面では残る）。落ちて良いと決めた。保つ仕掛けは作らない
import { BAND_HOLD_MS, bandOf } from "./n-band.js";
import { OLDER_PX, canMarkRead, handChannel, keepTop, lastRowId, nearEnd, newBelow } from "./n-calc.js";
import { COLOR_KEY, THEME_KEY, colorOf, rootAttrs, themeOf } from "./n-pref.js";
import { baseOf, hashOf, parseRoute } from "./n-route.js";
import { talkView } from "./n-talk.js";
import { zoned } from "./n-time.js";

/** 出の動きの終わり（animationend）が来ない時の保険（ms） */
export const PUSH_LEAVE_MS = 400;

/**
 * env = { store, draw(props), nav: { hash, mark, push, replace, back, toOld, reopen }, keep: { get, set }, clock: { now, set, clear },
 * page: { visible, paint(attrs), holdFocus, backFocus, focusPush, focusTitle, talkBox, talkTo(top) } }（keep は投げない。読めなければ null。talkBox は会話の箱の { scrollTop, clientHeight, scrollHeight } か null、talkTo は "end" か数）。
 * 返す口は start・on・routeChanged・keyDown(key)・kept(key)・shown・schemeChanged（n-app.js がイベントにつなぐ）
 */
export function createApp(env) {
  const { store, nav, keep, clock, page } = env;

  /** 保存した明るさと色（読めなければ OS に合わせる・藍） */
  function readPref() {
    return { theme: themeOf(keep.get(THEME_KEY)), color: colorOf(keep.get(COLOR_KEY)) };
  }

  const S = {
    route: parseRoute(nav.hash()),
    /** 押して入る前のタブの経路（直に開いた時は null。下のタブは baseOf が決める） */
    under: null,
    /** 押して入る画面の出の最中なら、出た後の経路 */
    next: null,
    pref: readPref(),
    /** conn が offline になった時刻（offline でなければ null） */
    offlineAt: null,
    /** offline のまま BAND_HOLD_MS のタイマーが鳴った（時計の進み方によらず、鳴ったら帯を出す） */
    offlineHeld: false,
    /** 会話のタブの経路の id（最後に決まった物。空の経路 = 右腕と、消えた話題の面を描いた会話は null）。ほかのタブから会話のタブへ戻る時に開く */
    talkId: null,
    /** 前の行を読み足している会話の id の集まり（会話ごとに同時に 1 つ。ほかの会話の読み足しは、今の会話を止めない） */
    olderBusy: new Set(),
    /** 会話の箱が下端の近くに居るか（scroll で決める。会話が替わったら真） */
    near: true,
    /**
     * 会話のタブを離れた時の箱（{ id, top, height, first, near }。帰ったら、近くに居たなら下端・居なかったなら top へ。
     * 離れている間に前の行が足されていたら（最初の行の id が替わった）、離れた時の top と高さから keepTop で直す。覚えるのは今の会話の 1 つだけ）
     */
    talkTop: null,
  };
  let leaveTimer = null;
  let bandTimer = null;
  /** 今読んでいる会話（{ id, off: 購読を外す }。会話のタブが下に無い・会話が決まらない間は null） */
  let talkSub = null;
  /** 会話の面の形（行の形）の使い回し（入力が同じなら前の結果。下端の近さ・見た行は入れない） */
  let memo = null;
  /** 最後に描いた会話の面（{ view, first, last }。会話のタブを描かなかった時は null）。描いた後に箱をどこへ送るかを決める */
  let shownTalk = null;

  const sameRoute = (a, b) => hashOf(a) === hashOf(b) && a.kind === b.kind;
  const pushed = () => S.route.kind === "push";
  /** 履歴の印（押して入る画面を、この入口の中から開いた） */
  const marked = () => {
    const mark = nav.mark();
    return !!mark && mark.n === 1;
  };

  // ===== 根の属性と theme-color =====

  function applyPref() {
    page.paint(rootAttrs(S.pref));
  }

  function setPref(key, value) {
    S.pref = key === THEME_KEY ? { ...S.pref, theme: themeOf(value) } : { ...S.pref, color: colorOf(value) };
    // 覚えられない端末でも、この画面の間は替える（keep は投げない）
    keep.set(key, key === THEME_KEY ? S.pref.theme : S.pref.color);
    applyPref();
    draw();
  }

  // ===== 会話 =====

  /** 下に在るタブが会話なら、その経路（ほかのタブなら null） */
  function talkBase() {
    const base = baseOf(S.next || S.route, S.under);
    return base.tab === "talk" ? base : null;
  }

  /** 会話のタブの経路の id を、最後に開いていた会話として覚える（消えた話題の面を描いた会話は覚えず null。消えた話題に貼り付かない） */
  function remember(id) {
    const t = id === null ? null : store.get().turns[id];
    S.talkId = t && t.missing ? null : id;
  }

  /**
   * 開いている会話を経路と一覧から決め直し、購読と読む種類を合わせる（経路が変わった・一覧が届いた時に呼ぶ）。
   * 前の会話の購読を外してから need を入れ替える。会話のタブに居たまま、タブの上で会話が替わったら true（呼ぶ側が描いた後に題へ焦点）。
   * 前の会話（prev）が在るのは会話のタブが下に在った時だけなので、ほかのタブから戻った時は false
   */
  function sync() {
    const base = talkBase();
    if (base) remember(base.id);
    const id = base ? (base.id !== null ? base.id : handChannel(store.get().topics)) : null;
    const prev = talkSub ? talkSub.id : null;
    if (prev !== id) {
      if (talkSub) talkSub.off();
      talkSub = id === null ? null : { id, off: store.subscribe("turns:" + id, () => turnsChanged(id)) };
      // 開いた会話は下端から。ほかのタブから帰った同じ会話だけ、離れた時のまま（覚えた位置はほかの会話では使わない）
      if (id !== null) {
        const back = prev === null && S.talkTop && S.talkTop.id === id ? S.talkTop : null;
        if (back === null) S.talkTop = null;
        S.near = back ? back.near : true;
      }
    }
    store.need(id === null ? ["status", "topics"] : ["status", "topics", "turns:" + id]);
    return base !== null && prev !== null && prev !== id && S.route.kind === "tab" && S.next === null;
  }

  /**
   * 今の会話の行が変わった: 消えた話題になったら覚えた会話から外し、描く。読めた会話を描いていたなら、描く直前に箱を測って下端の近さを合わせる
   * （<details> を開いた・枠が縮んだ時は scroll が来ないまま下端から離れる。下端へ付くか・「↓ 新しい返事」・既読が、同じ測った箱を見る）
   */
  function turnsChanged(id) {
    if (S.talkId === id) remember(id);
    const shown = shownTalk !== null && shownTalk.view.state === "ready" && shownTalk.view.id === id && talkBase() !== null;
    const box = shown ? page.talkBox() : null;
    if (box) S.near = nearEnd(box);
    draw(box);
  }

  /**
   * 会話の面の形（talk の入力が前と同じ object・同じ id・同じゾーン・同じ日・同じ 読み足し中 なら、前の結果をそのまま返す）。
   * 下端の近さ・見た行は鍵に入れない（既読や scroll で行の形を作り直さない。§4.6 の N1b-1）。「↓ 新しい返事」は描くたびに withBelow が足す
   */
  function talkOf(st) {
    const id = talkSub ? talkSub.id : null;
    const turns = id === null ? undefined : st.turns[id];
    const topics = st.topics;
    const zone = st.status && typeof st.status.timeZone === "string" ? st.status.timeZone : null;
    const now = clock.now();
    const day = zoned(now, zone)?.date ?? "";
    const olderBusy = id !== null && S.olderBusy.has(id);
    if (memo && memo.id === id && memo.turns === turns && memo.topics === topics && memo.zone === zone && memo.day === day && memo.olderBusy === olderBusy) return memo.view;
    memo = { id, turns, topics, zone, day, olderBusy, view: talkView({ id, turns, topics, zone, now, olderBusy }) };
    return memo.view;
  }

  /**
   * 描きに渡す会話の面（読めた会話だけ、行の形に below を足した新しい object。ほかはそのまま）。below は 下端の近くでない・最後の本物の行が返事・見た行より新しい が揃った時だけ。
   * 「行が替わったか」の見比べと shownTalk には、足す前の行の形を使う
   */
  function withBelow(view, st) {
    if (view.state !== "ready") return view;
    const t = st.turns[view.id];
    const turns = t && Array.isArray(t.turns) ? t.turns.filter((turn) => turn && typeof turn === "object") : [];
    const seenId = st.seen ? st.seen[view.id] : undefined;
    return { ...view, below: newBelow({ nearEnd: S.near !== false, turns, seenId }) };
  }

  /** 今の会話の行（読めていなければ null） */
  function readyTurns() {
    const id = talkSub ? talkSub.id : null;
    const t = id === null ? null : store.get().turns[id];
    return t && t.loaded && !t.missing ? t : null;
  }

  /** 会話の面の最初と最後の行の id（描いた後に、上に足されたか・下に足されたかを比べる） */
  function edgesOf(view) {
    const t = view.state === "ready" ? readyTurns() : null;
    const first = t && t.turns.length > 0 && t.turns[0] ? t.turns[0].id : null;
    return { view, first, last: t ? lastRowId(t.turns) : null };
  }

  /**
   * 描いた後に箱を送る。prev は前に描いた会話の面（会話のタブを描いていなければ null）、before は描く直前の箱（同じ会話を続けて描いた時だけ）。
   * 読めた最初の描き・会話が替わった時は下端（ほかのタブから帰った同じ会話は、離れた時の所）。同じ会話で上に足されたら見ていた位置を保ち、下に足されたら直前に下端の近くだった時だけ下端へ
   */
  function placeTalk(prev, cur, before) {
    if (cur.view.state !== "ready") return;
    if (prev === null) {
      const back = S.talkTop;
      S.talkTop = null;
      if (!back || back.id !== cur.view.id || back.near) toEnd();
      else if (cur.first !== back.first) page.talkTo(keepTop({ scrollTop: back.top, scrollHeight: back.height }, page.talkBox()));
      else page.talkTo(back.top);
      return;
    }
    if (prev.view.id !== cur.view.id || prev.view.state !== "ready") {
      toEnd();
      return;
    }
    if (before === null) return;
    if (cur.first !== prev.first) page.talkTo(keepTop(before, page.talkBox()));
    else if (cur.last !== prev.last && nearEnd(before)) toEnd();
  }

  /** 下端へ送る（近くに居ないとみていたなら、近いにして描き直す。「↓ 新しい返事」を残さない） */
  function toEnd() {
    page.talkTo("end");
    if (S.near) return;
    S.near = true;
    draw();
  }

  /** 既読を進めて良い時だけ、最後の行まで見たことにする（設計書 §3.2 の案 A。N1a の surface は常に会話そのもの） */
  function maybeRead() {
    const base = talkBase();
    const t = base ? readyTurns() : null;
    if (!t) return;
    const covered = pushed() || store.get().conn === "auth";
    if (!canMarkRead({ visible: page.visible(), main: base.tab, surface: "talk", covered, nearEnd: S.near })) return;
    store.markSeen(talkSub.id, lastRowId(t.turns));
  }

  /** 今の会話の前の 50 行を読み足す（その会話が読み足しの最中でない時だけ。前が無い・読めていない会話では読まない）。始めたら true。終わったら成功でも失敗でも描き直す */
  function loadOlder() {
    const t = readyTurns();
    const id = talkSub ? talkSub.id : null;
    if (!t || t.hasMore !== true || S.olderBusy.has(id)) return false;
    S.olderBusy.add(id);
    draw();
    store.older(id).finally(() => {
      S.olderBusy.delete(id);
      draw();
    });
    return true;
  }

  /** 経路が変わった後: 会話を合わせて描き、タブの上で会話が替わったら題へ焦点 */
  function routed() {
    const moved = sync();
    draw();
    if (moved) page.focusTitle();
  }

  // ===== 描く =====

  /**
   * 描く。会話の面が前と替わる時は、描く直前に箱を測り（同じ会話を続けて描く時だけ。measured は呼ぶ側が今測った箱）、描いた後に箱を送ってから既読を見る。
   * 会話のタブを離れる時は、描く前に箱の位置を覚える
   */
  function draw(measured = null) {
    const st = store.get();
    const since = S.offlineAt === null ? 0 : clock.now() - S.offlineAt;
    const offlineMs = S.offlineHeld ? Math.max(BAND_HOLD_MS, since) : since;
    const talk = talkBase() ? talkOf(st) : null;
    const prev = shownTalk;
    let before = null;
    if (prev !== null && talk === null) {
      const box = prev.view.state === "ready" ? page.talkBox() : null;
      S.talkTop = box ? { id: prev.view.id, top: box.scrollTop, height: box.scrollHeight, first: prev.first, near: S.near } : null;
    } else if (prev !== null && talk !== null && talk !== prev.view && prev.view.state === "ready" && talk.state === "ready" && talk.id === prev.view.id) {
      before = measured || page.talkBox();
    }
    env.draw({
      route: S.route,
      base: baseOf(S.next || S.route, S.under),
      leaving: S.next !== null,
      band: bandOf({ conn: st.conn, status: st.status, offlineMs }),
      gate: st.conn === "auth",
      pref: S.pref,
      badges: null,
      talk: talk === null ? null : withBelow(talk, st),
      on,
    });
    if (talk === null) {
      shownTalk = null;
      return;
    }
    const cur = talk === (prev && prev.view) ? prev : edgesOf(talk);
    shownTalk = cur;
    if (cur !== prev) placeTalk(prev, cur, before);
    maybeRead();
  }

  // ===== 経路 =====

  /** 表に無い経路: 同じ hash を付けて今の入口へ（描かない） */
  function toLegacy() {
    nav.toOld();
  }

  /** 出の動きを終える（onGone か保険のタイマーの早い方。2 回目は何もしない） */
  function finishLeave() {
    if (S.next === null) return;
    clock.clear(leaveTimer);
    leaveTimer = null;
    S.route = S.next;
    S.next = null;
    S.under = null;
    routed();
    page.backFocus();
  }

  /** 経路を移る。押して入る画面からタブへは出の動きを挟む */
  function moveTo(next) {
    // 戻ると popstate と hashchange が両方来る（2 つ目は、出の最中の行き先と同じなら何もしない）
    if (S.next !== null) {
      if (sameRoute(next, S.next)) return;
      finishLeave();
    }
    if (sameRoute(next, S.route)) return;
    if (pushed() && next.kind === "tab") {
      S.next = next;
      routed();
      leaveTimer = clock.set(finishLeave, PUSH_LEAVE_MS);
      return;
    }
    if (next.kind === "push") {
      if (marked()) S.under = nav.mark().under || null;
      else if (S.route.kind === "tab") {
        // タブから hash を打って来た: 来た元のタブを下に置き、［設定］から開いた時と同じ印を付ける（閉じると戻るで元のタブへ。道は今のまま）
        S.under = S.route;
        nav.replace({ n: 1, under: S.under }, nav.hash());
      } else S.under = null;
    }
    S.route = next;
    routed();
    focusPush();
  }

  /** 今の hash を読み直す（戻る・進む・hash を打ち替えた） */
  function reread() {
    const next = parseRoute(nav.hash());
    if (next.kind === "legacy") {
      toLegacy();
      return;
    }
    moveTo(next);
  }

  /** 押して入る画面を閉じる（この入口から開いたなら戻る、直に開いたなら下のタブへ置き換える） */
  function closePush() {
    if (!pushed() || S.next !== null) return;
    if (marked()) {
      nav.back();
      return;
    }
    const base = baseOf(S.route, S.under);
    nav.replace(null, hashOf(base));
    moveTo(base);
  }

  /** 押して入る画面が出ていれば、焦点を戻るへ（その中に在る時は n-app.js が動かさない。どの道で開いても） */
  function focusPush() {
    if (!pushed() || S.next !== null) return;
    page.focusPush();
  }

  function openPush(name) {
    if (pushed()) return;
    const under = S.route;
    const next = { kind: "push", name, id: null };
    page.holdFocus();
    nav.push({ n: 1, under }, hashOf(next));
    S.under = under;
    S.route = next;
    routed();
    focusPush();
  }

  /** 会話を開いて履歴に積む（札・［右腕を開く］。今の会話と同じ・押して入る画面の間は何もしない） */
  function openTalk(id) {
    const next = typeof id === "string" ? parseRoute("#/ch/" + id) : null;
    if (!next || next.kind !== "tab" || pushed() || S.next !== null) return;
    if (talkSub && talkSub.id === id && talkBase()) return;
    nav.push(null, hashOf(next));
    moveTo(next);
  }

  const on = {
    tab(id) {
      if (pushed() || (S.route.kind === "tab" && S.route.tab === id)) return;
      // 会話は、この画面で最後に開いていた会話（無ければ空の経路 = 右腕）
      const next = { kind: "tab", tab: id, id: id === "talk" ? S.talkId : null };
      if (hashOf(next) === "" && id !== "talk") return;
      nav.replace(null, hashOf(next));
      S.route = next;
      routed();
    },
    open: openTalk,
    hand() {
      const id = handChannel(store.get().topics);
      if (id !== null) openTalk(id);
    },
    look: () => openPush("look"),
    back: closePush,
    gone: finishLeave,
    theme: (id) => setPref(THEME_KEY, id),
    color: (id) => setPref(COLOR_KEY, id),
    reopen: () => nav.reopen(),
    older() {
      loadOlder();
    },
    /** 「↓ 新しい返事」: すぐ下端へ。近いにして描き直すので、もう下端に居て scroll が来なくても既読が進み、ボタンが消える */
    end() {
      if (talkBase() && readyTurns()) toEnd();
    },
    /** 会話の箱が送られた: 下端の近さが替わった時だけ描き直し、上端の近くなら前を読み足す */
    scroll(box) {
      if (!talkBase() || !readyTurns()) return;
      const near = nearEnd(box);
      const top = box && typeof box.scrollTop === "number" ? box.scrollTop : null;
      const moved = near !== S.near;
      S.near = near;
      if (top !== null && top < OLDER_PX && loadOlder()) return;
      if (moved) draw();
    },
  };

  // ===== 起動とイベント =====

  /** 起動。表に無い経路なら今の入口へ送って false（n-app.js はイベントをつながない） */
  function start() {
    if (S.route.kind === "legacy") {
      toLegacy();
      return false;
    }
    if (S.route.kind === "push" && marked()) S.under = nav.mark().under || null;
    applyPref();
    sync();
    draw();
    focusPush();

    // 帯: つながらない状態が BAND_HOLD_MS 続いたら 1 回描き直す（戻ったら消す）
    store.subscribe("conn", () => {
      const conn = store.get().conn;
      if (conn === "offline") {
        if (S.offlineAt === null) {
          S.offlineAt = clock.now();
          bandTimer = clock.set(() => {
            S.offlineHeld = true;
            draw();
          }, BAND_HOLD_MS);
        }
      } else {
        S.offlineAt = null;
        S.offlineHeld = false;
        clock.clear(bandTimer);
        bandTimer = null;
      }
      draw();
    });
    store.subscribe("status", draw);
    // 既読が進んだ（ここで送った・ほかの窓や端末で読んだ）:「↓ 新しい返事」を消す
    store.subscribe("seen", draw);
    // 一覧が届いた: 空の経路なら、ここで右腕に決める
    store.subscribe("topics", () => {
      sync();
      draw();
    });
    return true;
  }

  /** キーを押した。Esc で押して入る画面を閉じに行ったら true（つなぎ直しの面が出ている間は聞かない。裏の経路が押して入る画面のままでも、黙って戻らない） */
  function keyDown(key) {
    if (key !== "Escape" || !pushed() || store.get().conn === "auth") return false;
    closePush();
    return true;
  }

  /** ほかの窓が覚えた物を替えた（key が null = 全部消した） */
  function kept(key) {
    if (key !== null && key !== THEME_KEY && key !== COLOR_KEY) return;
    S.pref = readPref();
    applyPref();
    draw();
  }

  /** 画面が表に戻ったら、待たずに読み直す */
  function shown() {
    if (!page.visible()) return;
    store.wake();
    maybeRead();
  }

  /** OS の明暗が変わった（theme-color を付け直す。描き直さない） */
  function schemeChanged() {
    applyPref();
  }

  return { start, on, routeChanged: reread, keyDown, kept, shown, schemeChanged };
}
