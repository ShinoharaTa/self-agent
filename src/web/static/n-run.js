// 新しい入口（index.html）の配線（docs/plan/web-ui-home.md §4.6 の N1a-2）。n-app.js が組んだ env（画面・時計・履歴・保存・データ層の口）の上で動く。読み込んだだけでは何も起きない。
// 持つ状態は経路と押して入る前のタブ・出の最中か・明るさと色・帯の 5 秒の起点・最後に開いていた会話。変わるたびに env.draw に Shell の props を渡す（部品は props だけで描く）。
// 会話のタブ（§4.6 の N1a-4）: #/ch/<id> はその会話、空の経路は右腕（一覧が届いてから決める）。ほかのタブから会話のタブへ戻ると、この画面で最後に開いていた会話（覚えるのはこの画面の間だけ）。
// 会話のタブが下に在る間だけ、その会話の行を読み、その会話の変化だけで描く。札・［右腕を開く］は履歴に積む。
// タブは履歴を置き換え、押して入る画面は履歴に積む（戻るで元のタブに帰る）。表に無い経路は、同じ hash を付けて今の入口 / へ送る。
// 会話を読む（§4.6 の N1a-5）: 開いた時・会話が替わった時は下端へ。下端の近くに居れば新しい行で下端へ付き、上端の近くまで送るか［前の会話を読む］で前の 50 行を読み足して見ていた位置を保つ。
// 既読は 表に出ていて・会話のタブで・押して入る画面とつなぎ直しの面が重ならず・下端の近くに居る時だけ送る（設計書 §3.2 の案 A。maybeRead）。上を読み返している間の返事は「↓ 新しい返事」。scroll のたびには描かない
// 新しい入口は ?query を使わない。hash が空になる時（会話のタブを押す・会話へ閉じる）は道だけに置き換えるので落ちる（hash の在るタブ・押して入る画面では残る）。落ちて良いと決めた。保つ仕掛けは作らない
// 送る（§4.6 の N1b-2）: 下書きは会話ごとに持ち、今の画面と同じ鍵で覚える。送る本文は画面から読まず、この下書きから取る。画面に出ている会話と今読んでいる会話が同じ時だけ、1 つの会話に同時に 1 つ送る。
// 押した瞬間に欄を空にして仮の行を出し、下端へ送る。送れなかったら文を欄に戻し（送っている間に打った字はその後ろ）、その会話の知らせに理由を 1 行。textarea は制御せず、字を書くのは page.draft だけ
// 枠の高さと焦点（§4.6 の N1b-3）: 箱の高さが scroll 無しに替わる時（打つ・知らせ・下のタブ・窓の大きさ）は、替わる前に下端の近くに居たなら下端へ付け直し、居なかったなら測り直すだけ（settle）。
// タッチが主の端末で入力欄に焦点が在る間は下のタブを隠す（PC は隠さない）。焦点が失われた時だけ行き先を決める（page.refocus）。タッチが主の端末では、配線から入力欄へ焦点を送らない（キーボードを勝手に出さない）
// ソフトキーボード（§4.6 の N1b-4。今の画面の fitViewport と同じ形）: タッチが主の端末では、いつも根を見えている高さと上のずれにして（page.fit）、ずらされたページを毎回 戻す（page.pin）。
// 見えている高さが幅ごとの最大よりキーボードの分 低い間はキーボードの印（kb）。ピンチで広げている最中は書かず、最大にも入れず、広げている間は 250ms ごとに見直す。
// タッチが主でなくなった・visualViewport が無い時は、書いた物を全部 外す
// 動いている（§4.6 の N1c）: 会話のタブで会話が決まっている間は running も読む。会話の尾に「動いている」行（いま・経過・手順の数・［止める］）・順番待ちの文・［続ける］、頭に「動いている N · 待ち N」（押すと一覧）。
// 経過は running を受け取った時刻から足し、動いているターンが在る間は 1 秒ごとに描き直す。［止める］は実行中のターンが消えるまで、［続ける］は約束が返るまで押せない（今の画面の aborting・continued と同じ）
// タスク（§4.6 の N4a）: 下のタブの数のため、開いているタスクと日付はいつも読み、完了とリマインドはタスクのタブが下に在る間だけ読む。書く操作はデータ層の口
// （完了・戻す・飛ばす・止める）。止める前はその行に確かめを出す（今の画面の確かめと同じ文）。結果と失敗は押した行の下に 1 行（今の画面のトーストと同じ文。
// 結果は RESULT_MS か次の操作で、失敗は次の操作で消える。どちらもタブを離れたら消す）。終わった後、焦点が失われていれば押した行の次に操作できる物へ
// カード（§4.6 の N1d）: 行と尾の間に 許可・質問・締めの確認・付け替えの提案（n-ask.js の cardsView。止まったターンは今の画面と同じく終わり方の行と［続ける］だけ）。
// 締めの確認は、締めを頼んで返事を待っている間（データ層の close: の鍵が、カードから送ったのでなく立っている間）は出さない。押したらすぐ送り（問い 6 = c。［元に戻す］は無い）、送っている間はデータ層の pending で押せない。
// 受け付けたカードは、サーバーの読みからその要求が消えるまで出さない。通らなかったら押せる形のまま、入力欄の上に理由を 1 行。質問の選びと締めの候補の選びはこの画面の間だけ持つ。保留の残りが出ている間も 1 秒ごとに描き直す
// 話題（§4.6 の N2a）: 一覧はいつも読む。探す字はこの画面の間だけ持つ（タブを離れても残す）。済みは群ごとに 1 つだけ開き、開いた群を ?done= で読む（今の画面と同じく、会話を開いて戻っても開いたまま）。
// 話題のタブの間は running も読む（右腕の札の作業中の印。今の画面の handRowModel と同じ）。
// 「ほかのプロジェクト」の開閉は今の画面と同じ鍵で覚える。行は会話のタブで開いて履歴に積む（札と同じ）
// あなたの番（§4.6 の N3a）: 一覧（topics）と既読から、番のカードと返事が来ている話題を描く（読む物は増やさない）。下のタブの数は番の数。［開く］は会話を開く口と同じ
// 話題を始める（§4.6 の N2b）: 押して入る画面 #/new（群の見出しの［+］からは #/new/<場所>）。開くたびに番号を 1 増やし、空の形（場所は経路の場所か General・一言は空・モデルは場所の既定）で始め、
// 開いている間はモデルの一覧を読む。送っている間は［始める］・一言・札が押せない。通ったら #/new をその会話に置き換えて会話のタブで開く（最初の一言が送れなかったら、その会話の下書きに戻して知らせ）。
// だめなら文を残して理由を 1 行。応答は送った時の番号の #/new が出ている時だけ画面に反映する（今の画面の startSeq と同じ。打つ・選ぶでは替わらない）。
// 閉じた・開き直した後に返った応答は、成功なら何もしない。失敗なら文を次に開いた時の一言に戻し、話題のタブに理由を 1 行（今の画面のトーストと同じ字）
// その場で答える（§4.6 の N3b）: 番のカードの中の 許可・質問・締めの確認・付け替えの提案 は n-turn-ask.js（送り方は会話の中のカードと同じ）
// 取り込み（§4.6 の N2d）: 押して入る画面 #/cc/<セッションの id>（話題のタブ・あなたの番の cc: の行から）。状態は n-take.js の createTake が持ち、開いた・閉じた（出の始まり）を routed で伝える。
// 済んだ時に画面が出ていれば、#/cc/<id> を出来た話題の会話に置き換えて開く。離れている間の済んだ・失敗は、話題のタブに 1 行（今の画面のトーストと同じ字）
// PC の 3 本柱（§4.6 の N6a）: 1024px 以上（page.wide）では、話題の面を左・あなたの番の面を右にいつも出し、真ん中は会話・タスク・通知（centerBase）。
// 経路が #/topics・#/turn の時の真ん中は会話のタブと同じ（最後に開いていた会話。無ければ右腕）なので、幅を跨いでも経路はそのまま・同じ会話。
// 真ん中のタスク・通知は「‹ 会話」か Esc で会話のタブへ戻る（タブと同じく履歴を置き換える）。Ctrl+K（Mac は ⌘K）は左の柱の探す欄へ
// 右の柱の札（§4.6 の N6b）: 1024px 以上では、あなたの番の面の下に動いている会話ごとの札（n-live.js の livesView）。札の会話の行も読み、その変化で描く（真ん中の会話は真ん中の購読が描く）。
// 札では既読にしない（設計書 §3.2 の 4。maybeRead は真ん中の会話だけを見る）。送る・止めるは会話の物と同じ口と印（送っている最中・止めている最中・入力欄の上の 1 行・下書きの鍵）。
// 真ん中にその会話の入力欄が出ている札は入力欄を出さない（1 つの会話の欄を 2 つにしない）。PC では会話の頭の「動いている N · 待ち N」を出さない（札がその代わり）
import { answerNote, cardKeys, cardsView, closeNote, emptyDraft, moveNote, permitNote, pickLabel, pickOther, questionPicks } from "./n-ask.js";
import { BAND_HOLD_MS, bandOf } from "./n-band.js";
import { OLDER_PX, PINCH_RECHECK_MS, PINCH_SLACK, canMarkRead, findMod, handChannel, keepTop, lastRowId, nearEnd, newBelow, viewFit } from "./n-calc.js";
import { contNote, liveTitle, liveView, livesView, noretryNote, pruneStopping, resendNote, runIds, runOf, stopNote, tailView } from "./n-live.js";
import { NOTICES_SEEN_KEY, actNote, actResult, nextSeen, noticesView } from "./n-notice.js";
import { MODE_ROWS, SUMMARY_MAX_MS, lastRealId, modeNote, modeText, modelNote, modelText, opNote, opsView, summaryLive, waitText } from "./n-op.js";
import { moreItems, pinMax, pinNote, placeAccepted, placeNote, placeView } from "./n-place.js";
import { PLACE_LOAD_FAILED, PLACE_MODEL_NONE, PLACE_SAVED, placeSetBody, placeSetFailure, placeSetOf, placeSetView } from "./n-place-set.js";
import { COLOR_KEY, THEME_KEY, colorOf, rootAttrs, themeOf } from "./n-pref.js";
import { baseOf, hashOf, oldHref, parseRoute } from "./n-route.js";
import { DRAFTS_KEY, composeView, draftCount, readDrafts, restoreDraft, sendGate, sendKey, sendNote, writeDrafts } from "./n-send.js";
import { START_EMPTY, START_GENERAL, START_TURN_FAILED, modelsOf, startBody, startFailure, startView } from "./n-start.js";
import { stripView } from "./n-strip.js";
import { TAKE_NO, activityText, createTake, takeDoneText, takePlace, takeView } from "./n-take.js";
import { talkView } from "./n-talk.js";
import { DONE_MORE, DONE_SHOWN, RESULT_MS, doneText, placeOf, skipText, stopText, taskNote, tasksView } from "./n-task.js";
import { zoned } from "./n-time.js";
import { OTHERS_KEY, topicsView } from "./n-topic.js";
import { answerKeys, turnView } from "./n-turn.js";
import { createTurnAsk } from "./n-turn-ask.js";

/** 出の動きの終わり（animationend）が来ない時の保険（ms） */
export const PUSH_LEAVE_MS = 400;
/** 動いているターンが在る間に描き直す間隔（ms。経過の字を進める） */
export const LIVE_TICK_MS = 1000;

