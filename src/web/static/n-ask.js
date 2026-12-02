// 新しい入口の会話の中のカード（docs/plan/web-ui-home.md §4.6 の N1d）: 許可・質問・締めの確認・付け替えの提案・止まった の形を作る純粋な関数と字。画面の物・時計に触らない（今の時刻は呼ぶ側が now で渡す）。引数が変でも投げない。
// 出す条件・選び方・送る形は今の画面（chat.js の cardItems・views.js の ccAskItem・ccQuestionPicks・pickOption）と同じ。許可と質問は保留中のプロジェクトのセッションの要求だけ（Claude Code のチャンネルのカードは古い画面）。
// 問い 6 = c: 答えた後の［元に戻す］は出さず、押したらすぐ送る。［もう一度送る］（止まったターンの送り直し）は V2 まで出さない。止まったカードは理由と、今の返事と同じ案内だけ
// 送っている間は押せない（データ層の pending の鍵。カードの key と同じ字）。受け付けたカードは、サーバーの読みからその要求が消えるまで出さない（answered）

/** 許可・質問のカードの下の文（端末の無いセッションの文。c-cards.js と同じ） */
export const PERMISSION_NOTE = "時間が過ぎると拒否になります。";
export const QUESTION_NOTE = "時間切れになったら、答えを発言で送ってください。";
/** 付け替えの提案の文（chat.js の moveCard と同じ） */
export const MOVE_TEXT = "会話は新しくなり、担当には要点を引き継ぎます。記録はこのまま残ります。ファイルは動かしません。";
/** 締めの確認・付け替えの提案の右の字 */
export const BOTH_PLACES = "Discord でも選べます";
/** 「その他」の上限（字。サーバーは src/cc/questions.ts の CC_QUESTION_OTHER_MAX_CHARS） */
export const OTHER_MAX = 1000;

/** 許可のモードの字（views.js の PERMISSION_MODES と同じ） */
const MODES = Object.freeze({
  default: "default（使うたびに確認）",
  acceptEdits: "acceptEdits（編集は確認なし）",
  plan: "plan（計画だけ）",
  auto: "auto（自動で判断）",
  dontAsk: "dontAsk（確認せずに拒否）",
  bypassPermissions: "bypassPermissions（確認なし）",
});

/** 止まった理由と案内（理由は返事の終わり方の字、案内はサーバーの返事 MAX_TURNS_REPLY・FAILURE_REPLY の後ろと同じ） */
const STOPPED = Object.freeze({
  max_turns: { reason: "手順の上限で止まりました", guide: "続ける場合はもう一度送ってください。" },
  failed: { reason: "止まりました", guide: "時間をおいてもう一度送ってください。" },
});

const str = (value) => (typeof value === "string" ? value : "");
const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const obj = (value) => (value && typeof value === "object" ? value : null);

/** 保留の残りの字（「残り 4 分 12 秒」。過ぎていれば「まもなく時間切れ」）と、60 秒を切ったか。期限が読めなければ null */
export function leftOf(expiresAt, now) {
  const at = typeof expiresAt === "string" ? Date.parse(expiresAt) : Number.NaN;
  const n = num(now);
  if (!Number.isFinite(at) || n === null) return null;
  const ms = at - n;
  if (ms <= 0) return { text: "まもなく時間切れ", urgent: true };
  const sec = Math.ceil(ms / 1000);
  return { text: "残り " + (sec >= 60 ? Math.floor(sec / 60) + " 分 " : "") + (sec % 60) + " 秒", urgent: ms < 60000 };
}

/** 質問の要求か（問が 1 つ以上） */
const isQuestion = (p) => !!(obj(p.question) && Array.isArray(p.question.questions) && p.question.questions.length > 0);

/** 問の並び（形の合う物だけ。合わない問が在れば null） */
function questionsOf(p) {
  if (!isQuestion(p)) return null;
  const list = p.question.questions;
  return list.every((q) => obj(q) && Array.isArray(q.options)) ? list : null;
}

/** 空の選び（問ごとに { labels, other, text }） */
export const emptyDraft = (count) => Array.from({ length: Math.max(0, count) }, () => ({ labels: [], other: false, text: "" }));

/** 選んだ状態（drafts が問の数と合わなければ空から） */
function draftOf(drafts, count) {
  return Array.isArray(drafts) && drafts.length === count ? drafts : emptyDraft(count);
}

