// 話題の一覧（docs/plan/web-ui-v3.md §3〜§5・§11 の M1）。セッション・プロジェクトのセッション・Claude Code のセッションを 1 つの形（Topic）にし、
// 群（プロジェクト・General・ほかの場所）と「あなたの番」を数える純関数（DB・時計・fs を触らない）。集めるのは web/routes/topics.ts
import type { TopicListRow } from "../agent/tools.ts";
import type { CcQuestion } from "../cc/questions.ts";
import type { CcPermissionRow } from "../store/cc-permissions.ts";
import type { HistoryKind, HistoryOutcome } from "../store/history.ts";
import type { CloseDraft } from "../store/topic-sessions.ts";
import { formatWallClock } from "./recurrence.ts";

/**
 * 許可の要求の 1 件（web/routes/cc.ts の permissionJson が返す形。会話のカード・/api/cc/permissions・turn.permission で同じ）。
 * alwaysRule は常に許可のルールを「、」でつないだ物、question は質問（AskUserQuestion）なら問と選択肢と答え、それ以外は null
 */
export type PermissionJson = Pick<
  CcPermissionRow,
  "id" | "sessionId" | "state" | "via" | "toolName" | "summary" | "requestHash" | "permissionMode" | "createdAt" | "resolvedAt"
> & {
  alwaysRule: string | null;
  alwaysNote: string | null;
  expiresAt: string | null;
  question: { questions: CcQuestion[]; answers: CcPermissionRow["answers"] } | null;
};

/** max_turns・failed は上限・失敗で止まった話題（state が active のときだけ。topicOf が作る） */
export type TopicTurnKind = "permission" | "question" | "waiting" | "confirm" | "max_turns" | "failed";
export type TopicTurn = {
  kind: TopicTurnKind;
  /** 1 行・80 字まで */
  summary: string;
  /** 待ち始めた時刻（ISO） */
  since: string;
  /** 時間切れの時刻（ISO）。無ければ null */
  expiresAt: string | null;
  /**
   * その場で答えるのに要る物（#416 の V1。足すだけで、上の 4 つは変えない）。どれも会話の中のカードの口と同じ形・同じ範囲。
   * permission: 許可の要求・質問（kind permission・question。web/routes/cc.ts の permissionJson。質問なら question に問と選択肢）
   * closeDraft: /close の確認の要約と候補（kind confirm。/turns の channel.closeDraft と同じ）
   * moveProposal: 右腕の場所を変える確認（kind confirm。/turns の channel.moveProposal と同じ）
   * Claude Code の起動・送る確認と、waiting・max_turns・failed には付けない
   */
  permission?: PermissionJson;
  closeDraft?: CloseDraft;
  moveProposal?: { id: number; from: string; to: string; expiresAt: string };
};
/** "unread" は出さない（型にだけ置く）。未読は画面が reads と last から決める（M7） */
export type TopicMark = "turn" | "running" | "unread" | null;
/** lead: 右腕の最後の行が統括のまとめの notice（Web の未読に数える。右腕の last にだけ、真のときだけ付ける。#457 の L2） */
export type TopicLast = { id: number; at: string; kind: HistoryKind; lead?: true } | null;
/** 最後の agent の行（時刻・終わり方・かかった時間）。無ければ null */
export type TopicLastAgent = { id: number; at: string; outcome: HistoryOutcome | null; durationMs: number | null } | null;

