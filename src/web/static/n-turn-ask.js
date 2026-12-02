// 新しい入口のあなたの番のタブで、その場で答える配線（docs/plan/web-ui-home.md §4.6 の N3b）。n-run.js が 1 つ作り、描く時に input を turnView の ask へ渡し、押す・選ぶを on へ渡す。
// 送る口・本文（requestHash・answers・selected）・二重送信の止め（データ層の pending の鍵）・受け付けたら消える条件・通らなかった時の字は、会話の中のカード（n-run.js の cardOn。§4.6 の N1d）と同じ。
// 押した時のサーバーの読み（一覧の turn）に、押したカードと同じ key の物が在って送っている最中でない時だけ送る（読み直しの間に他の端末で答えられて要求が替わっていれば送らない）。
// 問い 6 = c: ［元に戻す］は出さず、押したらすぐ送る。通らなかったら押せる形のまま、そのカードの下に理由を 1 行（次にそのカードを押すか、タブを離れるまで）。
// 質問の選びと締めの候補の選びはこの画面の間だけ持つ（会話の中のカードの選びとは別）
import { answerNote, closeNote, emptyDraft, moveNote, permitNote, pickLabel, pickOther, questionPicks } from "./n-ask.js";
import { answerOf } from "./n-turn.js";

/**
 * env = { store, clock: { now }, draw(), shown()（あなたの番のタブが出ていて、押して入る画面が重なっていない間）, refocus()（焦点が失われていれば題へ） }。
 * 返す口: input(st)（turnView の ask）・on(channelId, name, ...args)・leave()（タブを離れた）
 */