/** 「その他」の文が送れる形か（前後の空白を除いて 1〜1,000 字） */
export function otherReady(text) {
  const n = [...str(text).trim()].length;
  return n >= 1 && n <= OTHER_MAX;
}

/** 問ごとの答え（/answer の answers）。答えていない問があれば null。複数選択の label は選択肢の順 */
export function questionPicks(questions, drafts) {
  if (!Array.isArray(questions) || !Array.isArray(drafts) || drafts.length !== questions.length) return null;
  const picks = [];
  for (let i = 0; i < questions.length; i++) {
    const d = obj(drafts[i]);
    const q = obj(questions[i]);
    if (!d || !q) return null;
    if (d.other === true) {
      if (!otherReady(d.text)) return null;
      picks.push({ other: str(d.text).trim() });
      continue;
    }
    const chosen = Array.isArray(d.labels) ? d.labels : [];
    const labels = (Array.isArray(q.options) ? q.options : []).map((o) => str(o && o.label)).filter((label) => chosen.includes(label));
    if (labels.length === 0) return null;
    picks.push({ labels });
  }
  return picks;
}

/** 選択肢を選んだ・外した後の 1 問の選び（「その他」は外れる。1 つ選ぶ形は入れ替える） */
export function pickLabel(draft, multi, label, checked) {
  const d = obj(draft) || { labels: [], other: false, text: "" };
  const labels = Array.isArray(d.labels) ? d.labels : [];
  const next = !multi ? [label] : checked ? (labels.includes(label) ? labels : [...labels, label]) : labels.filter((l) => l !== label);
  return { labels: next, other: false, text: str(d.text) };
}

/** 「その他」を選んだ・外した後の 1 問の選び（外せるのは複数選ぶ形だけ。選んだら選択肢は外れる） */
export function pickOther(draft, multi, checked) {
  const d = obj(draft) || { labels: [], other: false, text: "" };
  const other = multi ? checked === true : true;
  return { labels: other ? [] : Array.isArray(d.labels) ? d.labels : [], other, text: str(d.text) };
}

/** 締めの確認の候補の 1 行（「1. 題（期限 日）」） */
const taskLine = (task, i) => i + 1 + ". " + String(task && task.title) + (task && task.due ? "（期限 " + task.due + "）" : "");

/** 許可・質問のカード（保留中で id が数の時だけ。ほかは null） */
function askCard(p, drafts, pending, now) {
  if (!obj(p) || typeof p.id !== "number" || p.state !== "pending") return null;
  const key = "permit:" + p.id;
  const left = leftOf(p.expiresAt, now);
  const busy = !!(pending && pending[key]);
  const base = { key, id: p.id, left: left ? left.text : "", urgent: !!(left && left.urgent), busy };
  const questions = questionsOf(p);
  if (questions !== null) {
    const d = draftOf(drafts, questions.length);
    return {
      ...base,
      kind: "question",
      ready: questionPicks(questions, d) !== null,
      questions: questions.map((q, i) => ({
        legend: str(q.header).trim() ? str(q.header) : "問 " + (i + 1),
        text: str(q.question),
        multi: q.multiSelect === true,
        options: q.options.map((o) => ({ label: str(o && o.label), description: str(o && o.description) })),
        picked: d[i].labels.slice(),
        other: d[i].other === true,
        otherText: str(d[i].text),
      })),
    };
  }
  if (isQuestion(p)) return null;
  const mode = str(p.permissionMode);
  return {
    ...base,
    kind: "permission",
    tool: str(p.toolName),
    mode: mode === "" ? "" : Object.hasOwn(MODES, mode) ? MODES[mode] : mode,
    summary: str(p.summary),
    rule: str(p.alwaysRule),
    ruleNote: str(p.alwaysNote),
  };
}

/**
 * 会話の中のカードの並び（順は今の画面と同じ: 締めの確認 → 付け替えの提案 → 許可・質問 → 止まった）。o = { id, chan, turns（データ層の turns[id]）, run（この会話の実行中のターンか null）,
 * pending（データ層の pending）, drafts（要求の id → 質問の選び）, picked（締めの候補の選んだ番号の Set）, answered（受け付けたカードの key の Set）, now }。読めていない会話は空。
 * 一番上の答えるカードに strong（止まったカードは強くしない）
 */