export type Topic = {
  /** Discord のチャンネルがあれば "ch:<channelId>"、無い Claude Code のセッションは "cc:<sessionId>" */
  id: string;
  title: string;
  /** 群の key（"p:<名前>"・"general"・"other"） */
  group: string;
  place: { dir: string | null };
  origin: "session" | "project" | "cc";
  /** 入口（#tasks・足した人格の入口）。完了にならず、群の末尾に固定 */
  pinned: boolean;
  /** 既定でない人格の名前。既定なら null */
  persona: string | null;
  /** Claude Code のセッションの ID（origin cc で、一覧に居るときだけ。ほかは null） */
  sessionId: string | null;
  /** origin cc の cwd の表示（cc/labels.ts の cwdLabel）。ほかは null */
  cwdLabel: string | null;
  mark: TopicMark;
  turn: TopicTurn | null;
  state: "active" | "waiting" | "done";
  /** 並びに使う時刻（ISO）。履歴の無い入口は null（並びでは一番古い） */
  activityAt: string | null;
  last: TopicLast;
  movable: true | { reason: string };
  /** Discord のチャンネルの URL。無ければ null */
  link: string | null;
  /** 順番待ち（発言を積んだが、まだ始まっていない（枠か、同じ話題の前のジョブを待っている））。実行中・完了なら false */
  queued: boolean;
  /** 止まった（stoppedOf が真（後に区切り（divider）の行が無い）で、running・queued・done でない） */
  stopped: boolean;
  /** 最後の agent の行の終わり方。無ければ null */
  ended: HistoryOutcome | null;
  /** 最後の agent の行のかかった時間（ms）。無ければ null */
  tookMs: number | null;
  /** エージェントが session_open で始めた話題（#inbox の右腕。足した人格の入口 #<NAME> からも同じ。sessions.origin が inbox） */
  byRightHand: boolean;
  /**
   * 利用枠待ち（limit_retries の行が在る。#483 の PR-3a）。until はやり直す予定の時刻（due_at の ISO）。
   * 在る間は止まったにも失敗の番にもしない（許可などほかの番は今までどおり）。完了・行が無ければ null
   */
  limited: TopicLimited | null;
  /**
   * 場所の担当の表示名（place_settings.label。#451 の PR-4）。群の key の行に表示名が在る、既定の人格の話題だけ
   * （人格・入口・端末のセッション・ほかの場所は null）
   */
  assignee: string | null;
};

/** 利用枠待ちの予約（until はやり直す予定の時刻 due_at の ISO） */
export type TopicLimited = { until: string };

export type TopicGroup = {
  key: string;
  kind: "project" | "general" | "other";
  name: string;
  /** mark が "turn" の話題の数 */
  turns: number;
  /** mark が "running" の話題の数 */
  running: number;
  /** done でない話題の数（pinned を含む） */
  open: number;
  done: number;
  hasTopics: boolean;
};

/** limited は #inbox の利用枠待ち（Topic の limited と同じ形。無ければ null） */
export type RightHand = {
  id: string;
  guildId: string;
  title: "右腕";
  turn: TopicTurn | null;
  last: TopicLast;
  link: string;
  limited: TopicLimited | null;
};

export type TopicsResult = {
  turns: number;
  turnIds: string[];
  groups: TopicGroup[];
  topics: Topic[];
  rightHands: RightHand[];
  cc: { enabled: boolean; stale: boolean; unreadable: boolean };
};

/** ルートが集めて渡す 1 行 */
export type TopicSeed = {
  id: string;
  title: string;
  origin: Topic["origin"];
  /** ワークスペースの直下のプロジェクトの名前。無ければ null */
  dir: string | null;
  /** cwd がワークスペースの外（origin cc だけ true になりうる） */
  outside: boolean;
  pinned: boolean;
  persona: string | null;
  sessionId: string | null;
  cwdLabel: string | null;
  state: Topic["state"];
  activityAt: string | null;
  last: TopicLast;
  link: string | null;
  running: boolean;
  /** この話題で待っているもの全部（0 個以上。pickTurn が 1 つ選ぶ） */
  turns: TopicTurn[];
  movable: Topic["movable"];
  /** 順番待ち（発言を積んだが、まだ始まっていない（枠か、同じ話題の前のジョブを待っている））。実行中・完了なら false */
  queued: boolean;
  lastAgent: TopicLastAgent;
  /** 最後の owner の行の id。無ければ null */
  lastOwnerId: number | null;
  /** 最後の divider の行の id。無ければ null */
  lastDividerId: number | null;
  byRightHand: boolean;
  /** 利用枠待ちのやり直す予定の時刻（due_at の ISO）。行が無ければ null（省略も null） */
  limitedUntil?: string | null;
};

