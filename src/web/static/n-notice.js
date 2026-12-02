// 新しい入口の通知の面の形（docs/plan/web-ui-home.md §4.6 の N4b・§3.3）: 通知の行の「描く物の表」を作る純粋な関数だけ。画面の物・時計に触らない（今は呼ぶ側が now で渡す）。
// 分け方は n-calc.js の noticesTab（GitHub・知らせ・右腕のまとめ・鳴ったリマインドを時刻の新しい順に。番ではないが返事が来ている話題は入れない = §6.1 の問い 5 の a）。
// 鳴ったリマインドの字はタスクのタブのリマインドの行（n-task.js の reminderRow: 本文は 1 行・繰り返しは ruleText か「1 回だけ」・頼んだ場所は channelName）と同じ。
// 字の決まりは今の画面と同じ: GitHub の題は views.js の githubItem（label: 題 #番号）、リポジトリは githubParts、［対応］を押せない理由は c-deck.js の ACT_REASON、
// ［対応］の結果はサーバーの文（views.js の githubHandoffDone。話題が出来た・もう在る時は［開く］）、失敗は n-task.js の taskNote。結果と失敗は押した行の下に 1 行
import { atMs, noticesTab } from "./n-calc.js";
import { taskNote } from "./n-task.js";
import { stamp } from "./n-time.js";

/** 見た通知の時刻を覚える鍵（端末ごと。§6.2 の 7） */
export const NOTICES_SEEN_KEY = "self-agent-web:notices-seen";

/** 押せない［対応］の理由（c-deck.js の ACT_REASON と同じ文） */
export const ACT_REASON = Object.freeze({
  item: "この通知は対応できません。この機械に無いリポジトリか、[対応] を足す前の通知です",
  off: "Claude Code の連携が無効です（設定で有効にできます）",
});

/** 検証した部品から組み立てた Issue・PR の URL（views.js の GITHUB_URL と同じ形）。合わなければリンクにしない */
const GITHUB_URL = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/([A-Za-z0-9._-]{1,100})\/(pull|issues)\/([1-9][0-9]{0,9})$/;
const DISCORD_LINK = "https://discord.com/channels/";
const LEVELS = ["info", "success", "warning", "danger"];
const SEP = " · ";

const str = (value) => (typeof value === "string" ? value : "");
const filled = (value) => typeof value === "string" && value !== "";

/** GitHub の URL の部品（{ repo, number }。合わなければ null） */
export function githubParts(url) {
  const m = typeof url === "string" ? GITHUB_URL.exec(url) : null;
  return m ? { repo: m[1] + "/" + m[2], number: m[4] } : null;
}

/** 種類の語（c-deck.js の itemWord と同じ。まとめは右腕の名前） */
const WORD = Object.freeze({ pr: "PR", issue: "Issue", github: "GitHub", notice: "知らせ", fired: "リマインド" });

/** 改行を空白に（views.js の oneLine と同じ） */
const oneLine = (text) => String(text).replace(/\s*[\r\n]+\s*/g, " ");

/** ［対応］の結果の 1 行の形（サーバーの文。話題が出来た・もう在る時は開く先の channelId） */
export function actResult(data) {
  const text = data && filled(data.text) ? data.text : "この通知の話題を作りました";
  const open = data && filled(data.channelId) ? data.channelId : null;
  return { text, open };
}

/** ［対応］が通らなかった時の 1 行（401 はつなぎ直しの面が出るので null。404・409 は古くなっている） */
export const actNote = taskNote;

/** GitHub の通知の行 */
function githubRow(e, pending, handoff, zone, now) {
  const n = e.src && typeof e.src === "object" ? e.src : {};
  const parts = githubParts(n.url);
  const title = (filled(n.label) ? n.label + ": " : "") + (filled(n.title) ? n.title : "（題名なし）") + (parts ? " #" + parts.number : "");
  const can = n.handoff === true;
  return {
    key: e.key,
    kind: "github",
    word: WORD[e.kind] || WORD.github,
    level: n.level === "red" ? "red" : "yellow",
    head: [parts ? parts.repo : "", filled(n.updatedAt) ? stamp(n.updatedAt, now, zone) : ""].filter((s) => s !== "").join(SEP),
    title,
    href: parts ? n.url : null,
    note: [filled(n.actorLogin) ? n.actorLogin : "", n.actorKnown === false ? "誰の操作か確かめられませんでした" : ""].filter((s) => s !== "").join(SEP),
    act: { can, busy: pending[e.key] === true, reason: can ? null : handoff ? ACT_REASON.item : ACT_REASON.off, name: "「" + title + "」に対応する" },
    msg: null,
  };
}

/** 知らせの行（#system に出した物。Discord のリンクは在る時だけ） */
function noticeRow(e, zone, now) {
  const n = e.src && typeof e.src === "object" ? e.src : {};
  return {
    key: e.key,
    kind: "notice",
    word: WORD.notice,
    level: LEVELS.includes(n.level) ? n.level : "info",
    head: filled(n.at) ? stamp(n.at, now, zone) : "",
    title: str(n.text),
    href: typeof n.link === "string" && n.link.startsWith(DISCORD_LINK) ? n.link : null,
    note: "",
    act: null,
    msg: null,
  };
}