/**
 * env = { store, draw(props), nav: { hash, mark, push, replace, back, toOld, reopen }, keep: { get, set }, clock: { now, set, clear },
 * page: { visible, paint(attrs), holdFocus, backFocus, focusPush, focusTitle, talkBox, talkTo(top), touch, draft(text), grow(text), refocus(to), inInput, view, fit(f), pin, wide, mac, focusFind } }（keep は投げない。読めなければ null。talkBox は会話の箱の { scrollTop, clientHeight, scrollHeight } か null、talkTo は "end" か数。
 * touch はタッチが主の端末か、draft は入力欄の字と伸びの写しを書く・grow は写しだけ書く（どちらも入力欄が無ければ何もしない）。
 * refocus は焦点が失われている時だけ、"input" なら入力欄（無ければ題）・ほかは題へ送る。inInput は今 焦点が入力欄に在るか。
 * view は見えている所の { height, width, top, scale }（無ければ null）、fit は viewFit の答えを根に書く（null なら全部 外す）、pin はずらされたページを上へ戻す。
 * focusSel(sel, lost) は下のタブの面の中で sel に当たる最初の要素へ焦点を送る（無ければ何もしない。lost が真なら焦点が失われている時だけ））。focusPushSel(sel, lost) は押して入る画面の中で同じ事をする（取り込みの確かめの［やめる］・「この話題」）。
 * wide は 1024px 以上か（測るだけ。§4.6 の N6a）、mac は Mac か（探す欄のキーが ⌘K。無ければ偽）、focusFind は左の柱の探す欄へ焦点を送る（無ければ何もしない）。
 * liveDraft(id, text) は右の柱の札のその会話の入力欄に字を書く（無ければ何もしない。§4.6 の N6b）。
 * 返す口は start・on・routeChanged・keyDown(key, composing, mods)・kept(key)・shown・schemeChanged・resized・viewport・widened（n-app.js がイベントにつなぐ）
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
    /** 送っている最中の会話の id の集まり（約束が返るまで。会話ごとに同時に 1 つ） */
    sending: new Set(),
    /** 送れなかった時の知らせ（会話の id → 字。次にその会話で打つか、送るまで出す） */
    notes: new Map(),
    /** タッチが主の端末で、入力欄に焦点が在る（打っている）間。真なら下のタブを描かない */
    typing: false,
    /** 頭の「動いている N · 待ち N」の一覧を開いているか（動いている・待ちが無くなったら閉じる） */
    liveOpen: false,
    /** ［止める］を押した会話（id → 止めるターンの turnSeq。そのターンが消える・失敗するまで押せない） */
    stopping: new Map(),
    /** ［続ける］を送っている最中の会話の id の集まり（約束が返るまで） */
    continuing: new Set(),
    /** ［続ける］を受け付けた返事の行の id（もう出さない。この画面の間だけ） */
    continued: new Set(),
    /** ［やり直さない］を送っている最中の会話の id の集まり（約束が返るまで。#483） */
    noretrying: new Set(),
    /** ［やり直さない］を受け付けた利用枠待ち（"<id>|<until>"。一覧が読み直されるまで尾に出さない。この画面の間だけ） */
    noretried: new Set(),
    /** 止める前の確かめを出しているリマインドの鍵（"rem:<id>"。無ければ null） */
    ask: null,
    /** タスクのタブの押した行の 1 行（n-task.js の tasksView の msg。無ければ null） */
    taskMsg: null,
    /** 完了の節に出す数 */
    doneShown: DONE_SHOWN,
    /** 通知のタブの押した行の 1 行（n-notice.js の noticesView の msg。無ければ null） */
    noteMsg: null,
    /** 見た通知の時刻（端末ごとに覚える。ISO か null） */
    seenAt: keep.get(NOTICES_SEEN_KEY),
    /** 質問の選び（要求の id → 問ごとの { labels, other, text }。この画面の間だけ。受け付けた・古くなった要求の分は捨てる） */
    asks: new Map(),
    /** 締めの確認の候補の選んだ番号（会話の id → Set） */
    picks: new Map(),
    /** 受け付けたカード（key → 会話の id）。その会話の読みからカードが消えるまで出さない */
    answered: new Map(),
    /** 締めの確認のカードから close/confirm を送っている会話の id（同じ鍵の close: が立っていても、締め待ちとみなさない） */
    confirming: new Set(),
    /** 話題のタブの探す字 */
    topicQ: "",
    /** 話題のタブで済みを開いている群の key（無ければ null） */
    doneGroup: null,
    /** 話題のタブの「ほかのプロジェクト」を開いているか */
    othersOpen: keep.get(OTHERS_KEY) === "1",
    /** 話題を始めるの形（{ seq, place, text, initial, model, error, field }。#/new が出ている間だけ。閉じたら null。initial は開いた時の一言） */
    start: null,
    /** #/new に入るたびに 1 増える番号 */
    startSeq: 0,
    /** 閉じた後に失敗した送りの文（{ place, text, model }。次に #/new を開いた時の形に使って消す。無ければ null） */
    startBack: null,
    /** 閉じた後に失敗した時の、話題のタブの 1 行（次に #/new を開くまで。無ければ null） */
    topicMsg: null,
    /**
     * 設定の「場所の担当」の形（{ seq, place, state, initial, ver, label, model, msg }。#/look が出ている間だけ。閉じたら null。#451 の PR-4）。
     * state は読み（wait・ready・fail）、initial は読んだ表示名（ver が替わるたびに欄を作り直す）、label は今の欄の字
     */
    look: null,
    /** 場所の担当を読み直すたびに 1 増える番号（場所を替えた・開き直した） */
    lookSeq: 0,
    /** `⋯` の小さい一覧を開いている会話の id（閉じていれば null） */
    menu: null,
    /** 「この話題」で確かめを出している操作（"close" | "renew" | "model" | null） */
    opAsk: null,
    /** 「この話題」の押した行の 1 行（{ key, kind, text } か null） */
    opMsg: null,
    /** 要約を待つ印（会話の id → { kind, afterId, at }。この画面の間だけ） */
    summing: new Map(),
    /** 送っている許可のモード（{ id, value }。読みがその値になる・だめだった・画面を出たら null。返るまで札を選んだ値のままにする） */
    modeWant: null,
    /** 「場所を替える」で確かめを出している場所の key（無ければ null） */
    placeAsk: null,
    /** 「場所を替える」の 1 行（{ kind, text } か null） */
    placeMsg: null,
    /** 1024px 以上の 3 本柱か（§4.6 の N6a。page.wide が無い env では偽） */
    wide: wideNow(),
  };
  /** あなたの番のタブでその場で答える（§4.6 の N3b） */
  const turnAsk = createTurnAsk({
    store,
    clock,
    draw: () => draw(),
    shown: () => turnShown() && !pushed(),
    refocus: () => page.refocus("title"),
    answered: S.answered,
    confirming: S.confirming,
  });
  /** 会話ごとの下書き（会話の id → 字。空は持たない）。覚えるのは今の画面と同じ鍵 */
  let drafts = readDrafts(keep.get(DRAFTS_KEY));
  /** 今 画面に入力欄が出ている会話の id（出ていなければ null）。打つ・送るは、この会話から来た時だけ聞く */
  let shownCompose = null;
  /** 1 段で今の会話の札の key（替わった時だけ、その札が見える所まで 1 段を横に送る。§4.6 の N5） */
  let shownStrip = null;
  /** 最後に描いた入力欄の形（打った時に、形が替わったかを比べる） */
  let shownForm = null;
  /** 右の柱の札で入力欄が出ている会話（id → 最後に描いた入力欄の形。§4.6 の N6b）。打つ・送るは、ここに在る会話から来た時だけ聞く */
  let shownCards = new Map();
  /** 札の会話の行の購読（id → 外す関数。真ん中の会話と同じ id の物は、真ん中の購読が描く） */
  const cardSubs = new Map();
  let leaveTimer = null;
  let bandTimer = null;
  /** 今読んでいる会話（{ id, off: 購読を外す }。会話のタブが下に無い・会話が決まらない間は null） */
  let talkSub = null;
  /** 会話の面の形（行の形）の使い回し（入力が同じなら前の結果。下端の近さ・見た行は入れない） */
  let memo = null;
  /** 最後に描いた会話の面（{ view, first, last }。会話のタブを描かなかった時は null）。描いた後に箱をどこへ送るかを決める */
  let shownTalk = null;
  /**
   * ［前の会話を読む］を押して始めた読み足しの会話の id（無ければ null）。その読み足しでボタンが消えた時だけ題へ焦点を送る（scroll で始めた読み足しでは送らない。
   * 何にも焦点が無い時も「失われた」と見えるので）。読み足しが終わった後の描き・会話が替わった・ほかのタブや押して入る画面へ移った時に消す
   */
  let olderPressed = null;
  /** 幅（px）ごとの最大の見えている高さ（ピンチの最中の高さは入れない） */
  const fullHeights = new Map();
  /** 最後に根に書いた見えている所（{ h, top, kb }。何も書いていない間は null） */
  let shownFit = null;
  /** ピンチの後に見直す予約（生きているのは 1 つだけ） */
  let pinchTimer = null;
  /** running を最後に受け取った時刻（経過はここから足す） */
  let runAt = clock.now();
  /** 経過を進める描き直しの予約（生きているのは 1 つだけ） */
  let tickTimer = null;

  // 取り込み（§4.6 の N2d）。離れている間の知らせは、話題のタブの 1 行
  const take = createTake({
    store,
    clock,
    changed: () => draw(),
    // 確かめの 1 枚が出たら［やめる］へ（今の殻の確認と同じく、危険な操作は Enter で進めない）
    asked: () => page.focusPushSel(TAKE_NO),
    shown: (id) => takeOpen() && S.route.id === id,
    done: takeDone,
    away(text) {
      S.topicMsg = text;
      draw();
    },
  });
  /** 開いていると伝えた取り込みのセッションの id（無ければ null） */
  let takeShown = null;

  /** タスクのために読む種類（いつも・タスクのタブが下に在る間） */
  const TASKS_ALWAYS = ["today", "tasks"];
  const TASKS_OPEN = ["today", "tasks", "tasks:done", "reminders"];
  /** 通知のために読む種類（下のタブの数のためにいつも。GitHub は有効な時だけデータ層が読む。fired は鳴ったリマインド） */
  const NOTICES = ["notices", "github", "fired"];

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

  // ===== 柱（§4.6 の N6a） =====

  /** 1024px 以上か（測るだけ） */
  function wideNow() {
    return typeof page.wide === "function" && page.wide() === true;
  }

  /** 画面の下に在るタブの経路（出の最中は出た後の経路の） */
  function routeBase() {
    return baseOf(S.next || S.route, S.under);
  }

  /** 真ん中に出るタブの経路。1024px 以上で話題・あなたの番の経路なら、会話のタブ（最後に開いていた会話。無ければ右腕）。ほかは routeBase と同じ */
  function centerBase() {
    const base = routeBase();
    return S.wide && (base.tab === "topics" || base.tab === "turn") ? { kind: "tab", tab: "talk", id: S.talkId } : base;
  }

  /** 話題の面が出ているか（1024px 以上はいつも左の柱） */
  function topicsShown() {
    return S.wide || routeBase().tab === "topics";
  }

  /** あなたの番の面が出ているか（1024px 以上はいつも右の柱） */
  function turnShown() {
    return S.wide || routeBase().tab === "turn";
  }

  // ===== 会話 =====

  /** 真ん中（スマホは下のタブ）に在るタブが会話なら、その経路（ほかのタブなら null） */
  function talkBase() {
    const base = centerBase();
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
      // 行と、送っている最中の文（仮の行）の変化を、どちらも同じ口で受ける
      if (id === null) talkSub = null;
      else {
        const offs = [store.subscribe("turns:" + id, () => turnsChanged(id)), store.subscribe("sends:" + id, () => turnsChanged(id))];
        talkSub = { id, off: () => offs.forEach((off) => off()) };
      }
      // 開いた会話は下端から。ほかのタブから帰った同じ会話だけ、離れた時のまま（覚えた位置はほかの会話では使わない）
      if (id !== null) {
        const back = prev === null && S.talkTop && S.talkTop.id === id ? S.talkTop : null;
        if (back === null) S.talkTop = null;
        S.near = back ? back.near : true;
      }
    }
    const tasks = centerBase().tab === "tasks" ? TASKS_OPEN : TASKS_ALWAYS;
    const topicsTab = topicsShown();
    // モデルの一覧は、話題を始める画面・設定（場所の担当）・「この話題」（モデルを変える）が出ている時だけ読む
    const models = startOpen() || lookOpen() || (S.route.kind === "push" && S.route.name === "topic") ? ["models"] : [];
    const cards = syncCards(id);
    store.need(id === null ? ["status", "topics", ...(topicsTab ? ["running"] : []), ...cards, ...tasks, ...NOTICES, ...models] : ["status", "topics", "running", "turns:" + id, ...cards, ...tasks, ...NOTICES, ...models]);
    return base !== null && prev !== null && prev !== id && S.route.kind === "tab" && S.next === null;
  }

  /**
   * 右の柱の札の会話（1024px 以上で動いている会話。§4.6 の N6b）の行の購読を合わせ、読む種類（turns:<id>。真ん中の会話 talk の分は除く）を返す。
   * 札の会話の行・送っている最中の文が替わったら描く（その時 真ん中の会話になっていれば、真ん中の購読に任せる）
   */
  function syncCards(talk) {
    const ids = S.wide ? runIds(store.get().running) : [];
    for (const [id, off] of cardSubs) {
      if (ids.includes(id)) continue;
      off();
      cardSubs.delete(id);
    }
    for (const id of ids) {
      if (cardSubs.has(id)) continue;
      const changed = () => {
        if (talkSub === null || talkSub.id !== id) draw();
      };
      const offs = [store.subscribe("turns:" + id, changed), store.subscribe("sends:" + id, changed)];
      cardSubs.set(id, () => offs.forEach((off) => off()));
    }
    return ids.filter((id) => id !== talk).map((id) => "turns:" + id);
  }

  /** 札の会話が替わったか（1024px 以上で、動いている会話の並びが今の購読と違う） */
  function cardsMoved() {
    const ids = S.wide ? runIds(store.get().running) : [];
    return ids.length !== cardSubs.size || ids.some((id) => !cardSubs.has(id));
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
   * 会話の面の形（talk の入力が前と同じ object・同じ id・同じゾーン・同じ日・同じ 読み足し中・同じ送っている最中の文 なら、前の結果をそのまま返す）。
   * 下端の近さ・見た行は鍵に入れない（既読や scroll で行の形を作り直さない。§4.6 の N1b-1）。「↓ 新しい返事」は描くたびに withBelow が足す。入力欄（打つたびに替わる）も入れない
   */
  function talkOf(st) {
    const id = talkSub ? talkSub.id : null;
    const turns = id === null ? undefined : st.turns[id];
    const topics = st.topics;
    const zone = st.status && typeof st.status.timeZone === "string" ? st.status.timeZone : null;
    const now = clock.now();
    const day = zoned(now, zone)?.date ?? "";
    const olderBusy = id !== null && S.olderBusy.has(id);
    const sends = id === null ? undefined : st.sends[id];
    if (memo && memo.id === id && memo.turns === turns && memo.topics === topics && memo.zone === zone && memo.day === day && memo.olderBusy === olderBusy && memo.sends === sends) return memo.view;
    memo = { id, turns, topics, zone, day, olderBusy, sends, view: talkView({ id, turns, topics, zone, now, olderBusy, sends }) };
    return memo.view;
  }

  /**
   * 描きに渡す会話の面（読めた会話だけ、行の形に below と入力欄の形 compose を足した新しい object。ほかは compose を null にした写し）。below は 下端の近くでない・最後の本物の行が返事・見た行より新しい が揃った時だけ。
   * 「行が替わったか」の見比べと shownTalk には、足す前の行の形を使う
   */
  function withBelow(view, st) {
    const now = clock.now();
    // 1024px 以上は頭の「動いている N · 待ち N」を出さない（右の柱の札がその代わり。§4.6 の N6b）
    const live = S.wide ? null : liveView({ running: st.running, topics: st.topics, at: runAt, now, stopping: S.stopping, open: S.liveOpen });
    // 会話の上の 1 段（§4.6 の N5。読めていない・消えた会話でも出す）
    const strip = stripView({ topics: st.topics, seen: st.seen, running: st.running, open: view.id, title: view.title, zone: st.status && typeof st.status.timeZone === "string" ? st.status.timeZone : null });
    if (view.state !== "ready") return { ...view, compose: null, live, tail: null, cards: [], more: null, strip };
    const t = st.turns[view.id];
    const turns = t && Array.isArray(t.turns) ? t.turns.filter((turn) => turn && typeof turn === "object") : [];
    const seenId = st.seen ? st.seen[view.id] : undefined;
    return { ...view, below: newBelow({ nearEnd: S.near !== false, turns, seenId }), compose: formOf(view), live, tail: tailOf(view, st, now), cards: cardsOf(view, st, now), more: { open: S.menu === view.id, items: menuOf(view, st) }, strip };
  }

  /** カードの入力（answered と pending は呼ぶ側が足す） */
  function cardInput(view, st, now) {
    const closing = !!(st.pending && st.pending["close:" + view.id]) && !S.confirming.has(view.id);
    return { id: view.id, chan: view.chan, turns: st.turns[view.id], closing, drafts: S.asks, picked: S.picks.get(view.id), now };
  }

  /**
   * 受け付けた印（会話の中のカードとあなたの番のカードで共通）のうち、今読んでいる会話の行と一覧の読みのどちらにももう無いカードの分を外す。
   * 読んでいない会話の行は古いかもしれないので見ない（一覧だけで決める）
   */
  function pruneAnswered(st) {
    if (S.answered.size === 0) return;
    const listed = answerKeys(st.topics);
    for (const [key, id] of S.answered) {
      if (listed.has(key)) continue;
      if (talkSub && talkSub.id === id && cardKeys({ id, turns: st.turns[id] }).has(key)) continue;
      S.answered.delete(key);
    }
  }

  /** 会話の中のカード（n-ask.js の cardsView。読めた会話だけ）。受け付けた印は、もう無いカードの分を外してから使う */
  function cardsOf(view, st, now) {
    if (!view || view.state !== "ready") return [];
    const input = cardInput(view, st, now);
    pruneAnswered(st);
    return cardsView({ ...input, pending: st.pending, answered: new Set(S.answered.keys()) });
  }

  /** 今の会話に出ている、押せるカード（key が合い、送っている最中でない物。無ければ null） */
  function liveCard(key) {
    const view = shownTalk === null ? null : shownTalk.view;
    if (!view || view.state !== "ready" || !talkSub || view.id !== talkSub.id || !talkBase() || pushed()) return null;
    const card = cardsOf(view, store.get(), clock.now()).find((c) => c.key === key);
    return card && card.busy !== true ? card : null;
  }

  /** 今の会話の保留中の要求（許可・質問。id が合う物だけ） */
  function askOf(pid) {
    const t = talkSub ? store.get().turns[talkSub.id] : null;
    const p = t && t.channel && typeof t.channel === "object" ? t.channel.permission : null;
    return p && typeof p === "object" && p.id === pid ? p : null;
  }

  /**
   * カードの答えを送った後: 送っている間の形を描き、返ったら 受け付けた（カードを外す・ok を呼ぶ）か、通らなかった（押せる形のまま理由を 1 行・fail を呼ぶ）を描く。
   * 押したボタンが消える・押せなくなるので、焦点が失われていれば PC は入力欄・タッチが主の端末は題へ
   */
  function sendCard(id, key, p, noteOf, ok, fail) {
    S.notes.delete(id);
    draw();
    p.then(
      () => {
        S.answered.set(key, id);
        if (ok) ok();
        drawSettled();
        page.refocus(page.touch() ? "title" : "input");
      },
      (err) => {
        const note = noteOf(err);
        if (note !== null) S.notes.set(id, note);
        if (fail) fail(err);
        drawSettled();
        page.refocus(page.touch() ? "title" : "input");
      },
    );
  }

  /** 質問の選びを 1 問替えて描く（読めない問・送っている最中は何もしない） */
  function editAsk(pid, index, change) {
    const card = liveCard("permit:" + pid);
    if (!card || card.kind !== "question" || !Number.isInteger(index) || index < 0 || index >= card.questions.length) return;
    const prev = S.asks.get(pid);
    const drafts = Array.isArray(prev) && prev.length === card.questions.length ? prev.slice() : emptyDraft(card.questions.length);
    drafts[index] = change(drafts[index], card.questions[index].multi === true);
    S.asks.set(pid, drafts);
    return card;
  }

  /** カードの口（name ごと。今の会話に出ている押せるカードにだけ効く） */
  const cardOn = {
    permit(pid, decision) {
      const card = liveCard("permit:" + pid);
      const p = askOf(pid);
      if (!card || card.kind !== "permission" || !p || !["allow", "always", "deny"].includes(decision) || (decision === "always" && card.rule === "")) return;
      const id = talkSub.id;
      sendCard(id, card.key, store.permit(id, pid, decision, p.requestHash), permitNote);
    },
    answer(pid) {
      const card = liveCard("permit:" + pid);
      const p = askOf(pid);
      if (!card || card.kind !== "question" || card.ready !== true || !p) return;
      const picks = questionPicks(p.question.questions, S.asks.get(pid));
      if (picks === null) return;
      const id = talkSub.id;
      const forget = () => S.asks.delete(pid);
      sendCard(id, card.key, store.answer(id, pid, p.requestHash, picks), answerNote, forget, (err) => {
        if (err && (err.status === 404 || err.status === 409)) forget();
      });
    },
    dismiss(pid) {
      const card = liveCard("permit:" + pid);
      const p = askOf(pid);
      if (!card || card.kind !== "question" || !p) return;
      const id = talkSub.id;
      const forget = () => S.asks.delete(pid);
      sendCard(id, card.key, store.permit(id, pid, "deny", p.requestHash), answerNote, forget, (err) => {
        if (err && (err.status === 404 || err.status === 409)) forget();
      });
    },
    pick(pid, index, label, checked) {
      if (editAsk(pid, index, (d, multi) => pickLabel(d, multi, label, checked === true))) draw();
    },
    pickOther(pid, index, checked) {
      if (editAsk(pid, index, (d, multi) => pickOther(d, multi, checked === true))) draw();
    },
    /** 「その他」に打った（欄は制御しないので、答えられるかが替わった時だけ描く） */
    other(pid, index, text) {
      const before = liveCard("permit:" + pid);
      const card = editAsk(pid, index, (d) => ({ ...d, text: typeof text === "string" ? text : "" }));
      if (!card || !before) return;
      const p = askOf(pid);
      const ready = !!p && questionPicks(p.question.questions, S.asks.get(pid)) !== null;
      if (ready !== (before.ready === true)) draw();
    },
    task(index, checked) {
      const id = talkSub ? talkSub.id : null;
      const card = id === null ? null : liveCard("close:" + id);
      if (!card || !Number.isInteger(index) || index < 0 || index >= card.tasks.length) return;
      const set = new Set(S.picks.get(id) || []);
      if (checked === true) set.add(index);
      else set.delete(index);
      S.picks.set(id, set);
      draw();
    },
    close(which) {
      const id = talkSub ? talkSub.id : null;
      const card = id === null ? null : liveCard("close:" + id);
      if (!card) return;
      let selected;
      if (which === "all" || which === "none") selected = which;
      else if (which === "picked" && card.picked.length > 0) selected = card.picked.slice();
      else return;
      S.confirming.add(id);
      const p = store.closeConfirm(id, selected);
      p.then(
        () => S.confirming.delete(id),
        () => S.confirming.delete(id),
      );
      sendCard(id, card.key, p, closeNote, () => S.picks.delete(id));
    },
    move(mid, action) {
      const card = liveCard("move:" + mid);
      if (!card || card.kind !== "move" || (action !== "accept" && action !== "keep")) return;
      const id = talkSub.id;
      sendCard(id, card.key, store.moveAnswer(id, mid, action), moveNote);
    },
  };

  /** 会話の尾（n-live.js の tailView。読めた会話だけ） */
  function tailOf(view, st, now) {
    if (!view || view.state !== "ready") return null;
    const zone = st.status && typeof st.status.timeZone === "string" ? st.status.timeZone : null;
    return tailView({ id: view.id, chan: view.chan, turns: st.turns[view.id], running: st.running, topics: st.topics, at: runAt, now, stopping: S.stopping, continued: S.continued, continuing: S.continuing, zone, dropped: S.noretried, noretrying: S.noretrying });
  }

  /** 経過を進める予約を合わせる（会話のタブを描いていて、表に出ていて、動いているターンが在る間だけ 1 つ） */
  function armTick(want) {
    if (want && tickTimer === null) {
      tickTimer = clock.set(() => {
        tickTimer = null;
        draw();
      }, LIVE_TICK_MS);
    } else if (!want && tickTimer !== null) {
      clock.clear(tickTimer);
      tickTimer = null;
    }
  }

  /** 箱の高さが替わるかもしれない描き（尾の行・一覧が出た・消えた）。替わる前に下端の近くに居たなら下端へ付け直す */
  function drawSettled() {
    const was = nearBefore();
    draw();
    settle(was);
  }

  /** 会話の面の入力欄の形（n-send.js の composeView。読めていない会話は null） */
  function formOf(view) {
    const id = view ? view.id : null;
    return composeView({ view, draft: drafts.get(id) || "", sending: S.sending.has(id), note: S.notes.get(id) || null, touch: page.touch() });
  }

  /** 入力欄の形が同じか（押せるか・字数・知らせ。打った時にだけ比べる） */
  function sameForm(a, b) {
    if (!a || !b || a.kind !== "input" || b.kind !== "input") return a === b;
    const ca = a.count ? a.count.text + (a.count.over ? "+" : "") : "";
    const cb = b.count ? b.count.text + (b.count.over ? "+" : "") : "";
    return a.gate === b.gate && ca === cb && a.note === b.note;
  }

  /** 下書きを覚える（ほかの会話の分は、今覚えている物を読んでから保つ） */
  function saveDraft(id) {
    keep.set(DRAFTS_KEY, writeDrafts(keep.get(DRAFTS_KEY), id, drafts.get(id) || ""));
  }

  /** 今の会話の行（読めていなければ null） */
  function readyTurns() {
    const id = talkSub ? talkSub.id : null;
    const t = id === null ? null : store.get().turns[id];
    return t && t.loaded && !t.missing ? t : null;
  }

  /**
   * 会話の面の最初の行の id と最後の行の鍵（描いた後に、上に足されたか・下に足されたかを比べる）。
   * 最後は描く行の鍵なので、送っている最中の仮の行が足された時も「下に足された」（§4.6 の N1b-2。既読は turn だけを見る maybeRead のまま）
   */
  function edgesOf(view) {
    const t = view.state === "ready" ? readyTurns() : null;
    const first = t && t.turns.length > 0 && t.turns[0] ? t.turns[0].id : null;
    const rows = t && Array.isArray(view.rows) ? view.rows : [];
    return { view, first, last: rows.length > 0 ? rows[rows.length - 1].key : null };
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

  /**
   * 高さを替える前の下端の近さ（読めた会話が下に出ていれば、箱を測り直す。turnsChanged と同じ取り方。出ていなければ S.near）。
   * 手順の <details> を開いた後などは scroll が来ないまま下端から離れているので、S.near をそのまま使わない
   */
  function nearBefore() {
    const shown = shownTalk !== null && shownTalk.view.state === "ready" && talkBase() !== null;
    const box = shown ? page.talkBox() : null;
    return box ? nearEnd(box) : S.near;
  }

  /**
   * 箱の高さが scroll 無しに替わった後（§4.6 の N1b-3）。was は替わる前の下端の近さ（今 測り直した近さでは決めない。縮んだ箱は scroll が来ないまま下端から離れる）。
   * 近くに居たなら下端へ付け直す（描かない）。居なかったなら動かさずに測り直し、近さが替わった時だけ描く（箱が広がって下端に届いた → 既読・「↓ 新しい返事」）。会話のタブで読めた会話の時だけ
   */
  function settle(was) {
    if (!talkBase() || !readyTurns()) return;
    if (was) {
      page.talkTo("end");
      return;
    }
    const near = nearEnd(page.talkBox());
    if (near === S.near) return;
    S.near = near;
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
      // 終わった後: 覚えを残さない（後の scroll の読み足しで題へ飛ばない）。描きが投げても残らないよう、描く前に消す
      // （前が尽きた時は、データ層が行を足した知らせの描きで既にボタンが消えている。読み込み中の字は前が在る間だけ出るので）
      if (olderPressed === id) olderPressed = null;
      draw();
    });
    return true;
  }

  /** 経路が変わった後: 会話を合わせて描き、タブの上で会話が替わったら題へ焦点 */
  function routed() {
    const moved = sync();
    syncTake();
    draw();
    if (moved) page.focusTitle();
  }

  // ===== 描く =====

  /**
   * 描く。会話の面が前と替わる時は、描く直前に箱を測り（同じ会話を続けて描く時だけ。measured は呼ぶ側が今測った箱）、描いた後に箱を送ってから既読を見る。
   * 会話のタブを離れる時は、描く前に箱の位置を覚える。入力欄が出る会話が替わった（出た・消えた・別の会話）時は、描いた直後・箱を送る前に欄の字をその会話の下書きに書き替える
   * （欄は制御しないので、前の会話の字が 1 描きも残らないように。字で欄の高さが替わってから下端へ送る）。
   * 入力欄が無い・押して入る画面が重なる・つなぎ直しの面の時は、描く前に打っている間を終える（焦点の外れが来ない事が在る）。押して始めた読み足しで上端のボタンが消えたら、焦点が失われていれば題へ
   */
  function draw(measured = null) {
    const st = store.get();
    // 止めたターンが消えた・別のターンになった会話は、また止められる。動いている・待ちが無くなったら一覧を閉じる
    S.stopping = pruneStopping(S.stopping, st.running);
    if (S.liveOpen && (S.wide || liveView({ running: st.running, topics: st.topics, at: runAt, now: 0, stopping: null, open: false }) === null)) S.liveOpen = false;
    const since = S.offlineAt === null ? 0 : clock.now() - S.offlineAt;
    const offlineMs = S.offlineHeld ? Math.max(BAND_HOLD_MS, since) : since;
    const talk = talkBase() ? talkOf(st) : null;
    // 押して始めた読み足しの覚えは、その会話を会話のタブで見ている間だけ
    if (olderPressed !== null && (talk === null || talk.id !== olderPressed || pushed())) olderPressed = null;
    const prev = shownTalk;
    let before = null;
    if (prev !== null && talk === null) {
      const box = prev.view.state === "ready" ? page.talkBox() : null;
      S.talkTop = box ? { id: prev.view.id, top: box.scrollTop, height: box.scrollHeight, first: prev.first, near: S.near } : null;
    } else if (prev !== null && talk !== null && talk !== prev.view && prev.view.state === "ready" && talk.state === "ready" && talk.id === prev.view.id) {
      before = measured || page.talkBox();
    }
    // `⋯` の一覧は、その会話を会話のタブで見ている間だけ
    if (S.menu !== null && (talk === null || talk.state !== "ready" || talk.id !== S.menu || pushed() || S.next !== null)) S.menu = null;
    const shown = talk === null ? null : withBelow(talk, st);
    const form = shown === null ? null : shown.compose;
    const next = form !== null && form.kind === "input" ? form.id : null;
    if (next === null || pushed() || st.conn === "auth") S.typing = false;
    const center = centerBase();
    const tasksBase = center.tab === "tasks";
    // 確かめ・押した行の 1 行・完了の節の数は、タスクのタブを離れたら戻す
    if (!tasksBase) {
      S.ask = null;
      setMsg(null);
      S.doneShown = DONE_SHOWN;
    }
    const tasks = tasksOf(st);
    const noticesBase = center.tab === "notices";
    if (!noticesBase) S.noteMsg = null;
    const notices = noticesOf(st, noticesBase);
    const topicsBase = topicsShown();
    const turnBase = turnShown();
    if (!turnBase) turnAsk.leave();
    pruneAnswered(st);
    const turn = turnView({ topics: st.topics, seen: st.seen, zone: st.status && typeof st.status.timeZone === "string" ? st.status.timeZone : null, now: clock.now(), ask: turnAsk.input(st) });
    const lives = S.wide ? livesOf(st, next) : null;
    // 話題を始めるの形は #/new に入った時に作り、出たら捨てる（出の動きの間は描き続ける）
    // 「この話題」の確かめ・押した行の 1 行・送っているモードは、画面を出たら戻す
    const onOps = S.route.kind === "push" && S.route.name === "topic";
    if (!onOps) {
      S.opAsk = null;
      S.opMsg = null;
      S.modeWant = null;
    }
    // 「場所を替える」の確かめと 1 行も、画面を出たら戻す
    const onPlace = S.route.kind === "push" && S.route.name === "place";
    if (!onPlace) {
      S.placeAsk = null;
      S.placeMsg = null;
    }
    // 設定の「場所の担当」の形は #/look に入った時に作って General を読み、出たら捨てる
    const onLook = S.route.kind === "push" && S.route.name === "look";
    if (!onLook) S.look = null;
    else if (S.look === null) {
      S.look = { seq: ++S.lookSeq, place: START_GENERAL, state: "wait", initial: "", ver: 0, label: "", model: PLACE_MODEL_NONE, msg: null };
      loadLook();
    }
    const onNew = S.route.kind === "push" && S.route.name === "new";
    if (!onNew) S.start = null;
    else if (S.start === null) {
      const back = S.startBack;
      S.startBack = null;
      S.topicMsg = null;
      const text = back ? back.text : "";
      S.start = { seq: ++S.startSeq, place: S.route.id || (back ? back.place : START_GENERAL), text, initial: text, model: back ? back.model : null, error: null, field: null };
    }
    env.draw({
      route: S.route,
      base: center,
      leaving: S.next !== null,
      band: bandOf({ conn: st.conn, status: st.status, offlineMs }),
      gate: st.conn === "auth",
      pref: S.pref,
      badges: { turn: { count: turn.count }, tasks: { count: tasks.count }, notices: { count: notices.count } },
      talk: shown,
      tasks: tasksBase ? tasks : null,
      notices: noticesBase ? notices : null,
      topics: topicsBase ? topicsOf(st) : null,
      turn: turnBase ? turn : null,
      start: S.start === null ? null : startView({ topics: st.topics, status: st.status, models: modelsOf(st.models), form: S.start, busy: !!st.pending.start }),
      placeSet: S.look === null ? null : placeSetView({ topics: st.topics, models: modelsOf(st.models), form: S.look, busy: !!st.pending.placeSet }),
      take: takeOf(st),
      ops: onOps ? opsOf(st, talk) : null,
      place: onPlace ? placeShape(st) : null,
      typing: S.typing,
      wide: S.wide,
      lives,
      on,
    });
    // 経過の字が出ているのは、今の会話の尾の行と、開いている一覧だけ
    // 保留の残り（カードの右の字）も 1 秒ごとに替わる
    const counting = shown !== null && Array.isArray(shown.cards) && shown.cards.some((c) => typeof c.left === "string" && c.left !== "");
    // あなたの番のカードの許可・質問の残りも同じ
    const turnCounting = turnBase && turn.cards.some((c) => c.answer && typeof c.answer.left === "string" && c.answer.left !== "");
    // 右の柱の札の経過も同じ（§4.6 の N6b）
    const ticking = (talk !== null && talk.id !== null && (runOf(st.running, talk.id) !== null || (S.liveOpen && Array.isArray(st.running) && st.running.length > 0) || counting)) || turnCounting || (lives !== null && lives.cards.length > 0);
    armTick(ticking && page.visible());
    shownForm = form;
    const stripNow = shown !== null && Array.isArray(shown.strip) ? (shown.strip.find((x) => x.current) || { key: null }).key : null;
    if (stripNow !== shownStrip) {
      shownStrip = stripNow;
      if (stripNow !== null) page.stripTo();
    }
    if (next !== shownCompose) {
      shownCompose = next;
      if (next !== null) page.draft(drafts.get(next) || "");
    }
    // 札の入力欄が新しく出た会話は、描いた直後に欄の字をその会話の下書きにする（欄は制御しない）
    const cardForms = new Map(lives === null ? [] : lives.cards.filter((c) => c.form !== null).map((c) => [c.id, c.form]));
    for (const id of cardForms.keys()) if (!shownCards.has(id) && typeof page.liveDraft === "function") page.liveDraft(id, drafts.get(id) || "");
    shownCards = cardForms;
    if (talk === null) {
      shownTalk = null;
      return;
    }
    const cur = talk === (prev && prev.view) ? prev : edgesOf(talk);
    shownTalk = cur;
    if (cur !== prev) placeTalk(prev, cur, before);
    // 押して始めた読み足しで前が尽き、［前の会話を読む］が消えた（押したボタンが無くなる）。押した会話と今の会話が同じ時だけ
    if (olderPressed !== null && olderPressed === talk.id && prev !== null && cur !== prev && prev.view.id === talk.id && prev.view.state === "ready" && talk.state === "ready" && hasOlder(prev.view) && !hasOlder(talk)) {
      olderPressed = null;
      page.refocus("title");
    }
    maybeRead();
  }

  /**
   * 右の柱の札の形（§4.6 の N6b）。center は真ん中に入力欄が出ている会話の id（その札には入力欄を出さない）。
   * 入力欄の形は会話の入力欄と同じ composeView（下書き・送っている最中・入力欄の上の 1 行は会話ごとに同じ物）。読めていない会話は入力欄なし
   */
  function livesOf(st, center) {
    const zone = st.status && typeof st.status.timeZone === "string" ? st.status.timeZone : null;
    const view = livesView({ running: st.running, topics: st.topics, turns: st.turns, sends: st.sends, at: runAt, now: clock.now(), stopping: S.stopping, zone });
    const hand = handChannel(st.topics);
    const cards = view.cards.map((c) => {
      const t = st.turns[c.id];
      const ready = !!t && t.loaded === true && t.missing !== true;
      const chan = ready && t.channel && typeof t.channel.kind === "string" ? t.channel.kind : null;
      const form = c.id === center || !ready ? null : composeView({ view: { state: "ready", id: c.id, chan, title: c.title, hand: c.id === hand }, draft: drafts.get(c.id) || "", sending: S.sending.has(c.id), note: S.notes.get(c.id) || null, touch: page.touch() });
      return { ...c, form: form !== null && form.kind === "input" ? form : null };
    });
    return { ...view, cards };
  }

  // ===== タスク =====

  /** タスクの面の形（今の状態・確かめ・押した行の 1 行・完了の節の数から） */
  function tasksOf(st) {
    const zone = st.status && typeof st.status.timeZone === "string" ? st.status.timeZone : null;
    return tasksView({ tasks: st.tasks, doneTasks: st.doneTasks, reminders: st.reminders, today: st.today, zone, now: clock.now(), pending: st.pending, ask: S.ask, msg: S.taskMsg, shown: S.doneShown });
  }

  // ===== 話題 =====

  /** 話題の面の形（いま開いている印は、会話のタブで最後に開いていた会話。無ければ右腕）と、足元に会話ログを出すか */
  function topicsOf(st) {
    const zone = st.status && typeof st.status.timeZone === "string" ? st.status.timeZone : null;
    const current = S.talkId !== null ? S.talkId : handChannel(st.topics);
    const view = topicsView({ topics: st.topics, seen: st.seen, done: st.topicsDone, open: S.doneGroup, q: S.topicQ, others: S.othersOpen, current, running: st.running, zone, now: clock.now() });
    return { ...view, dev: !!(st.status && st.status.devMode === true), startNote: S.topicMsg };
  }

  // ===== `⋯` と「この話題」 =====

  /**
   * 「この話題」の形（#/ch/<id>/topic の id の会話。題は会話の面の題）。要約を待つ印が終わっていれば外し、送っているモードは読みがその値になるまで札をその値にする
   */
  function opsOf(st, talk) {
    const id = S.route.kind === "push" && S.route.name === "topic" ? S.route.id : null;
    const turns = id === null ? undefined : st.turns[id];
    const now = clock.now();
    const mark = id === null ? null : S.summing.get(id) || null;
    if (mark !== null && !summaryLive(mark, turns, now)) S.summing.delete(id);
    const v = opsView({ id, turns, topics: st.topics, title: talk && talk.id === id ? talk.title : null, pending: st.pending, summing: S.summing.get(id) || null, ask: S.opAsk, msg: S.opMsg, now, models: modelsOf(st.models) });
    const want = S.modeWant;
    if (want === null || want.id !== id || v.mode === null) return v;
    if (v.mode.value === want.value && !st.pending["mode:" + id]) {
      S.modeWant = null;
      return v;
    }
    return { ...v, mode: { ...v.mode, value: want.value } };
  }

  /** `⋯` の一覧の行（右腕の会話には 留める・場所を替える を出さない） */
  function menuOf(view, st) {
    return moreItems({ id: view.id, hand: view.hand === true, topics: st.topics, pending: st.pending });
  }

  /** 「場所を替える」の形（#/ch/<id>/place の id の話題） */
  function placeShape(st) {
    const id = S.route.kind === "push" && S.route.name === "place" ? S.route.id : null;
    return placeView({ id, topics: st.topics, pending: st.pending, ask: S.placeAsk, msg: S.placeMsg });
  }

  /** 今出ている「場所を替える」の形（出ていない・出の最中・読めていない間は null） */
  function placeNow() {
    if (!(S.route.kind === "push" && S.route.name === "place") || S.next !== null) return null;
    const v = placeShape(store.get());
    return v.state === "ready" ? v : null;
  }

  /** 今出ている「この話題」の形（出ていない・出の最中は null） */
  function opsNow() {
    if (!(S.route.kind === "push" && S.route.name === "topic") || S.next !== null) return null;
    const st = store.get();
    const v = opsOf(st, talkBase() ? talkOf(st) : null);
    return v.state === "ready" ? v : null;
  }

  /** 押した行の 1 行を置く（「この話題」が同じ会話のまま出ている時だけ。描かない） */
  function opLine(id, key, kind, text) {
    if (text === null || !(S.route.kind === "push" && S.route.name === "topic" && S.route.id === id) || S.next !== null) return;
    S.opMsg = { key, kind, text };
  }

  /** 終わった後の焦点: 失われていれば押した行のボタン、それも押せなければ戻る */
  function opFocus(key) {
    page.focusPushSel('[data-k="' + key + '"] .n-ops-btn', true);
    page.focusPush();
  }

  /**
   * 待ちにする・閉じる・会話を新しくする・モデルを変える（choice はモデルの { key, label }）を送る。待ちは通ったら「待ちにしました」の 1 行、
   * 閉じる・新しくする・モデルを変えるは通ったら要約を待つ印を付け（その間は押せない。モデルを変えるは受け付けた 1 行も）、
   * SUMMARY_MAX_MS 経っても終わらなければ外して会話を読み直す。だめなら理由を 1 行
   */
  function runOp(id, key, choice) {
    const st = store.get();
    const t = st.turns[id];
    const ch = t && t.channel && typeof t.channel === "object" ? t.channel : {};
    const afterId = lastRealId(t);
    S.opMsg = null;
    const p = key === "wait" ? store.wait(id) : key === "close" ? store.close(id) : key === "model" ? store.model(id, choice.key) : store.renew(id);
    draw();
    p.then(
      () => {
        if (key === "wait") opLine(id, key, "ok", waitText(ch.title));
        else {
          if (key === "model") opLine(id, key, "ok", modelText(choice.label));
          const mark = { kind: key, afterId, at: clock.now() };
          S.summing.set(id, mark);
          clock.set(() => {
            if (S.summing.get(id) !== mark) return;
            S.summing.delete(id);
            store.refresh("turns:" + id);
            draw();
          }, SUMMARY_MAX_MS);
        }
        draw();
        opFocus(key);
      },
      (err) => {
        opLine(id, key, "err", key === "model" ? modelNote(err) : opNote(err));
        draw();
        opFocus(key);
      },
    );
  }

  // ===== 話題を始める =====

  /** #/new が出ていて、出の最中でない */
  function startOpen() {
    return S.route.kind === "push" && S.route.name === "new" && S.next === null;
  }

  /** 話題を始めるの形を替えて描く（出ていない・出の最中は何もしない） */
  function editStart(change) {
    if (!startOpen() || S.start === null) return;
    S.start = { ...S.start, ...change };
    draw();
  }

  /**
   * 送る（送っている間・空の時は送らない。空なら理由を出す）。通ったら会話を開き、だめなら理由を出す。
   * 応答が返った時に、送った時の形のまま #/new が出ていなければ画面は動かさない（最初の一言を下書きに戻すのはどちらでも）
   */
  function submitStart() {
    const form = S.start;
    if (!startOpen() || form === null || store.get().pending.start) return;
    const body = startBody(form, modelsOf(store.get().models));
    if (body === null) {
      editStart({ error: START_EMPTY, field: "text" });
      return;
    }
    S.start = { ...form, error: null, field: null };
    const seq = form.seq;
    const sent = { place: form.place, text: form.text, model: form.model };
    // 送った時の開きのままか（閉じた・開き直したなら、画面の形に触らない）
    const current = () => S.start !== null && S.start.seq === seq && startOpen();
    store.start(body).then(
      (data) => {
        const id = data && typeof data.channelId === "string" && /^\d{1,25}$/.test(data.channelId) ? data.channelId : null;
        if (id !== null && data.turn === "failed") {
          drafts.set(id, sent.text);
          saveDraft(id);
          S.notes.set(id, START_TURN_FAILED);
        }
        if (id === null || !current()) {
          draw();
          return;
        }
        const next = parseRoute("#/ch/" + id);
        nav.replace(null, hashOf(next));
        moveTo(next);
      },
      (err) => {
        const fail = startFailure(err);
        if (!current()) {
          if (fail !== null) {
            S.startBack = sent;
            S.topicMsg = fail.text;
          }
          draw();
          return;
        }
        editStart(fail === null ? {} : { error: fail.text, field: fail.field });
      },
    );
    draw();
  }

  // ===== 設定の「場所の担当」（#451 の PR-4） =====

  /** #/look が出ていて、出の最中でない */
  function lookOpen() {
    return S.route.kind === "push" && S.route.name === "look" && S.next === null;
  }

  /** 読んだ・保存した時の番号の形のまま #/look が出ているか */
  function lookCurrent(seq) {
    return S.look !== null && S.look.seq === seq && lookOpen();
  }

  /** 今の場所の担当を読む（応答は、読んだ時の番号のまま出ている時だけ取り込む。401 はつなぎ直しの面が出るので 1 行を出さない） */
  function loadLook() {
    if (S.look === null) return;
    const { seq, place } = S.look;
    store.placeSetGet(place).then(
      (data) => {
        if (!lookCurrent(seq)) return;
        const v = placeSetOf(data);
        S.look = { ...S.look, state: "ready", initial: v.label, ver: S.look.ver + 1, label: v.label, model: v.model, msg: null };
        draw();
      },
      (err) => {
        if (!lookCurrent(seq)) return;
        S.look = { ...S.look, state: "fail", msg: err && err.status === 401 ? null : { kind: "err", text: PLACE_LOAD_FAILED } };
        draw();
      },
    );
  }

  /** 保存する（保存している間は送らない）。通ったら応答の値に直して保存した 1 行、だめなら理由の 1 行 */
  function saveLook() {
    const form = S.look;
    if (!lookOpen() || form === null || form.state !== "ready" || store.get().pending.placeSet) return;
    const seq = form.seq;
    S.look = { ...form, msg: null };
    store.placeSetSave(form.place, placeSetBody(form)).then(
      (data) => {
        if (!lookCurrent(seq)) return;
        const v = placeSetOf(data);
        S.look = { ...S.look, initial: v.label, ver: S.look.ver + 1, label: v.label, model: v.model, msg: { kind: "ok", text: PLACE_SAVED } };
        draw();
      },
      (err) => {
        if (!lookCurrent(seq)) return;
        const fail = placeSetFailure(err);
        S.look = { ...S.look, msg: fail === null ? null : { kind: "err", text: fail } };
        draw();
      },
    );
    draw();
  }

  // ===== 取り込み =====

  /** #/cc/<id> が出ていて、出の最中でない */
  function takeOpen() {
    return S.route.kind === "push" && S.route.name === "take" && S.next === null;
  }

  /** 開いた・閉じた（出の始まり）を伝える。開いた時は話題のタブの 1 行を消す */
  function syncTake() {
    const id = takeOpen() ? S.route.id : null;
    if (id === takeShown) return;
    const prev = takeShown;
    takeShown = id;
    if (prev !== null) take.close(prev);
    if (id !== null) {
      S.topicMsg = null;
      take.open(id);
    }
  }

  /** 取り込みの形（#/cc/<id> の間だけ。出の動きの間も描き続ける）。行は cc: の行か、同じセッションの Claude Code のチャンネルの行 */
  function takeOf(st) {
    if (S.route.kind !== "push" || S.route.name !== "take") return null;
    const id = S.route.id;
    const list = st.topics && Array.isArray(st.topics.topics) ? st.topics.topics.filter((t) => t !== null && typeof t === "object") : [];
    const row = list.find((t) => t.id === "cc:" + id) || list.find((t) => t.origin === "cc" && t.sessionId === id) || null;
    const zone = st.status && typeof st.status.timeZone === "string" ? st.status.timeZone : null;
    const at = row !== null && typeof row.activityAt === "string" && row.activityAt !== "" ? row.activityAt : take.checkAt(id);
    return takeView(take.raw(id, row, row === null ? null : takePlace(row, null), at === null ? null : activityText(at, zone), oldHref("#/cc/" + id)));
  }

  /** 済んだ: 画面が出ていれば出来た話題の会話に置き換えて開く。離れていた・行き先が返らない時は話題のタブに 1 行 */
  function takeDone(sessionId, channelId, title) {
    if (channelId !== null && takeOpen() && S.route.id === sessionId) {
      const next = parseRoute("#/ch/" + channelId);
      nav.replace(null, hashOf(next));
      moveTo(next);
      return;
    }
    S.topicMsg = takeDoneText(title);
    draw();
  }

  let msgTimer = null;
  /** 押した行の 1 行を替える（結果は RESULT_MS で消して描き直し、焦点が失われていれば題へ。描かない） */
  function setMsg(m) {
    if (msgTimer !== null) clock.clear(msgTimer);
    msgTimer = null;
    S.taskMsg = m;
    if (m === null || m.kind !== "ok") return;
    msgTimer = clock.set(() => {
      msgTimer = null;
      if (S.taskMsg !== m) return;
      S.taskMsg = null;
      draw();
      page.refocus("title");
    }, RESULT_MS);
  }

  /** 焦点が失われていれば sel（無ければ null）へ、それも無ければ題へ */
  function refocusTo(sel) {
    if (sel !== null) page.focusSel(sel, true);
    page.refocus("title");
  }

  /**
   * タスクのタブの書く操作。key は押した行の鍵、run はデータ層の口を呼んで約束を返す、ok(data) は結果の文か null、undo は結果に［戻す］を付けるか、
   * to は通った後の焦点の行き先（sel か null）。押した印はデータ層が持つので、送った直後と終わった後に描く（印が消えても一覧が前と同じなら購読は鳴らない）。
   * 結果と失敗の 1 行は、押した時の節と位置に置く。通らなかった時の焦点はその行のボタン（無ければ題）
   */
  function taskAct(key, run, ok, undo, to) {
    const place = placeOf(tasksOf(store.get()), key);
    S.ask = null;
    setMsg(null);
    const p = run();
    draw();
    const line = (kind, text) => (text && place ? { key, where: place.where, index: place.index, title: place.title, kind, text, undo: kind === "ok" && undo } : null);
    p.then(
      (data) => {
        setMsg(line("ok", ok ? ok(data) : null));
        draw();
        refocusTo(to);
      },
      (err) => {
        setMsg(line("err", taskNote(err)));
        draw();
        refocusTo('[data-k="' + key + '"] button');
      },
    );
  }

  /** 行の題（リマインドは本文。無ければ ""） */
  const titleOf = (key) => {
    const place = placeOf(tasksOf(store.get()), key);
    return place ? place.title : "";
  };

  // ===== 通知 =====

  /**
   * 通知の面の形。見た印は、まだ無ければ読めた時の一番新しい時刻に（初めての端末で全部を数えない）、通知のタブが表に出ている間は一番新しい時刻まで進める（§4.6 の N4b。タブを開くと数が消える）。
   * 進めたら覚える（keep は投げない）
   */
  function noticesOf(st, open) {
    const zone = st.status && typeof st.status.timeZone === "string" ? st.status.timeZone : null;
    // status がまだ無い間は未定（null）。知らせが先に届いても、GitHub を読む前に見た印を決めない
    const githubOn = st.status ? !!(st.status.github && st.status.github.enabled === true) : null;
    const input = { notices: st.notices, github: st.github, githubOn, fired: st.fired, topics: st.topics, seen: st.seen, zone, now: clock.now(), pending: st.pending, msg: S.noteMsg };
    const v = noticesView({ ...input, seenAt: S.seenAt });
    const mark = nextSeen(v, S.seenAt, clock.now(), open && page.visible());
    if (mark === null) return v;
    S.seenAt = mark;
    keep.set(NOTICES_SEEN_KEY, mark);
    return noticesView({ ...input, seenAt: S.seenAt });
  }

  /** 上端の行にボタンが在るか（読み足せる・読み足している最中） */
  const hasOlder = (view) => view.older === "more" || view.older === "busy";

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

  function openPush(name, id = null) {
    if (pushed()) return;
    const under = S.route;
    const next = { kind: "push", name, id };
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
      if (pushed()) return;
      // 会話のタブの押し直しは右腕へ（問い 4 = a。§4.6 の N5。札と同じく履歴に積む。右腕を開いていれば何もしない）
      if (id === "talk" && S.route.kind === "tab" && S.route.tab === "talk") {
        on.hand();
        return;
      }
      if (S.route.kind === "tab" && S.route.tab === id) return;
      // 会話は、この画面で最後に開いていた会話（無ければ空の経路 = 右腕）
      const next = { kind: "tab", tab: id, id: id === "talk" ? S.talkId : null };
      if (hashOf(next) === "" && id !== "talk") return;
      nav.replace(null, hashOf(next));
      S.route = next;
      routed();
    },
    /** 1024px 以上で真ん中のタスク・通知の「‹ 会話」（Esc も）: 会話のタブへ（押したボタンは消えるので、焦点が失われていれば PC は入力欄・タッチは題） */
    talkBack() {
      if (!talkBackable()) return;
      on.tab("talk");
      page.refocus(page.touch() ? "title" : "input");
    },
    open: openTalk,
    hand() {
      const id = handChannel(store.get().topics);
      if (id !== null) openTalk(id);
    },
    look: () => openPush("look"),
    /** 話題のタブの［話題を始める］ */
    /** 話題のタブの［話題を始める］（place 無し）と群の見出しの［+］（place はその群の key。経路に書けない key なら place 無し） */
    start(place) {
      const id = typeof place === "string" && hashOf({ kind: "push", name: "new", id: place }) !== "" ? place : null;
      openPush("new", id);
    },
    /** 話題を始めるの場所・モデルを選んだ・一言を打った（打った時は描かない。理由の 1 行が出ていれば消して描く）・送る */
    startPlace(id) {
      if (typeof id === "string") editStart({ place: id });
    },
    startModel(id) {
      if (typeof id === "string") editStart({ model: id });
    },
    startInput(text) {
      if (!startOpen() || S.start === null || typeof text !== "string") return;
      const was = S.start;
      S.start = { ...was, text, ...(was.field === "text" ? { error: null, field: null } : {}) };
      if (was.field === "text" || JSON.stringify(draftCount(was.text)) !== JSON.stringify(draftCount(text))) draw();
    },
    startSubmit: submitStart,
    /** 設定の「場所の担当」: 場所を選んだ（読み直す。読めなかった場所は同じ場所でも読み直す）・モデルを選んだ・表示名を打った（打った時は描かない。1 行が出ていれば消して描く）・保存 */
    lookPlace(id) {
      if (!lookOpen() || S.look === null || typeof id !== "string" || (id === S.look.place && S.look.state !== "fail") || store.get().pending.placeSet) return;
      S.look = { seq: ++S.lookSeq, place: id, state: "wait", initial: "", ver: S.look.ver, label: "", model: PLACE_MODEL_NONE, msg: null };
      loadLook();
      draw();
    },
    lookModel(id) {
      if (!lookOpen() || S.look === null || typeof id !== "string") return;
      S.look = { ...S.look, model: id, msg: null };
      draw();
    },
    lookLabel(text) {
      if (!lookOpen() || S.look === null || typeof text !== "string") return;
      const had = S.look.msg !== null;
      S.look = { ...S.look, label: text, msg: null };
      if (had) draw();
    },
    lookSave: saveLook,
    /** 取り込み: 下の［取り込む］（確かめを作る）・確かめの［取り込む］［やめる］・［確かめ直す］ */
    takeGo() {
      if (takeOpen()) take.take(S.route.id);
    },
    takeOk() {
      if (takeOpen()) take.confirm(S.route.id);
    },
    takeNo() {
      if (takeOpen()) take.cancel(S.route.id);
    },
    takeRecheck() {
      if (takeOpen()) take.recheck(S.route.id);
    },
    /** 会話の頭の `⋯`: 小さい一覧を開く・閉じる（読めた会話を会話のタブで見ている間だけ）。開いたら、タッチが主でない端末は最初の行へ焦点 */
    more() {
      const view = shownTalk === null ? null : shownTalk.view;
      if (!view || view.state !== "ready" || !talkBase() || pushed() || S.next !== null) return;
      S.menu = S.menu === view.id ? null : view.id;
      draw();
      if (S.menu !== null && !page.touch()) page.focusSel(".n-more-list button");
    },
    /** 一覧の外を押した: 閉じる（焦点が失われていれば `⋯` へ） */
    moreOff() {
      if (S.menu === null) return;
      S.menu = null;
      draw();
      page.focusSel(".n-more-btn", true);
    },
    /**
     * 一覧の行（留める・場所を替える・この話題・設定。押せない行は何もしない）。閉じて `⋯` へ焦点を置いてから押して入る（戻った時の焦点の行き先）。
     * 留める・外すはその場で送り（データ層が先に手元を変える）、通らなかったらその会話の入力欄の上に理由を 1 行
     */
    moreGo(key) {
      const id = S.menu;
      const view = shownTalk === null ? null : shownTalk.view;
      const item = id === null || !view || view.id !== id ? null : menuOf(view, store.get()).find((i) => i.key === key);
      if (!item || item.off === true) return;
      S.menu = null;
      draw();
      page.focusSel(".n-more-btn");
      if (key === "pin") {
        const st = store.get();
        const on = !(Array.isArray(st.topics && st.topics.pins) && st.topics.pins.includes(id));
        S.notes.delete(id);
        store.pin(id, on).then(
          () => draw(),
          (err) => {
            const note = pinNote(err, pinMax(store.get().topics));
            if (note !== null) S.notes.set(id, note);
            draw();
          },
        );
        draw();
      } else if (key === "place") openPush("place", id);
      else if (key === "topic") openPush("topic", id);
      else openPush("look");
    },
    /** 「場所を替える」の場所を押した: その行に確かめを出して［やめる］へ焦点（押せない行は何もしない） */
    placePick(key) {
      const v = placeNow();
      const x = v ? v.places.find((p) => p.id === key) : null;
      if (!x || x.off) return;
      S.placeAsk = key;
      S.placeMsg = null;
      draw();
      page.focusPushSel(".n-ops-ask .n-ops-btn");
    },
    /** 確かめの［やめる］: 確かめを消し、その場所の行へ焦点 */
    placeKeep() {
      const key = S.placeAsk;
      if (key === null) return;
      S.placeAsk = null;
      draw();
      page.focusPushSel('[data-k="' + key + '"] .n-ops-btn');
    },
    /** 確かめの［変える］: POST。受け付けたら「変えています」の 1 行、だめなら理由。焦点が失われていれば戻るへ */
    placeYes(key) {
      const v = placeNow();
      if (!v || !v.ask || v.ask.key !== key || S.placeAsk !== key) return;
      const id = S.route.id;
      const name = (v.places.find((p) => p.id === key) || { label: key }).label;
      S.placeAsk = null;
      S.placeMsg = null;
      const p = store.place(id, key);
      draw();
      const here = () => S.route.kind === "push" && S.route.name === "place" && S.route.id === id && S.next === null;
      p.then(
        () => {
          if (here()) S.placeMsg = { kind: "ok", text: placeAccepted(name) };
          draw();
          page.focusPush();
        },
        (err) => {
          const text = placeNote(err);
          // 応答の前に画面を出ていたら、留めるの失敗と同じく会話の入力欄の上に 1 行
          if (text !== null) {
            if (here()) S.placeMsg = { kind: "err", text };
            else S.notes.set(id, text);
          }
          draw();
          page.focusPush();
        },
      );
    },
    /** 「この話題」の操作の行: 待ちにするはすぐ送り、閉じる・新しくするはその行に確かめを出して［やめる］へ焦点（押せない行は何もしない） */
    opAct(key) {
      const v = opsNow();
      const a = v ? v.acts.find((x) => x.key === key) : null;
      if (!a || a.off) return;
      if (key === "wait") {
        runOp(S.route.id, key);
        return;
      }
      S.opAsk = key;
      S.opMsg = null;
      draw();
      page.focusPushSel(".n-ops-ask .n-ops-acts .n-ops-btn");
    },
    /** 確かめの［やめる］: 確かめを消し、その行のボタンへ焦点 */
    opKeep() {
      const key = S.opAsk;
      if (key === null) return;
      S.opAsk = null;
      draw();
      page.focusPushSel('[data-k="' + key + '"] .n-ops-btn');
    },
    /** 確かめの押す字（閉じる・新しくする）とモデルの行（モデルを変える。choice はモデルの key）。確かめを出している行が押せる間だけ送る（今のモデル・知らないモデルは何もしない） */
    opYes(key, choice) {
      const v = opsNow();
      if (!v || S.opAsk !== key || !v.ask || v.ask.key !== key) return;
      const picked = key === "model" ? (Array.isArray(v.ask.choices) ? v.ask.choices.find((c) => c.key === choice && c.now !== true) : null) : null;
      if (key === "model" && !picked) return;
      S.opAsk = null;
      runOp(S.route.id, key, picked);
    },
    /** 許可のモードを選んだ（今の値・押せない間・知らない値は何もしない）。返るまで札は選んだ値。結果と失敗はモードの下に 1 行 */
    opMode(value) {
      const v = opsNow();
      if (!v || v.mode === null || v.mode.off || value === v.mode.value || !MODE_ROWS.some((m) => m.id === value)) return;
      const id = S.route.id;
      S.opMsg = null;
      S.modeWant = { id, value };
      const p = store.mode(id, value);
      draw();
      p.then(
        () => {
          opLine(id, "mode", "ok", modeText(value));
          draw();
        },
        (err) => {
          if (S.modeWant !== null && S.modeWant.id === id && S.modeWant.value === value) S.modeWant = null;
          opLine(id, "mode", "err", modeNote(err));
          draw();
        },
      );
    },
    back: closePush,
    gone: finishLeave,
    theme: (id) => setPref(THEME_KEY, id),
    color: (id) => setPref(COLOR_KEY, id),
    reopen: () => nav.reopen(),
    /** ［前の会話を読む］を押した（始めた・その会話を読み足している最中なら、前が尽きてボタンが消えた時に題へ焦点を送るために覚える） */
    older() {
      const id = talkSub ? talkSub.id : null;
      if (loadOlder() || (id !== null && S.olderBusy.has(id))) olderPressed = id;
    },
    /**
     * 「↓ 新しい返事」: すぐ下端へ。近いにして描き直すので、もう下端に居て scroll が来なくても既読が進み、ボタンが消える。
     * 押したボタンが消えるので、焦点が失われていれば PC は入力欄・タッチが主の端末と入力欄の無い会話は題へ
     */
    end() {
      if (!talkBase() || !readyTurns()) return;
      toEnd();
      page.refocus(page.touch() || shownCompose === null ? "title" : "input");
    },
    /**
     * 入力欄に打った: 画面に出ている会話の分だけ下書きを覚えて写しを書き、知らせを消す。描くのは入力欄の形（押せるか・字数・知らせ）が替わった時だけ。
     * 欄が伸び縮みしたかは測らず、打つ前（写しを書く前に箱を測る）に下端の近くに居たなら毎回 下端へ付け直す（描かない）
     */
    input(id, text) {
      if (id === null || id !== shownCompose || typeof text !== "string") return;
      const was = nearBefore();
      if (text === "") drafts.delete(id);
      else drafts.set(id, text);
      saveDraft(id);
      page.grow(text);
      S.notes.delete(id);
      const view = shownTalk === null ? null : shownTalk.view;
      if (!sameForm(shownForm, formOf(view))) draw();
      settle(was);
    },
    /** 入力欄で鍵を押した: Enter で送る鍵なら送りに行って true（送れなくても true。PC の Enter で空の改行を入れない） */
    key(id, k) {
      if (!sendKey({ ...(k && typeof k === "object" ? k : {}), touch: page.touch() })) return false;
      on.send(id);
      return true;
    },
    /**
     * 送る（画面に出ている会話と今読んでいる会話が同じで、送れる下書きが在り、その会話へ送っている最中でない時だけ）。
     * 押した瞬間に欄を空にし、データ層が仮の行を出したら下端へ送る（読み返している最中でも）。返ったら描き直し、送れなかったら文を欄に戻して知らせを出す（欄が伸びるので、近ければ下端へ付け直す）。
     * 焦点が失われていれば欄へ戻す（PC だけ。タッチが主の端末ではキーボードを勝手に出さない）
     */
    send(id) {
      if (id === null || id !== shownCompose || talkSub === null || id !== talkSub.id) return;
      if (!sendTo(id)) return;
      toEnd();
      if (!page.touch()) page.refocus("input");
    },
    /** 入力欄に焦点が入った: タッチが主の端末でだけ、打っている間にして下のタブを隠す（箱が伸びるので、近ければ下端へ付け直す） */
    focus() {
      if (!page.touch() || S.typing) return;
      const was = nearBefore();
      S.typing = true;
      draw();
      settle(was);
    },
    /** 入力欄から焦点が出た: 1 拍 置き、焦点が欄に戻っていなければ（［送る］を押して 1 度外れただけでなければ）下のタブを戻す */
    blur() {
      if (!S.typing) return;
      clock.set(() => {
        if (!S.typing || page.inInput()) return;
        const was = nearBefore();
        S.typing = false;
        draw();
        settle(was);
      }, 0);
    },
    /** 頭の「動いている N · 待ち N」を押した: 一覧を開く・閉じる（頭の下に出るので箱の高さが替わる） */
    live() {
      if (!talkBase()) return;
      S.liveOpen = !S.liveOpen;
      drawSettled();
    },
    /** 一覧の行を押した: 一覧を閉じ、その会話へ（今の会話なら閉じるだけ） */
    goLive(id) {
      S.liveOpen = false;
      openTalk(id);
      drawSettled();
    },
    /**
     * ［止める］（会話の尾か一覧の行）: その会話の実行中のターンを止める。止められるターンで、止めている最中でない時だけ。
     * 押した時から、そのターンが消えるまで「止めています」で押せない。通らなかったら押せる形に戻し、その会話の入力欄の上に理由を 1 行
     */
    stop(id) {
      stopRun(id, false);
    },
    /** 右の柱の札の［止める］（§4.6 の N6b）: 会話の［止める］と同じ。通らなかった理由は、その会話の入力欄の上（札か、真ん中に出ていれば真ん中）に 1 行 */
    liveStop(id) {
      stopRun(id, true);
    },
    /** 右の柱の札の入力欄に打った（§4.6 の N6b）: その札に入力欄が出ている会話の分だけ、会話の入力欄と同じく下書きを覚え、知らせを消す。描くのは入力欄の形が替わった時だけ */
    liveInput(id, text) {
      if (typeof id !== "string" || !shownCards.has(id) || typeof text !== "string") return;
      if (text === "") drafts.delete(id);
      else drafts.set(id, text);
      saveDraft(id);
      S.notes.delete(id);
      if (!sameForm(shownCards.get(id), cardForm(id))) draw();
    },
    /** 右の柱の札の入力欄で鍵を押した: 会話の入力欄と同じ決まりで、Enter で送る鍵なら送りに行って true */
    liveKey(id, k) {
      if (!sendKey({ ...(k && typeof k === "object" ? k : {}), touch: page.touch() })) return false;
      on.liveSend(id);
      return true;
    },
    /** 右の柱の札から送る（§4.6 の N6b）: その札に入力欄が出ている時だけ、会話の［送る］と同じ口で送る（真ん中の会話・既読・箱の位置は替えない） */
    liveSend(id) {
      if (typeof id !== "string" || !shownCards.has(id)) return;
      sendTo(id);
    },
    /**
     * ［続ける］: 手順の上限で止まった最後の返事の続きを頼む（今の会話で、出せる時だけ。送っている最中は押せない）。
     * 失敗で止まった返事なら［もう一度送る］（#622）として最後の発言を送り直す。受け付けたらその返事には出さない。通らなかったら入力欄の上に理由を 1 行
     */
    cont(id) {
      if (typeof id !== "string" || talkSub === null || talkSub.id !== id || S.continuing.has(id)) return;
      const tail = shownTalk === null ? null : tailOf(shownTalk.view, store.get(), clock.now());
      if (tail === null || tail.cont === null) return;
      const key = tail.cont.key;
      const resend = tail.cont.kind === "resend";
      S.continuing.add(id);
      S.notes.delete(id);
      draw();
      (resend ? store.resend(id) : store.resume(id)).then(
        () => {
          S.continuing.delete(id);
          S.continued.add(key);
          drawSettled();
        },
        (err) => {
          S.continuing.delete(id);
          const note = resend ? resendNote(err) : contNote(err);
          if (note !== null) S.notes.set(id, note);
          drawSettled();
        },
      );
    },
    /**
     * ［やり直さない］（#483）: 利用枠待ちの依頼の自動のやり直しを取り消す（今の会話で、尾に出ている時だけ。送っている最中は押せない）。
     * 受け付けたら尾から消す（一覧が読み直されると limited も消える）。通らなかったら入力欄の上に理由を 1 行
     */
    noretry(id) {
      if (typeof id !== "string" || talkSub === null || talkSub.id !== id || S.noretrying.has(id)) return;
      const tail = shownTalk === null ? null : tailOf(shownTalk.view, store.get(), clock.now());
      if (tail === null || tail.limit === null) return;
      const key = tail.limit.key;
      S.noretrying.add(id);
      S.notes.delete(id);
      draw();
      store.noretry(id).then(
        () => {
          S.noretrying.delete(id);
          S.noretried.add(key);
          drawSettled();
        },
        (err) => {
          S.noretrying.delete(id);
          const note = noretryNote(err);
          if (note !== null) S.notes.set(id, note);
          drawSettled();
        },
      );
    },
    /** タスクを完了にする・戻す、リマインドの次を飛ばす */
    taskDone(id) {
      const key = "task:" + id;
      const title = titleOf(key);
      taskAct(key, () => store.taskDone(id), () => doneText(title), true, '[data-k="' + key + '"] .n-task-undo');
    },
    /** 戻す（完了の節の印・結果の 1 行の［戻す］）。結果の文は出さない（今の画面と同じ）。焦点は開いている節に戻った行の印へ */
    taskReopen(id) {
      const key = "task:" + id;
      taskAct(key, () => store.taskReopen(id), null, false, '[data-k="' + key + '"] .n-task-chk');
    },
    /** 飛ばす: 結果は次の時刻。焦点はその行の［飛ばす］（押している間に外れた時だけ） */
    remSkip(id) {
      const key = "rem:" + id;
      const st = store.get();
      const zone = st.status && typeof st.status.timeZone === "string" ? st.status.timeZone : null;
      taskAct(key, () => store.reminderSkip(id), (data) => skipText(data && data.next, zone), false, '[data-k="' + key + '"] .n-rem-btn');
    },
    /**
     * ［対応］: その通知の PR・Issue の話題を作る（今の口。押している間は押せない）。結果はサーバーの文をその行の下に 1 行（話題が出来た・もう在る時は［開く］。時間では消えず、
     * 次の操作かタブを離れると消える）。通らなかったら理由を 1 行。焦点は失われていればその行のボタン（［開く］か［対応］）へ
     */
    noteAct(id) {
      const key = "gh:" + id;
      S.noteMsg = null;
      const p = store.githubAct(id);
      draw();
      p.then(
        (data) => {
          const r = actResult(data);
          S.noteMsg = { key, kind: "ok", text: r.text, open: r.open };
          draw();
          refocusTo('[data-k="' + key + '"] button');
        },
        (err) => {
          const text = actNote(err);
          S.noteMsg = text === null ? null : { key, kind: "err", text, open: null };
          draw();
          refocusTo('[data-k="' + key + '"] button');
        },
      );
    },
    /** 完了の節を DONE_MORE 件足す。焦点は新しく出た最初の行の印へ */
    taskMore() {
      const before = tasksOf(store.get()).done.filter((r) => r.ghost !== true).length;
      S.doneShown += DONE_MORE;
      draw();
      const row = tasksOf(store.get()).done.filter((r) => r.ghost !== true)[before];
      if (row) page.focusSel('[data-k="' + row.key + '"] .n-task-chk');
    },
    /** ［止める］: その行に確かめを出し、［やめる］へ焦点（戻せない操作なので、続けて押しても走らせない） */
    remAsk(id) {
      setMsg(null);
      S.ask = "rem:" + id;
      draw();
      page.focusSel(".n-rem-ask .n-rem-btn");
    },
    /** 確かめの［やめる］: 確かめを消し、その行の［止める］へ焦点 */
    remKeep() {
      const key = S.ask;
      if (key === null) return;
      S.ask = null;
      draw();
      page.focusSel('[data-k="' + key + '"] .n-rem-stop');
    },
    /** 止める（確かめの［止める］の後だけ）。焦点は次の行の最初のボタン（最後の行なら前の行） */
    remStop(id) {
      const key = "rem:" + id;
      if (S.ask !== key) return;
      const list = (tasksOf(store.get()).reminders || []).filter((r) => r.ghost !== true);
      const at = list.findIndex((r) => r.key === key);
      const near = at >= 0 ? list[at + 1] || list[at - 1] : null;
      const text = titleOf(key);
      taskAct(key, () => store.reminderCancel(id), () => stopText(text), false, near ? '[data-k="' + near.key + '"] .n-rem-btn' : null);
    },
    /** カードを押した・選んだ（name は cardOn の名前） */
    card(name, ...args) {
      if (typeof name === "string" && Object.hasOwn(cardOn, name)) cardOn[name](...args);
    },
    /** あなたの番のカードで押した・選んだ（id は会話の id、name は cardOn と同じ名前） */
    turnCard(id, name, ...args) {
      turnAsk.on(id, name, ...args);
    },
    /** 話題のタブの探す字が替わった */
    topicFind(text) {
      S.topicQ = typeof text === "string" ? text : "";
      draw();
    },
    /** 群の済みを開く・閉じる（開いておけるのは 1 つ。開くと、その群を ?done= ですぐ読む） */
    topicDone(key) {
      if (typeof key !== "string" || key === "") return;
      S.doneGroup = S.doneGroup === key ? null : key;
      store.topicsDone(S.doneGroup);
      draw();
    },
    /** 「ほかのプロジェクト」を開く・閉じる（探している間は開いたまま。覚えた開閉は変えない） */
    topicOthers() {
      if (S.topicQ.trim() !== "") return;
      S.othersOpen = !S.othersOpen;
      keep.set(OTHERS_KEY, S.othersOpen ? "1" : "0");
      draw();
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
    syncTake();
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
    // 実行中のターンが替わった: 受け取った時刻を覚え、尾の行が出た・消えた分を下端へ付け直す
    store.subscribe("running", () => {
      runAt = clock.now();
      // 右の柱の札の会話が替わったら、読む会話を合わせる（§4.6 の N6b）
      if (cardsMoved()) sync();
      drawSettled();
    });
    // タスク（下のタブの数・タスクの面）
    for (const kind of TASKS_OPEN) store.subscribe(kind, draw);
    // 通知（下のタブの数・通知の面）
    for (const kind of NOTICES) store.subscribe(kind, draw);
    // 既読が進んだ（ここで送った・ほかの窓や端末で読んだ）:「↓ 新しい返事」を消す
    store.subscribe("seen", draw);
    // モデルの一覧（話題を始める）
    store.subscribe("models", draw);
    // 一覧が届いた: 空の経路なら、ここで右腕に決める
    store.subscribe("topics", () => {
      sync();
      drawSettled();
    });
    return true;
  }

  /** 入力欄の字を、今その会話の欄が出ている所（真ん中か右の柱の札）に書く（どこにも出ていなければ書かない。戻ると draw が書く） */
  function writeField(id) {
    if (id === shownCompose) page.draft(drafts.get(id) || "");
    else if (shownCards.has(id) && typeof page.liveDraft === "function") page.liveDraft(id, drafts.get(id) || "");
  }

  /** 右の柱の札のその会話の入力欄の形（今の状態から。札に欄が出ていなければ null） */
  function cardForm(id) {
    if (!S.wide) return null;
    const card = livesOf(store.get(), shownCompose).cards.find((c) => c.id === id);
    return card ? card.form : null;
  }

  /**
   * 会話へ送る（真ん中の入力欄と右の柱の札で共通）。送れる下書きが在り、その会話へ送っている最中でない時だけ送って true。
   * 押した瞬間に欄を空にし、返ったら描き直し、送れなかったら文を欄に戻して（送っている間に打った字はその後ろ）その会話の入力欄の上に理由を 1 行（欄が伸びるので、近ければ下端へ付け直す）
   */
  function sendTo(id) {
    const text = (drafts.get(id) || "").trim();
    if (sendGate({ text, sending: S.sending.has(id) }) !== "ok") return false;
    S.sending.add(id);
    drafts.delete(id);
    saveDraft(id);
    S.notes.delete(id);
    writeField(id);
    const p = store.send(id, text);
    // データ層は同期で送っている行を足す（鍵は送るたびに違う。失敗の時にこの行を消す）
    const list = store.get().sends[id];
    const key = Array.isArray(list) && list.length > 0 ? list[list.length - 1].key : null;
    // 手は下端へ送る前に付ける（その描きが投げても、送っている最中が外れて文が戻る）
    p.then(
      () => {
        S.sending.delete(id);
        draw();
      },
      (err) => {
        const was = nearBefore();
        S.sending.delete(id);
        if (key !== null) store.dropSend(id, key);
        drafts.set(id, restoreDraft(text, drafts.get(id) || ""));
        saveDraft(id);
        const note = sendNote(err);
        if (note !== null) S.notes.set(id, note);
        writeField(id);
        draw();
        settle(was);
      },
    );
    // 描くのは、データ層が送っている行を足した知らせ（sends:<id>）を受けた購読（真ん中の会話か札）
    return true;
  }

  /**
   * ［止める］（会話の尾・一覧の行・右の柱の札）: その会話の実行中のターンを止める。止められるターンで、止めている最中でない時だけ。
   * 押した時から、そのターンが消えるまで「止めています」で押せない。通らなかったら押せる形に戻し、理由を 1 行:
   * own（札から）はその会話の入力欄の上、ほかは今見ている会話の入力欄の上（一覧からほかの会話を止めた時は、その会話の題を付ける）
   */
  function stopRun(id, own) {
    const run = typeof id === "string" ? runOf(store.get().running, id) : null;
    if (run === null || run.abortable !== true || S.stopping.has(id)) return;
    const seq = run.turnSeq;
    S.stopping.set(id, seq);
    S.notes.delete(id);
    draw();
    store.abort(id, seq).then(
      () => draw(),
      (err) => {
        if (S.stopping.get(id) === seq) S.stopping.delete(id);
        const note = stopNote(err);
        const here = own ? id : talkSub ? talkSub.id : null;
        if (note !== null && here !== null) S.notes.set(here, here === id ? note : "「" + liveTitle(store.get().topics, id) + "」: " + note);
        drawSettled();
      },
    );
  }

  /** 1024px 以上で、真ん中がタスク・通知で、押して入る画面もその出も無いか（「‹ 会話」で戻れる時） */
  function talkBackable() {
    if (!S.wide || pushed() || S.next !== null) return false;
    const tab = centerBase().tab;
    return tab === "tasks" || tab === "notices";
  }

  /**
   * キーを押した。Esc で `⋯` の一覧を閉じた・押して入る画面を閉じに行った・1024px 以上で真ん中のタスク・通知から会話へ戻ったら true（一覧が先。つなぎ直しの面が出ている間は聞かない。裏の経路が押して入る画面のままでも、黙って戻らない）。
   * composing は変換中か（変換を取り消す Esc で画面を閉じない）。mods は押している修飾 { ctrl, meta, shift, alt }。探す欄の修飾（n-calc.js の findMod。page.mac() なら ⌘ だけ・ほかは Ctrl だけ・Shift と Alt は無し）で 1024px 以上で押して入る画面が無い時の K は左の柱の探す欄へ焦点を送って true（§4.6 の N6a）
   */
  function keyDown(key, composing, mods) {
    if (composing === true || store.get().conn === "auth") return false;
    if ((key === "k" || key === "K") && findMod(mods, typeof page.mac === "function" && page.mac() === true)) {
      if (!S.wide || pushed() || S.next !== null) return false;
      if (S.menu !== null) {
        S.menu = null;
        draw();
      }
      page.focusFind();
      return true;
    }
    if (key !== "Escape") return false;
    // `⋯` の一覧が開いていれば、先に閉じて `⋯` へ
    if (S.menu !== null) {
      S.menu = null;
      draw();
      page.focusSel(".n-more-btn");
      return true;
    }
    if (talkBackable()) {
      on.talkBack();
      return true;
    }
    if (!pushed()) return false;
    closePush();
    return true;
  }

  /**
   * ほかの窓が覚えた物を替えた（key が null = 全部消した）。下書きは、今 入力欄が出ている会話のほかの分だけ取り込む（開いている欄の字は替えない。描かない）
   */
  function kept(key) {
    if (key === null || key === DRAFTS_KEY) {
      // 右の柱の札の欄（§4.6 の N6b）も、開いている欄なので替えない
      const open = [...(shownCompose === null ? [] : [shownCompose]), ...shownCards.keys()];
      const mine = new Map(open.map((id) => [id, drafts.get(id)]));
      drafts = readDrafts(keep.get(DRAFTS_KEY));
      for (const [id, text] of mine) {
        if (text === undefined) drafts.delete(id);
        else drafts.set(id, text);
      }
    }
    if (key === null || key === NOTICES_SEEN_KEY) {
      S.seenAt = keep.get(NOTICES_SEEN_KEY);
      if (key !== null) draw();
    }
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
    // 裏の間に止めた経過の予約を掛け直す（running が前と同じなら描きが来ないので、ここで描く）
    const running = store.get().running;
    // 保留の残りのカードが出ている間も同じ（残りの字が止まったままにならないよう）
    const counting = shownTalk !== null && talkBase() !== null && cardsOf(shownTalk.view, store.get(), clock.now()).some((c) => typeof c.left === "string" && c.left !== "");
    if (tickTimer === null && ((Array.isArray(running) && running.length > 0) || counting)) draw();
    // 通知のタブなら、裏の間に来た通知を見た事にする（一覧が前と同じなら描きが来ないので、ここで描く）
    else if (centerBase().tab === "notices") draw();
  }

  /** 1024px を跨いだ（§4.6 の N6a）: 柱の形を替え、真ん中の会話と読む種類を合わせて描く（経路は替えない） */
  function widened() {
    const wide = wideNow();
    if (wide === S.wide) return;
    S.wide = wide;
    routed();
  }

  /** 窓の大きさ・向きが替わった（箱の高さが scroll 無しに替わる。近かった時だけ下端へ） */
  function resized() {
    settle(S.near);
  }

  /** 根に書いた見えている所を替える（替わる前の下端の近さを測ってから書き、近かったなら下端へ付け直す。f が null なら全部 外す） */
  function refit(f) {
    const was = nearBefore();
    shownFit = f;
    page.fit(f);
    settle(was);
  }

  /**
   * 見えている所の大きさ・位置が替わった（visualViewport の resize・scroll と起動の時）。生きている見直しの予約は外す。
   * タッチが主の端末では、書く物が替わった時だけ根に書き、同じ値でも毎回ページを戻す（iOS は焦点でページを上へ送る）。タッチが主でない・測れない時は、書いた物が在れば外す
   */
  function viewport() {
    if (pinchTimer !== null) {
      clock.clear(pinchTimer);
      pinchTimer = null;
    }
    const v = page.touch() ? page.view() : null;
    if (v === null || typeof v !== "object") {
      if (shownFit !== null) refit(null);
      return;
    }
    const width = Math.round(v.width);
    const full = Math.max(fullHeights.get(width) || 0, v.height);
    const f = viewFit({ height: v.height, top: v.top, full, scale: v.scale });
    if (f === null) {
      // ピンチの最中: 書かず、高さを最大に入れず、書いた物もそのまま。広げている間は 250ms ごとに拾い直す（scale が 1 に戻った後の状態を取る）
      if (Math.abs(v.scale - 1) > PINCH_SLACK) pinchTimer = clock.set(viewport, PINCH_RECHECK_MS);
      return;
    }
    fullHeights.set(width, full);
    if (shownFit === null || f.h !== shownFit.h || f.top !== shownFit.top || f.kb !== shownFit.kb) refit(f);
    page.pin();
  }

  /** OS の明暗が変わった（theme-color を付け直す。描き直さない） */
  function schemeChanged() {
    applyPref();
  }

  return { start, on, routeChanged: reread, keyDown, kept, shown, schemeChanged, resized, viewport, widened };
}