export function createTurnAsk(env) {
  const { store, clock } = env;
  /** 質問の選び（要求の id → 問ごとの { labels, other, text }） */
  const asks = new Map();
  /** 締めの確認の候補の選んだ番号（会話の id → Set） */
  const picks = new Map();
  /** 受け付けたカード（key → 会話の id）。一覧の読みからカードが消えるまで、その番を出さない */
  const answered = new Map();
  /** 締めの確認から close/confirm を送っている会話の id */
  const confirming = new Set();
  /** 通らなかった時の 1 行（カードの key → 字） */
  const notes = new Map();

  /** 会話の id の番の元（話題か右腕。無ければ null） */
  function srcOf(topics, id) {
    const key = "ch:" + id;
    const list = [...(topics && Array.isArray(topics.topics) ? topics.topics : []), ...(topics && Array.isArray(topics.rightHands) ? topics.rightHands : [])];
    return list.find((t) => t && t.id === key && t.turn && typeof t.turn === "object") || null;
  }

  /** 受け付けた印のうち、今の読みにもうカードの無い分を外す */
  function prune(st) {
    for (const [key, id] of answered) {
      const card = answerOf("ch:" + id, srcOf(st.topics, id), { pending: st.pending, confirming, answered: null }, clock.now());
      if (card === null || card.key !== key) answered.delete(key);
    }
  }

  function input(st) {
    if (answered.size > 0) prune(st);
    return { pending: st.pending, drafts: asks, picks, answered: new Set(answered.keys()), confirming, notes };
  }

  /** 今出ている、押せるカード（会話の id と key が合い、送っている最中でない物。無ければ null） */
  function live(id, key) {
    if (typeof id !== "string" || id === "" || !env.shown()) return null;
    const st = store.get();
    const card = answerOf("ch:" + id, srcOf(st.topics, id), input(st), clock.now());
    return card && card.key === key && card.busy !== true ? card : null;
  }

  /** 今の読みの保留中の要求（許可・質問。id が合う物だけ） */
  function askOf(id, pid) {
    const src = srcOf(store.get().topics, id);
    const p = src ? src.turn.permission : null;
    return p && typeof p === "object" && p.id === pid ? p : null;
  }

  /** 送った後: 受け付けた（番を外す・ok）か、通らなかった（押せる形のまま理由を 1 行・fail）を描く。押したボタンが消える・押せなくなるので、焦点が失われていれば題へ */
  function send(id, key, p, noteOf, ok, fail) {
    notes.delete(key);
    env.draw();
    p.then(
      () => {
        answered.set(key, id);
        if (ok) ok();
        env.draw();
        env.refocus();
      },
      (err) => {
        const note = noteOf(err);
        if (note !== null) notes.set(key, note);
        if (fail) fail(err);
        env.draw();
        env.refocus();
      },
    );
  }

  /** 質問の選びを 1 問替える（読めない問・送っている最中は何もしない） */
  function editAsk(id, pid, index, change) {
    const card = live(id, "permit:" + pid);
    if (!card || card.kind !== "question" || !Number.isInteger(index) || index < 0 || index >= card.questions.length) return null;
    const prev = asks.get(pid);
    const drafts = Array.isArray(prev) && prev.length === card.questions.length ? prev.slice() : emptyDraft(card.questions.length);
    drafts[index] = change(drafts[index], card.questions[index].multi === true);
    asks.set(pid, drafts);
    return card;
  }

  const forgetOn = (pid) => (err) => {
    if (err && (err.status === 404 || err.status === 409)) asks.delete(pid);
  };

  /** カードの口（name ごと。会話の中のカードの cardOn と同じ引数の前に会話の id） */
  const by = {
    permit(id, pid, decision) {
      const card = live(id, "permit:" + pid);
      const p = askOf(id, pid);
      if (!card || card.kind !== "permission" || !p || !["allow", "always", "deny"].includes(decision) || (decision === "always" && card.rule === "")) return;
      send(id, card.key, store.permit(id, pid, decision, p.requestHash), permitNote);
    },
    answer(id, pid) {
      const card = live(id, "permit:" + pid);
      const p = askOf(id, pid);
      if (!card || card.kind !== "question" || card.ready !== true || !p) return;
      const answers = questionPicks(p.question.questions, asks.get(pid));
      if (answers === null) return;
      send(id, card.key, store.answer(id, pid, p.requestHash, answers), answerNote, () => asks.delete(pid), forgetOn(pid));
    },
    dismiss(id, pid) {
      const card = live(id, "permit:" + pid);
      const p = askOf(id, pid);
      if (!card || card.kind !== "question" || !p) return;
      send(id, card.key, store.permit(id, pid, "deny", p.requestHash), answerNote, () => asks.delete(pid), forgetOn(pid));
    },
    pick(id, pid, index, label, checked) {
      if (editAsk(id, pid, index, (d, multi) => pickLabel(d, multi, label, checked === true))) env.draw();
    },
    pickOther(id, pid, index, checked) {
      if (editAsk(id, pid, index, (d, multi) => pickOther(d, multi, checked === true))) env.draw();
    },
    /** 「その他」に打った（欄は制御しないので、答えられるかが替わった時だけ描く） */
    other(id, pid, index, text) {
      const before = live(id, "permit:" + pid);
      const card = editAsk(id, pid, index, (d) => ({ ...d, text: typeof text === "string" ? text : "" }));
      if (!card || !before) return;
      const p = askOf(id, pid);
      const ready = !!p && questionPicks(p.question.questions, asks.get(pid)) !== null;
      if (ready !== (before.ready === true)) env.draw();
    },
    task(id, index, checked) {
      const card = live(id, "close:" + id);
      if (!card || !Number.isInteger(index) || index < 0 || index >= card.tasks.length) return;
      const set = new Set(picks.get(id) || []);
      if (checked === true) set.add(index);
      else set.delete(index);
      picks.set(id, set);
      env.draw();
    },
    close(id, which) {
      const card = live(id, "close:" + id);
      if (!card) return;
      let selected;
      if (which === "all" || which === "none") selected = which;
      else if (which === "picked" && card.picked.length > 0) selected = card.picked.slice();
      else return;
      confirming.add(id);
      const p = store.closeConfirm(id, selected);
      p.then(
        () => confirming.delete(id),
        () => confirming.delete(id),
      );
      send(id, card.key, p, closeNote, () => picks.delete(id));
    },
    move(id, mid, action) {
      const card = live(id, "move:" + mid);
      if (!card || card.kind !== "move" || (action !== "accept" && action !== "keep")) return;
      send(id, card.key, store.moveAnswer(id, mid, action), moveNote);
    },
  };

  return {
    input,
    on(id, name, ...args) {
      if (typeof name === "string" && Object.hasOwn(by, name)) by[name](id, ...args);
    },
    /** タブを離れた（通らなかった時の 1 行を消す） */
    leave() {
      notes.clear();
    },
  };
}