export type TopicsInput = {
  seeds: TopicSeed[];
  /** ワークスペースの直下のプロジェクトの名前（話題が無くても群にする） */
  projects: string[];
  /** limitedUntil は TopicSeed と同じ */
  rightHands: (Omit<RightHand, "turn" | "limited"> & { turns: TopicTurn[]; limitedUntil?: string | null })[];
  /** ?done= の群の key。無ければ null */
  done: string | null;
  cc: TopicsResult["cc"];
  /** General のディレクトリの名前（その dir の話題は群 general。projects にあっても群にしない）。省略は null */
  generalDir?: string | null;
  /** 場所（群の key と同じ形）→ 担当の表示名（place_settings で表示名の在る行だけ）。省略は無し */
  assignees?: Readonly<Record<string, string>>;
};

/** 待っているものの要約の長さ */
export const TOPIC_SUMMARY_MAX = 80;
/** 完了のセッションを読む数（?done= の元） */
export const TOPICS_DONE_SCAN = 200;
/** ?done= で足す完了の数 */
export const TOPICS_DONE_MAX = 50;
export const GENERAL_GROUP = "general";
export const OTHER_GROUP = "other";
export const GENERAL_NAME = "General";
export const OTHER_NAME = "ほかの場所";
/** 群の key の形（?done= の検証） */
export const TOPIC_GROUP_PATTERN = /^(general|other|p:[A-Za-z0-9_-]{1,64})$/;

const PROJECT_PREFIX = "p:";

/** 空白の並び（改行を含む）を 1 つにし、前後を削り、TOPIC_SUMMARY_MAX 字を超えたら切って … を付ける */
export function summarize(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > TOPIC_SUMMARY_MAX ? `${flat.slice(0, TOPIC_SUMMARY_MAX - 1)}…` : flat;
}

/** 群の key（外は other、プロジェクトは p:<名前>、ほかと General のディレクトリは general） */
export function groupKeyOf(seed: Pick<TopicSeed, "dir" | "outside">, generalDir: string | null = null): string {
  if (seed.outside) return OTHER_GROUP;
  return seed.dir !== null && seed.dir !== generalDir ? `${PROJECT_PREFIX}${seed.dir}` : GENERAL_GROUP;
}