export function cardsView(o) {
  const input = obj(o) || {};
  const t = obj(input.turns);
  const id = typeof input.id === "string" ? input.id : null;
  if (id === null || !t || t.loaded !== true || t.missing === true) return [];
  const ch = obj(t.channel);
  const chan = typeof input.chan === "string" ? input.chan : ch ? str(ch.kind) : "";
  const pending = obj(input.pending) || {};
  const answered = input.answered instanceof Set ? input.answered : new Set();
  const cards = [];
  if (ch && chan === "session" && ch.state !== "done" && obj(ch.closeDraft)) {
    const draft = ch.closeDraft;
    const tasks = Array.isArray(draft.tasks) ? draft.tasks : [];
    const picked = input.picked instanceof Set ? [...input.picked].filter((i) => Number.isInteger(i) && i >= 0 && i < tasks.length).sort((a, b) => a - b) : [];
    const key = "close:" + id;
    cards.push({ kind: "close", key, summary: str(draft.summary), tasks: tasks.map(taskLine), picked, busy: !!pending[key] });
  }
  const mp = ch ? obj(ch.moveProposal) : null;
  if (mp && (typeof mp.id === "number" || typeof mp.id === "string")) {
    const key = "move:" + mp.id;
    cards.push({ kind: "move", key, id: String(mp.id), from: str(mp.from), to: str(mp.to), busy: !!pending[key] });
  }
  if (ch && chan === "session") {
    const p = obj(ch.permission);
    const drafts = p && input.drafts instanceof Map ? input.drafts.get(p.id) : undefined;
    const card = askCard(p, drafts, pending, input.now);
    if (card) cards.push(card);
  }
  const rows = Array.isArray(t.turns) ? t.turns : [];
  const last = rows.length > 0 ? obj(rows[rows.length - 1]) : null;
  if (last && last.kind === "agent" && typeof last.outcome === "string" && Object.hasOwn(STOPPED, last.outcome) && chan !== "cc" && !input.run) {
    cards.push({ kind: "stop", key: "stop:" + last.id, ...STOPPED[last.outcome] });
  }
  const shown = cards.filter((c) => !answered.has(c.key));
  const first = shown.findIndex((c) => c.kind !== "stop");
  return shown.map((c, i) => (i === first ? { ...c, strong: true } : c));
}

/** 今のサーバーの読みに在るカードの key（受け付けたカードの印を、消えた物から外すのに使う。answered を見ずに作る） */
export function cardKeys(o) {
  return new Set(cardsView({ ...(obj(o) || {}), answered: null, pending: null }).map((c) => c.key));
}

/** 落ちた約束の値（{ status, code, data }）の字。401 はつなぎ直しの面が出るので null */
function noteOf(err, other, by) {
  const e = obj(err) || {};
  if (e.status === 401) return null;
  const hit = by(e);
  if (hit) return hit;
  if (e.status === 0 || e.status === undefined) return other + "サーバーにつながりません";
  return other + "もう一度試してください";
}

/** 許可・断るが通らなかった時の字（views.js の answerCcPermission と同じ） */
export const permitNote = (err) =>
  noteOf(err, "答えを送れませんでした。", (e) => (e.status === 409 ? "この操作は古くなっています（もう答えられたか、時間切れです）" : e.status === 404 ? "この要求はもうありません" : null));
/** 質問の答え・やめるが通らなかった時の字（views.js の postCcQuestion と同じ） */
export const answerNote = (err) =>
  noteOf(err, "答えを送れませんでした。", (e) =>
    e.status === 409 ? "この操作は古くなっています（もう答えられたか、時間切れです）" : e.status === 400 ? "答えの形が合いません" : e.status === 404 ? "この質問はもうありません" : null,
  );
/** 付け替えの提案が通らなかった時の字（chat.js の answerMove と同じ: stale は決まった字、サーバーの文が在ればそれ） */
export const moveNote = (err) =>
  noteOf(err, "場所を替えられませんでした。", (e) =>
    e.status === 409 && e.code === "stale" ? "この確認はもう使えません" : obj(e.data) && typeof e.data.message === "string" && e.data.message !== "" ? e.data.message : null,
  );
/** 締めの確認が通らなかった時の字 */
export const closeNote = (err) => noteOf(err, "締められませんでした。", (e) => (e.status === 409 ? "この操作は古くなっています" : null));