/** 右腕のまとめの行（中身は右腕の会話に在る。［読む］で右腕の会話へ） */
function leadRow(e, zone, now) {
  const h = e.src && typeof e.src === "object" ? e.src : {};
  const name = filled(h.title) ? h.title : "右腕";
  return {
    key: e.key,
    kind: "lead",
    word: name,
    level: "info",
    head: filled(e.at) ? stamp(e.at, now, zone) : "",
    title: name + "のまとめが届いています",
    href: null,
    note: "",
    act: null,
    readName: name + "のまとめを読む",
    msg: null,
  };
}

/** 鳴ったリマインドの行（/api/reminders/fired。頼んだ会話を Web で開ける時だけ［開く］で open = その channelId） */
function firedRow(e, zone, now) {
  const r = e.src && typeof e.src === "object" ? e.src : {};
  const title = oneLine(str(r.text));
  return {
    key: e.key,
    kind: "fired",
    word: WORD.fired,
    level: "info",
    head: [str(r.channelName), filled(e.at) ? stamp(e.at, now, zone) : ""].filter((s) => s !== "").join(SEP),
    title,
    href: null,
    note: filled(r.rule) ? (filled(r.ruleText) ? r.ruleText : r.rule) : "1 回だけ",
    act: null,
    open: e.id !== null ? e.id.slice(3) : null,
    openName: "「" + title + "」を頼んだ会話を開く",
    msg: null,
  };
}

/**
 * 通知のタブの描く物の表。notices・github・fired・topics・seen はデータ層の同じ名前の物（null はまだ読めていない。github はデータ層の { notifications, handoff } か null）、
 * githubOn は GitHub の通知が有効か（true・false。未定は null。true でなければ github を見ない）、seenAt は見た通知の時刻（ISO か null）、zone は表示のタイムゾーン、now は今の時刻、
 * pending はデータ層の押している間の印（"gh:<id>"）、msg は押した行の 1 行（{ key, kind: "ok"・"err", text, open: 開く先の channelId か null } か null）。
 * 行の msg は { kind, text, open } か null（押した行が一覧に無ければ出さない）。count は見ていない数（下のタブの数）、newest は並んだ物の一番新しい時刻（ISO か null。見た印に使う）。
 * 同じ入力には同じ出力で、入力を書き換えない
 */
export function noticesView({ notices, github, githubOn, fired, topics, seen, seenAt, zone, now, pending, msg }) {
  const gh = githubOn === true && github && typeof github === "object" ? github : null;
  const tab = noticesTab({ notices, github: gh ? gh.notifications : null, fired, topics, seen, noticesSeenAt: seenAt });
  const p = pending && typeof pending === "object" ? pending : {};
  const handoff = !!(gh && gh.handoff);
  const m = msg && typeof msg === "object" && filled(msg.key) && filled(msg.text) ? msg : null;
  const rows = tab.items
    .map((e) =>
      e.kind === "lead"
        ? leadRow(e, zone, now)
        : e.kind === "notice"
          ? noticeRow(e, zone, now)
          : e.kind === "fired"
            ? firedRow(e, zone, now)
            : githubRow(e, p, handoff, zone, now),
    )
    .map((r) => (m !== null && m.key === r.key ? { ...r, msg: { kind: m.kind === "err" ? "err" : "ok", text: m.text, open: m.kind === "err" ? null : filled(m.open) ? m.open : null } } : r));
  let newest = null;
  for (const e of tab.items) {
    const ms = atMs(e.at);
    if (ms !== null && (newest === null || ms > atMs(newest))) newest = e.at;
  }
  return {
    state: tab.ready ? "ready" : "wait",
    count: tab.unseen,
    // GitHub が無効と分かっているか、有効で読めた時だけ見た印を決める（未定・まだ読めていない間に決めると、後から来た古い通知を数える）
    settled: tab.ready && (githubOn === false || (githubOn === true && gh !== null)),
    newest,
    rows,
  };
}

/**
 * 見た印の次の値（替えない時は null）。view は noticesView の結果、seenAt は今の印、now は今の時刻（ms）、open は通知のタブが表に出ているか。
 * 読めていない間（settled でない）は替えない。印が無い・読めない時は、並んだ物の一番新しい時刻（無ければ now）にする（初めての端末で全部を数えない）。
 * タブが表に出ていて見ていない物が在れば、一番新しい時刻まで進める（§4.6 の N4b。タブを開くと数が消える）
 */
export function nextSeen(view, seenAt, now, open) {
  if (!view || view.settled !== true) return null;
  const mark = view.newest !== null ? view.newest : new Date(now).toISOString();
  if (atMs(seenAt) === null) return mark;
  return open === true && view.count > 0 ? mark : null;
}