/** ISO の時刻 → ms（null・読めなければ 0） */
function time(iso: string | null): number {
  if (iso === null) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 新しい順 */
function newerFirst(a: { activityAt: string | null }, b: { activityAt: string | null }): number {
  return time(b.activityAt) - time(a.activityAt);
}

/** 時間切れの近い順（null は後ろ）→ 待ち始めの古い順 */
export function compareTurns(a: TopicTurn, b: TopicTurn): number {
  if (a.expiresAt !== b.expiresAt) {
    if (a.expiresAt === null) return 1;
    if (b.expiresAt === null) return -1;
    const diff = time(a.expiresAt) - time(b.expiresAt);
    if (diff !== 0) return diff;
  }
  return time(a.since) - time(b.since);
}

const TURN_PRIORITY: Readonly<Record<TopicTurnKind, number>> = { permission: 0, question: 0, waiting: 1, confirm: 2, max_turns: 3, failed: 3 };

/** 待っているものから 1 つ（許可・質問 > 判断待ち > 確認 > 上限・失敗で止まった。同じなら古い方）。空なら null */
export function pickTurn(turns: TopicTurn[]): TopicTurn | null {
  let best: TopicTurn | null = null;
  for (const turn of turns) {
    if (best === null) {
      best = turn;
      continue;
    }
    const diff = TURN_PRIORITY[turn.kind] - TURN_PRIORITY[best.kind];
    if (diff < 0 || (diff === 0 && time(turn.since) < time(best.since))) best = turn;
  }
  return best;
}

/** 印（あなたの番 → 作業中。"unread" は出さない。未読は画面が reads と last から決める（M7）） */
export function markOf(turn: TopicTurn | null, running: boolean): TopicMark {
  if (turn !== null) return "turn";
  return running ? "running" : null;
}

/** 止まったと見る終わり方（上限で止まった・失敗・中断） */
const STOPPED_OUTCOMES: ReadonlySet<HistoryOutcome> = new Set(["max_turns", "failed", "aborted"]);

/**
 * 止まった（最後の agent の行が上限・失敗・中断で終わり、その後に owner の行も区切り（divider）の行も無い）。
 * running・queued・done は見ない
 */
export function stoppedOf(lastAgent: TopicLastAgent, lastOwnerId: number | null, lastDividerId: number | null): boolean {
  if (lastAgent === null || lastAgent.outcome === null || !STOPPED_OUTCOMES.has(lastAgent.outcome)) return false;
  if (lastDividerId !== null && lastDividerId > lastAgent.id) return false;
  return lastOwnerId === null || lastOwnerId < lastAgent.id;
}

/** 上限・失敗で止まった話題の番（stopped が真で state が active のときだけ。中断は数えない。since は最後の agent の行の時刻）。ほかは null */
function stoppedTurnOf(stopped: boolean, state: Topic["state"], lastAgent: TopicLastAgent): TopicTurn | null {
  if (!stopped || state !== "active" || lastAgent === null) return null;
  if (lastAgent.outcome !== "max_turns" && lastAgent.outcome !== "failed") return null;
  return { kind: lastAgent.outcome, summary: "", since: lastAgent.at, expiresAt: null };
}

/** 番の種類が上限・失敗で止まった物か（topic_list では your_turn にしない） */
function isStoppedTurn(turn: TopicTurn | null): boolean {
  return turn !== null && (turn.kind === "max_turns" || turn.kind === "failed");
}

function markRank(mark: TopicMark): number {
  return mark === "turn" ? 0 : mark === "running" ? 1 : 2;
}

/** 群の中の並び（固定は末尾 → 印 → あなたの番は時間切れの近い順 → 新しい順 → id） */
export function compareTopics(a: Topic, b: Topic): number {
  if (a.pinned !== b.pinned) return a.pinned ? 1 : -1;
  const rank = markRank(a.mark) - markRank(b.mark);
  if (rank !== 0) return rank;
  if (a.mark === "turn" && b.mark === "turn" && a.turn !== null && b.turn !== null) {
    const turn = compareTurns(a.turn, b.turn);
    if (turn !== 0) return turn;
  }
  const newer = newerFirst(a, b);
  if (newer !== 0) return newer;
  return compareIds(a.id, b.id);
}

/** 種の limitedUntil → limited（完了・無ければ null） */
function limitedOf(until: string | null | undefined, done: boolean): TopicLimited | null {
  return done || until === null || until === undefined ? null : { until };
}

function topicOf(seed: TopicSeed, generalDir: string | null, assignees: Readonly<Record<string, string>>): Topic {
  const done = seed.state === "done";
  const queued = seed.queued && !seed.running && !done;
  const limited = limitedOf(seed.limitedUntil, done);
  // 利用枠待ちの間は止まったにしない（失敗の番を作らない。決定 7）
  const stopped =
    limited === null && !seed.running && !queued && !done && stoppedOf(seed.lastAgent, seed.lastOwnerId, seed.lastDividerId);
  // 上限・失敗で止まった話題も番にする（ほかの番と重なれば、ほかの番が勝つ）
  const stoppedTurn = stoppedTurnOf(stopped, seed.state, seed.lastAgent);
  const turn = done ? null : pickTurn(stoppedTurn === null ? seed.turns : [...seed.turns, stoppedTurn]);
  const group = groupKeyOf(seed, generalDir);
  const own = seed.origin !== "cc" && seed.persona === null && !seed.pinned && group !== OTHER_GROUP;
  return {
    id: seed.id,
    title: seed.title,
    group,
    place: { dir: seed.outside ? null : seed.dir },
    origin: seed.origin,
    pinned: seed.pinned,
    persona: seed.persona,
    sessionId: seed.sessionId,
    cwdLabel: seed.cwdLabel,
    mark: done ? null : markOf(turn, seed.running),
    turn,
    state: seed.state,
    activityAt: seed.activityAt,
    last: seed.last,
    movable: seed.movable,
    link: seed.link,
    queued,
    stopped,
    ended: seed.lastAgent?.outcome ?? null,
    tookMs: seed.lastAgent?.durationMs ?? null,
    byRightHand: seed.byRightHand,
    limited,
    assignee: own && Object.hasOwn(assignees, group) ? (assignees[group] ?? null) : null,
  };
}

function emptyGroup(key: string, kind: TopicGroup["kind"], name: string): TopicGroup {
  return { key, kind, name, turns: 0, running: 0, open: 0, done: 0, hasTopics: false };
}

/** 話題の一覧・群・あなたの番（入力は書き換えない） */
export function buildTopics(input: TopicsInput): TopicsResult {
  const generalDir = input.generalDir ?? null;
  const all = input.seeds.map((seed) => topicOf(seed, generalDir, input.assignees ?? {}));

  // 群（プロジェクトは input.projects と話題の p: の名前の和。General のディレクトリは群にしない）
  const groups = new Map<string, TopicGroup>();
  for (const name of input.projects) {
    if (name === generalDir) continue;
    groups.set(`${PROJECT_PREFIX}${name}`, emptyGroup(`${PROJECT_PREFIX}${name}`, "project", name));
  }
  groups.set(GENERAL_GROUP, emptyGroup(GENERAL_GROUP, "general", GENERAL_NAME));
  for (const topic of all) {
    if (!groups.has(topic.group)) {
      groups.set(
        topic.group,
        topic.group === OTHER_GROUP
          ? emptyGroup(OTHER_GROUP, "other", OTHER_NAME)
          : emptyGroup(topic.group, "project", topic.group.slice(PROJECT_PREFIX.length)),
      );
    }
    const group = groups.get(topic.group)!;
    if (topic.mark === "turn") group.turns++;
    if (topic.mark === "running") group.running++;
    if (topic.state === "done") group.done++;
    else group.open++;
  }
  for (const group of groups.values()) group.hasTopics = group.open > 0;

  const projects = [...groups.values()].filter((group) => group.kind === "project").sort((a, b) => compareIds(a.name, b.name));
  const ordered = [
    ...projects.filter((group) => group.open > 0),
    ...projects.filter((group) => group.open === 0),
    groups.get(GENERAL_GROUP)!,
    ...(groups.has(OTHER_GROUP) ? [groups.get(OTHER_GROUP)!] : []),
  ];

  // 話題（群の順 → done でないもの → ?done= の群の完了を新しい順に TOPICS_DONE_MAX 件まで）
  const topics: Topic[] = [];
  for (const group of ordered) {
    const members = all.filter((topic) => topic.group === group.key);
    topics.push(...members.filter((topic) => topic.state !== "done").sort(compareTopics));
    if (input.done === group.key) {
      topics.push(
        ...members
          .filter((topic) => topic.state === "done")
          .sort((a, b) => newerFirst(a, b) || compareIds(a.id, b.id))
          .slice(0, TOPICS_DONE_MAX),
      );
    }
  }

  const rightHands: RightHand[] = input.rightHands.map((hand) => ({
    id: hand.id,
    guildId: hand.guildId,
    title: hand.title,
    turn: pickTurn(hand.turns),
    last: hand.last,
    link: hand.link,
    limited: limitedOf(hand.limitedUntil, false),
  }));

  // あなたの番（話題と右腕）
  const waiting: Array<{ id: string; turn: TopicTurn }> = [];
  for (const topic of all) if (topic.mark === "turn" && topic.turn !== null) waiting.push({ id: topic.id, turn: topic.turn });
  for (const hand of rightHands) if (hand.turn !== null) waiting.push({ id: hand.id, turn: hand.turn });
  waiting.sort((a, b) => compareTurns(a.turn, b.turn) || compareIds(a.id, b.id));

  return {
    turns: waiting.length,
    turnIds: waiting.map((item) => item.id),
    groups: ordered,
    topics,
    rightHands,
    cc: input.cc,
  };
}

// ---- 右腕の topic_list の行（docs/plan/web-ui-v3.md §4 の M6） ----

/** topic_list に出す話題の数 */
export const TOPIC_LIST_MAX = 30;

const LIST_STATE_RANK: Readonly<Record<TopicListRow["state"], number>> = {
  your_turn: 0,
  stopped: 1,
  limit_wait: 2,
  running: 3,
  queued: 4,
  waiting: 5,
  idle: 5,
};

/** 話題の場所の表示（topic-move.ts の placeLabel と同じ決まり。topic-move.ts がこのファイルを import するのでここにも置く） */
function listPlaceOf(dir: string | null, generalDir: string | undefined): string {
  if (dir === null) return "なし";
  return dir === generalDir ? GENERAL_NAME : dir;
}

/**
 * buildTopics の結果 → topic_list の短い行（純関数）。対象は入口（pinned）でなく完了でない話題と、入口のうち あなたの番・作業中 の物と、
 * あなたの番のある右腕（#inbox）。上限・失敗で止まった番の話題は stopped の行に、利用枠待ちの話題は limit_wait の行にする（#483）。だから counts.your_turn は result.turns から
 * その話題の数を引いた数と、counts.running は群の running の和と同じになる。
 * あなたの番 → 止まった → 利用枠待ち → 作業中 → 順番待ち → 残りの順、同じ中では新しい順に先頭 TOPIC_LIST_MAX 件。counts は切る前の数、more は切った残りの数。
 * ended・took_min・by_right_hand は値が在るときだけ付ける。ended・took_min は作業中・順番待ちの行には付けない（前のターンの値なので）。
 * 最後の発言の本文・sessionId・cwd・link は出さない
 */
export function topicListRows(
  result: TopicsResult,
  options: { timeZone: string; generalDir: string | undefined },
): {
  counts: { your_turn: number; running: number; queued: number; stopped: number; total: number };
  topics: TopicListRow[];
  more: number;
} {
  const wallClock = (iso: string | null): string => (iso === null ? "" : formatWallClock(new Date(time(iso)), options.timeZone));
  // 並べるための共通の形（id・activityAt は並びにだけ使う）
  const items: Array<{ id: string; activityAt: string | null; row: TopicListRow }> = [];
  for (const topic of result.topics) {
    if (topic.state === "done") continue;
    // 上限・失敗で止まった番は your_turn にせず stopped のまま（topic_list の出力は変えない）
    const yourTurn = topic.mark === "turn" && !isStoppedTurn(topic.turn);
    if (topic.pinned && !yourTurn && topic.mark !== "running") continue;
    const state: TopicListRow["state"] =
      yourTurn
        ? "your_turn"
        : topic.mark === "running"
          ? "running"
          : topic.queued
            ? "queued"
            : topic.stopped
              ? "stopped"
              : topic.limited !== null
                ? "limit_wait"
                : topic.state === "waiting"
                ? "waiting"
                : "idle";
    // 作業中・順番待ちの行の ended・took_min は前のターンの値なので付けない
    const inTurn = state === "running" || state === "queued";
    const channel = /^ch:(\d+)$/.exec(topic.id)?.[1];
    items.push({
      id: topic.id,
      activityAt: topic.activityAt,
      row: {
        ...(channel === undefined ? {} : { channel_id: channel }),
        kind: topic.id.startsWith("cc:") ? "claude_code" : "session",
        title: topic.title,
        place: listPlaceOf(topic.place.dir, options.generalDir),
        state,
        ...(state === "your_turn" && topic.turn !== null ? { turn: topic.turn.summary } : {}),
        at: wallClock(topic.activityAt),
        ...(topic.ended === null || inTurn ? {} : { ended: topic.ended }),
        ...(topic.tookMs === null || inTurn ? {} : { took_min: Math.max(1, Math.round(topic.tookMs / 60000)) }),
        ...(topic.byRightHand ? { by_right_hand: true as const } : {}),
      },
    });
  }
  // 右腕（#inbox）は あなたの番 があるときだけ（buildTopics の「あなたの番」と同じ条件）
  for (const hand of result.rightHands) {
    if (hand.turn === null) continue;
    const activityAt = hand.last?.at ?? null;
    items.push({
      id: hand.id,
      activityAt,
      row: {
        channel_id: hand.id.replace(/^ch:/, ""),
        kind: "session",
        title: "#inbox",
        place: "なし",
        state: "your_turn",
        turn: hand.turn.summary,
        at: wallClock(activityAt),
      },
    });
  }
  items.sort((a, b) => LIST_STATE_RANK[a.row.state] - LIST_STATE_RANK[b.row.state] || newerFirst(a, b) || compareIds(a.id, b.id));
  const rows = items.slice(0, TOPIC_LIST_MAX).map((item) => item.row);
  return {
    counts: {
      your_turn: items.filter((item) => item.row.state === "your_turn").length,
      running: items.filter((item) => item.row.state === "running").length,
      queued: items.filter((item) => item.row.state === "queued").length,
      stopped: items.filter((item) => item.row.state === "stopped").length,
      total: items.length,
    },
    topics: rows,
    more: items.length - rows.length,
  };
}
