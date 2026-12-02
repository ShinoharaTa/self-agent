import type { AgentRunner, PermissionWaiting, RunResult } from "../agent/runner.ts";
import { type Config, DEFAULT_PERSONA_ID } from "../config.ts";
import type { IncomingImage, IncomingMessage, OutgoingMessage } from "../discord/gateway.ts";
import type { ChannelSeedStore } from "../store/channel-seeds.ts";
import { type HistoryStore, recordHistory } from "../store/history.ts";
import type { InboxSummaryStore } from "../store/inbox-summaries.ts";
import type { LimitRetry, LimitRetryStore } from "../store/limit-retries.ts";
import type { MemoryStore } from "../store/memories.ts";
import type { SdkSessionStore } from "../store/sdk-sessions.ts";
import type { TopicSession, TopicSessionStore } from "../store/topic-sessions.ts";
import type { UsageStore } from "../store/usage.ts";
import type { TurnEndEvent } from "./lead.ts";
import { acceptedChannel, type ChannelKind, type ResolveChannel } from "./access.ts";
import { type AttachmentSource, attachmentNotes, attachmentReply, type PreparedImages } from "./attachments.ts";
import type { ChannelOpsQueue } from "./channel-ops.ts";
import { abortTurnButton, continueTurnButton, MAX_TURNS_REPLY, noRetryButton, resendTurnButton } from "./commands/turn-controls.ts";
import {
  clipLimitRetryRequest,
  LIMIT_RETRY_CANCELLED_LINE,
  type LimitRetryFire,
  type LimitRetryGiveUp,
  limitRetryFloor,
  limitRetryGiveUpText,
  limitRetryPrompt,
  limitRetryWaitingText,
  mergeLimitRetryRequests,
  nextLimitRetryAttempts,
  planLimitRetry,
} from "./limit-retry.ts";
import { buildTurnPrompt } from "./prompt.ts";
import {
  formatElapsed,
  PROGRESS_INTERVAL_MS,
  progressEndText,
  progressText,
  type ProgressTimers,
  startProgress,
  type TurnOutcome,
} from "./progress.ts";
import type { KeyedSerialQueue } from "./queue.ts";
import type { OwnerPosts, PersonaRouter } from "./personas.ts";
import { applySessionEvent } from "./session-state.ts";
import { ABORTED_ERROR, MAX_TURNS_ERROR_PREFIX, PROJECT_NEEDS_CC_ERROR, runChannelTurn, type TurnDeps } from "./turn.ts";
import { extractUrls } from "./urls.ts";
import { ABORTED_REPLY, EMPTY_REPLY, FAILURE_REPLY } from "./turn-replies.ts";

// 手順の上限で止まったときの返信は、その [続ける] と同じ turn-controls.ts に置く
export { MAX_TURNS_REPLY };
// 失敗・中断・空の返信は turn-replies.ts に置く（limit-retry.ts と分け合う）
export { ABORTED_REPLY, EMPTY_REPLY, FAILURE_REPLY };

/** [続ける] で入れるターンの本文（オーナーの発言として扱う） */
export const CONTINUE_PROMPT = "続けてください";
/** そのターンで compaction が起きたとき、返信の末尾に足す 1 行 */
export const COMPACTED_NOTE = "（会話が長くなったため、古い部分を要約しました）";
/** 発言で待ち・完了から進行中に戻したターンの、返信の先頭に足す 1 行（成功したときだけ） */
export const REVIVED_NOTE = "（進行中に戻しました）";

/** セッションのチャンネルのターンが、開始からこれだけ経っても終わっていなければ途中経過のメッセージを出す */
export const PROGRESS_DELAY_MS = 20_000;
/** history に残すためにターンごとに集める手順の label の数（保存するときはストアが先頭 50 件に切る） */
const HISTORY_STEPS_COLLECT_MAX = 60;
/** 実行中のターン（runningTurns）に持つ直近の手順の label の数（超えたら古いものから落とす） */
export const RUNNING_STEPS_MAX = 30;
/** Web から送った発言を Discord に投稿するときの 1 行目（2 行目からが本文） */
export const WEB_ECHO_PREFIX = "（Web から）";
/** 右腕（#inbox のエージェント）が始めた話題の最初の依頼を Discord に投稿するときの 1 行目（docs/plan/web-ui-v3.md §4） */
export const RIGHT_HAND_ECHO_PREFIX = "（右腕から）";
/** GitHub の通知の［対応］で始めた話題の最初の依頼を Discord に投稿するときの 1 行目（app/github-topics.ts） */
export const GITHUB_ECHO_PREFIX = "（GitHub の通知から）";
/** echo の後に停止を始めてターンにしなかったときの Web の会話の知らせ */
export const WEB_STOPPING_NOTICE = "停止中のためターンにしませんでした";
// 途中経過の表示は progress.ts（ジョブと共通）。これまでどおり handler からも使えるようにする
export { formatElapsed, PROGRESS_INTERVAL_MS, progressEndText, progressText, type ProgressTimers, type TurnOutcome };

/**
 * handler が見分けるターンの終わり方。rate_limited は利用枠の上限で止まった（RunResult の rateLimit。docs/plan/rate-limit-retry.md §4.1。#483）。
 * limitRetries があれば解けた後の自動のやり直しを予約する（§4.4）。history・途中経過・まとめに渡すときは storedOutcome で failed に寄せる
 */
export type HandlerTurnOutcome = TurnOutcome | "rate_limited";

/** ターンの終わり方。結果が無ければ（例外）failed */
export function turnOutcome(result: RunResult | undefined): HandlerTurnOutcome {
  if (result === undefined) return "failed";
  if (result.ok) return "done";
  if (result.errorMessage === ABORTED_ERROR) return "aborted";
  // sdk-runner は result の失敗を subtype から書き始める
  if (result.errorMessage.startsWith(MAX_TURNS_ERROR_PREFIX)) return "max_turns";
  return result.rateLimit === undefined ? "failed" : "rate_limited";
}

/** history・途中経過・まとめに渡す終わり方（rate_limited は failed と同じ） */
export function storedOutcome(outcome: HandlerTurnOutcome): TurnOutcome {
  return outcome === "rate_limited" ? "failed" : outcome;
}

export type HandlerDeps = {
  cfg: Pick<Config, "allowedGuildIds" | "ownerUserId" | "timeZone">;
  /** 受け付け対象のチャンネルか（DB の設定、無ければ env の #inbox。/new で作ったセッション） */
  resolveChannel: ResolveChannel;
  /** 返信・途中経過・入力中表示（チャンネルの持ち主の Bot で投稿する。personas.ts の ownerPosts） */
  gateway: OwnerPosts;
  /** 既定の人格の runner */
  runner: AgentRunner;
  /** プロジェクトのセッションの runner（SELF_AGENT_CC=1 のときだけ。turn.ts の TurnDeps.projectRunner） */
  projectRunner?: AgentRunner;
  /** 取り込んだ会話の最初のターンの前置きなど（SELF_AGENT_CC=1 のときだけ。turn.ts の TurnDeps.takeover） */
  takeover?: TurnDeps["takeover"];
  /**
   * チャンネルの持ち主の人格。発言は持ち主の Bot が受け取った分だけを受け付け、ターンは持ち主の人格の runner で動かす。
   * 無ければすべて既定の人格
   */
  personas?: Pick<PersonaRouter, "ownerOf" | "turnPersona">;
  sessions: SdkSessionStore;
  /** 次のターンの prompt の先頭に付ける文（resume 失敗の復旧など） */
  seeds: ChannelSeedStore;
  /**
   * セッションの題名と最終発言の時刻、resume 失敗時の要約。待ち・完了のセッションは発言で進行中に戻す。
   * projectDirOf があればプロジェクトのセッションを見分ける（turn.ts）
   */
  topicSessions: Pick<TopicSessionStore, "touch" | "get" | "setActive" | "setWaiting"> & Partial<Pick<TopicSessionStore, "projectDirOf">>;
  /** #inbox・#tasks の resume 失敗時の seed（そのチャンネルの直近の要約） */
  inboxSummaries: Pick<InboxSummaryStore, "latest">;
  /** 新しい SDK セッションの最初の prompt に付ける記憶 */
  memories: Pick<MemoryStore, "list">;
  /** 進行中に戻したセッションを進行中カテゴリへ移す */
  channelOps: Pick<ChannelOpsQueue, "enqueueMove">;
  usage: UsageStore;
  /** ターンのキュー（key は channelId）。/close のターンも同じキューに入れる。セッションのターンはセッションのジョブとして入れる */
  queue: KeyedSerialQueue;
  /** 途中経過の経過時間を測る */
  now: () => Date;
  /** 途中経過を出す・書き換えるタイマー。省略すれば実際のタイマー */
  timers?: ProgressTimers;
  /**
   * 発言の画像を取り、渡す画像と保存した原本の id を返す（attachments.ts の prepareImages）。reject しない。
   * 省略すれば画像は渡さない（本文と注記だけ）
   */
  prepareImages?: (source: AttachmentSource, images: readonly IncomingImage[]) => Promise<PreparedImages>;
  /** Web UI のためのターンの記録（Web UI が有効なときだけ渡す）。無ければ書かない。渡したときだけ、#inbox・#tasks のターンでも手順を集める */
  history?: Pick<HistoryStore, "add"> & Partial<Pick<HistoryStore, "list">>;
  /** チャンネルの持ち主の Bot が Discord に接続しているか（personas.ts の PersonaRouter.ownerConnected）。Web からの発言の前に見る。省略は接続している扱い */
  ownerConnected?: (channelId: string) => boolean;
  /** 停止を始めたか（shutdown.ts の stopping）。Web からの発言の echo の前とキューに入れる前に見る。省略は停止していない扱い */
  stopping?: () => boolean;
  /** セッションのチャンネルのターンの終わり（統括のまとめ。lead.ts）。返事を返して history を書いた後に 1 回呼ぶ。省略すれば出さない */
  onTurnEnd?: (event: TurnEndEvent) => void;
  /**
   * 利用枠の上限で止まったターンの自動のやり直しの予約（docs/plan/rate-limit-retry.md §4.4・§4.5。#483）。
   * 省略すれば予約せず、上限も今までどおりの失敗の返事にする
   */
  limitRetries?: Pick<LimitRetryStore, "get" | "put" | "take" | "remove">;
  /** 利用枠の上限で止まって予約した時（#inbox の 1 通。limit-retry.ts の LimitNotice。PR-3a）。返信の後に 1 回呼ぶ。省略すれば出さない */
  onLimitWait?: (guildId: string) => void;
  log: (message: string) => void;
};

/** 実行中のターン（Web UI の /api/running） */
export type RunningTurn = {
  guildId: string;
  channelId: string;
  turnSeq: number;
  /** ターンを始めた時刻（ISO） */
  startedAt: string;
  toolCalls: number;
  /** 直近の手順の label。まだ無ければ undefined */
  label: string | undefined;
  /** 直近の手順の label（古い順に RUNNING_STEPS_MAX 件まで） */
  steps: string[];
  source: "discord" | "web";
  /** 中断できるか（セッションのチャンネルのターンだけ） */
  abortable: boolean;
  /** 許可を待っている要求（プロジェクトのセッション。docs/plan/unify.md §5.1）。待っていなければ入らない。since は ISO */
  waitingPermission?: { toolName: string; displayName?: string; since: string };
};

/** Web からの発言の結果 */
export type SubmitTextResult =
  | { result: "accepted"; turnId: number; messageId: string }
  | { result: "not_accepted" }
  | { result: "bot_disconnected" }
  | { result: "echo_failed" }
  | { result: "stopping" };

export type Handler = {
  /** 受け付けた発言を 1 ターンとして処理する。reject しない（失敗は log に出す） */
  handleMessage(event: IncomingMessage): Promise<void>;
  /**
   * [続ける]: そのチャンネルに「続けてください」を、オーナーの発言と同じ経路で 1 ターン入れる（日時ヘッダは at、返信先は無し、URL は無し）。
   * 受け付けるセッションでなければ何もしない。返信まで待つ。reject しない
   */
  continueTurn(guildId: string, channelId: string, at: Date): Promise<void>;
  /**
   * [もう一度送る]（#622）: そのセッションのチャンネルの最後のターンが失敗（利用枠の上限を含む。上限・中断・プロジェクトのセッションを動かせない は除く）で終わっていれば、
   * そのターンの依頼（本文・画像・添付・返信先・取得できる URL）を、日時ヘッダだけ at にして同じ会話へもう一度入れる（owner の行は submit が書き直す）。
   * 実行中・積んだターンがあれば running、最後のターンが失敗でない（失敗の後に別のターンを入れた・再起動した）・受け付けるセッションでなければ not_failed。
   * accepted の done は返信まで待つ約束（reject しない）
   */
  resendTurn(guildId: string, channelId: string, at: Date): { result: "accepted"; done: Promise<void> } | { result: "running" | "not_failed" };
  /**
   * 予約係（limit-retry.ts の LimitRetryScheduler）から: 利用枠待ちの行を放つ。行を取り（ほかの行の due_at を at + 10 分より前にしない）、
   * 同じ会話の続きに §4.4 の 1 通を、owner の行を書かず返信先も無しで入れる。実行中・順番待ち・停止中なら busy（行は残す）、
   * チャンネルが引けない・話題が閉じた・行が無くなっていたら gone。accepted の done は返信まで待つ約束（reject しない）
   */
  retryLimited(row: LimitRetry, at: Date): LimitRetryFire;
  /** ［やり直さない］: そのチャンネルの利用枠待ちの行を消す。行が在って消したら true */
  dropLimitRetry(guildId: string, channelId: string): boolean;
  /**
   * そのセッションのチャンネルで実行中の（発言・[続ける] の）ターンを、番号（turnSeq）が一致するときだけ中断する。
   * 実行中のターンが無い・番号が違う（前のターンのボタン）なら false（#inbox・#tasks・/close のターンは中断できない）
   */
  abortTurn(channelId: string, turnSeq: number): boolean;
  /**
   * Web から送った発言を、オーナーの発言と同じ経路（日時ヘッダ・キュー・ターン・返信）で 1 ターン入れる。受け付けるチャンネルでなければ not_accepted、
   * 持ち主の Bot が接続していなければ bot_disconnected。キューに入れる前に持ち主の Bot で「（Web から）\n本文」を投稿し（失敗は echo_failed でターンは入れない）、
   * その ID 付きで history の owner の行を書いてから、その投稿への返信としてターンを始める（返信までは待たない）。turnId は owner の行の id（history が無い・書けなければ 0）。
   * 停止を始めていれば、echo の前なら投稿せずに、echo の後ならキューに入れずに stopping。
   * サーバーの許可と /setup 済みの判定は呼び出し側（web/routes/channels.ts の webChannelLookup）が行う。
   * via が right_hand（右腕が書いた最初の依頼）なら、投稿の 1 行目は「（右腕から）」で、本文の URL は WebFetch の許可に入れない。
   * via が github（GitHub の通知の［対応］の最初の依頼）なら、投稿の 1 行目は「（GitHub の通知から）」で、本文の URL は WebFetch の許可に入れない
   */
  submitText(input: {
    guildId: string;
    channelId: string;
    content: string;
    at: Date;
    source: "web";
    via?: "right_hand" | "github";
  }): Promise<SubmitTextResult>;
  /** 実行中のターン（発言・[続ける]。全部の種類のチャンネル） */
  runningTurns(): RunningTurn[];
  /** 発言を積んだが、まだ始まっていない（同時実行の枠か、同じチャンネルの前のジョブを待っている）ターンの在るチャンネルの ID */
  queuedChannels(): string[];
};

/** 1 ターンの依頼（オーナーの発言か [続ける]） */
type TurnRequest = {
  guildId: string;
  channelId: string;
  kind: ChannelKind;
  /** オーナーの発言の本文（[続ける] なら CONTINUE_PROMPT） */
  content: string;
  /** 日時ヘッダの時刻 */
  at: Date;
  /** 返信先の発言。無ければ返信にしない */
  replyToId?: string;
  /** 発言の添付（渡せる画像と、渡さない添付の数）。オーナーの発言だけ */
  attachments?: { messageId: string; images: readonly IncomingImage[]; skipped?: IncomingMessage["skippedAttachments"] };
  /** どこから来た依頼か（history の source） */
  source: "discord" | "web";
  /** 呼び出し側が先に書いた owner の行の id。あれば submit は owner の行を書かない */
  historyId?: number;
  /** WebFetch で取得できる URL。無ければ content に書かれた URL */
  allowedUrls?: readonly string[];
  /** 右腕・GitHub の通知から送った依頼（submitText の via）。ターンの終わりの事象にだけ使い、DB・history には書かない */
  via?: "right_hand" | "github";
  /** 利用枠待ちの自動のやり直し（retryLimited）。取った行の元の値（owner の行は書かない） */
  retry?: Pick<LimitRetry, "stoppedAt" | "attempts" | "requestText">;
};

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** handler が持つ実行中のターン（runningTurns で RunningTurn にして返す） */
type RunningEntry = {
  guildId: string;
  turnSeq: number;
  /** 中断（セッションのチャンネルのターンだけ） */
  controller?: AbortController;
  startedAt: Date;
  toolCalls: number;
  label?: string;
  steps: string[];
  source: "discord" | "web";
  kind: ChannelKind;
  /** 許可を待っている要求（RunInput.onPermissionWaiting） */
  waitingPermission?: PermissionWaiting;
};

/** owner の行の text（本文。画像があれば「（画像 n 枚）」を、本文が空ならそれだけ、あれば末尾に改行して足す） */
function ownerText(request: TurnRequest): string {
  const count = request.attachments?.images.length ?? 0;
  if (count === 0) {
    // 読めない添付だけの発言は本文が空になるので、添付の数を書く（注記は後の notice 行）
    const skipped = request.attachments?.skipped;
    const skippedCount = skipped === undefined ? 0 : skipped.unsupported + skipped.overLimit;
    return request.content.trim() === "" && skippedCount > 0 ? `（添付 ${skippedCount} 件）` : request.content;
  }
  const images = `（画像 ${count} 枚）`;
  return request.content.trim() === "" ? images : `${request.content}\n${images}`;
}

/**
 * 受け付けた発言（と [続ける]）を 1 ターンとして処理する。セッションのチャンネルのターンには途中経過と [中断] を付け、
 * 手順の上限で止まったら [続ける] を付ける（#inbox・#tasks には付けない）
 */
export function createHandler(deps: HandlerDeps): Handler {
  const {
    cfg,
    resolveChannel,
    gateway,
    runner,
    personas,
    sessions,
    seeds,
    topicSessions,
    inboxSummaries,
    memories,
    channelOps,
    usage,
    queue,
    now,
    prepareImages,
    history,
    log,
  } = deps;
  const timers = deps.timers;
  const turnDeps: TurnDeps = {
    runner,
    ...(deps.projectRunner === undefined ? {} : { projectRunner: deps.projectRunner }),
    ...(deps.takeover === undefined ? {} : { takeover: deps.takeover }),
    ...(personas === undefined ? {} : { personas }),
    sessions,
    seeds,
    topicSessions,
    inboxSummaries,
    memories,
    usage,
    log,
  };
  const ownerOf = personas === undefined ? undefined : (channelId: string) => personas.ownerOf(channelId);
  /** history の行の persona（チャンネルの持ち主の人格） */
  const personaOf = (channelId: string): string => ownerOf?.(channelId) ?? DEFAULT_PERSONA_ID;
  /**
   * 実行中のターン（key は channelId。ターンが終わったら消す）。番号・始めた時刻・ツール回数・手順はすべての種類のターンで持ち、
   * 中断（controller）はセッションのチャンネルのターンだけ
   */
  const running = new Map<string, RunningEntry>();
  /**
   * 最後のターンが失敗で終わったセッションのチャンネルの、そのターンの依頼と失敗の返事の行の id（[もう一度送る]。プロセス内。次の依頼を入れたら消す）。
   * rowId は history が無い・書けなければ undefined
   */
  const failedRequests = new Map<string, { request: TurnRequest; rowId: number | undefined; conversation: string }>();
  /**
   * 会話の印（SDK セッション・場所・/renew・/close の時刻）。失敗の時と送り直す時で違えば、/renew・/close・場所の付け替えがあったので送り直さない
   * （history が無くても見分けられる）
   */
  const conversationOf = (channelId: string): string => {
    const session = topicSessions.get(channelId);
    return JSON.stringify([
      sessions.get(channelId) ?? null,
      topicSessions.projectDirOf?.(channelId)?.projectDir ?? null,
      session?.renewedAt ?? null,
      session?.closedAt ?? null,
    ]);
  };
  /**
   * 利用枠待ちの行の、やり直しで WebFetch に渡す URL（key は channelId。プロセス内。右腕・GitHub からの依頼は空）。
   * 再起動で消えたら出どころが分からないので空（右腕・GitHub の依頼の URL を取らせない）
   */
  const retryUrls = new Map<string, string[]>();
  /** [もう一度送る] で送り直す依頼。自動のやり直しのターンなら、元の依頼の本文を owner の発言として送る（回数・「（自動の送信）」を持ち越さない） */
  const resendable = (request: TurnRequest): TurnRequest => {
    if (request.retry === undefined) return request;
    const { retry, ...rest } = request;
    return { ...rest, content: retry.requestText };
  };
  /** 積んだが、まだ始まっていない発言のターンの数（key は channelId。0 になったら消す） */
  const queued = new Map<string, number>();
  const unqueue = (channelId: string): void => {
    const count = (queued.get(channelId) ?? 0) - 1;
    if (count > 0) queued.set(channelId, count);
    else queued.delete(channelId);
  };
  /**
   * 最後に振ったターンの番号（ターンごとに 1 ずつ増やす。セッションのチャンネルのターンは [中断] のボタンに入れる）。
   * 開始値は handler を作った時刻のミリ秒にし、再起動しても前の番号（残ったボタン）と重ならないようにする
   */
  let lastTurnSeq = now().getTime();

  /** セッションが待ち・完了なら進行中に戻して進行中カテゴリへ移す（知らせは返信の先頭に付ける）。戻したら true */
  const revive = (session: Pick<TopicSession, "channelId" | "guildId" | "state">): boolean => {
    if (applySessionEvent(session, "message", { topicSessions, channelOps }).move === null) return false;
    log(`発言があったためセッションを進行中に戻しました（guild=${session.guildId}）`);
    return true;
  };

  /** 返信の失敗は log に出して終える（再試行しない）。返信先が無ければ普通の投稿にする */
  const reply = async (request: TurnRequest, text: string): Promise<void> => {
    try {
      await gateway.send(request.channelId, text, request.replyToId);
    } catch (error) {
      log(`返信に失敗しました: ${describeError(error)}`);
    }
  };

  /** ボタン付きの返信（返信先は付けない）。失敗は log に出して終える */
  const replyWithButtons = async (request: TurnRequest, message: OutgoingMessage): Promise<void> => {
    try {
      await gateway.sendMessage(request.channelId, message);
    } catch (error) {
      log(`返信に失敗しました: ${describeError(error)}`);
    }
  };

  /**
   * セッションのチャンネルのターンの途中経過（progress.ts）。開始から PROGRESS_DELAY_MS 経っても終わっていなければ、そのターンの番号の [中断] 付きのメッセージを
   * そのチャンネルに 1 つ送り、以後は表示が変わっていれば書き換える。終わったら終わり方に書き換えてボタンを外す
   */
  const startTurnProgress = (channelId: string, turnSeq: number) =>
    startProgress({
      send: (message) => gateway.sendMessage(channelId, message),
      edit: (messageId, message) => gateway.editMessage(channelId, messageId, message),
      buttons: [abortTurnButton(channelId, turnSeq)],
      delayMs: PROGRESS_DELAY_MS,
      now,
      ...(timers === undefined ? {} : { timers }),
      log,
    });

  /**
   * channelName は prompt の日時ヘッダに入れるチャンネル名。revivedBeforeQueue はキュー待ちの前に進行中に戻したか。
   * セッションはキュー待ちの間に変わりうる（/close の確定で完了になる等）ので、ここで読み直して待ち・完了なら改めて進行中に戻す。
   * ターンには番号を振って実行中の間だけ runningTurns に出し、セッションのチャンネルのターンはその間だけ中断できるようにし、途中経過を出す
   */
  const handleTurn = async (request: TurnRequest, channelName: string, revivedBeforeQueue: boolean): Promise<void> => {
    const { guildId, channelId, kind } = request;
    // 積んでいた間に前のターンが失敗で終わっていても、このターンを始めたらもう一度送れない
    failedRequests.delete(channelId);
    const current = kind === "session" ? topicSessions.get(channelId) : undefined;
    const revived = (current !== undefined && revive(current)) || revivedBeforeQueue;
    // 画像はキューの中で取る（同じチャンネルの発言の順を崩さない）。渡せなかったものはヘッダの次に注記し、オーナーにも返す
    const prepared = await prepareTurnImages(request);
    const failedReply = prepared === undefined ? undefined : attachmentReply(prepared);
    const images = prepared?.images ?? [];
    // 本文も渡せる画像も残らなければ（読めない添付だけの発言を含む）ターンは行わず、理由（と進行中に戻したこと）だけを返す
    if (request.content.trim() === "" && images.length === 0) {
      const lines = [
        ...(revived ? [REVIVED_NOTE] : []),
        ...(failedReply === undefined ? [] : [failedReply]),
        ...attachmentNotes(request.attachments?.skipped, undefined),
      ];
      if (lines.length > 0) {
        await reply(request, lines.join("\n"));
        recordHistory(
          history,
          { guildId, channelId, kind: "notice", source: request.source, persona: personaOf(channelId), text: lines.join("\n") },
          log,
        );
      }
      return;
    }
    if (failedReply !== undefined) await reply(request, failedReply);
    const notes = attachmentNotes(request.attachments?.skipped, prepared);
    const body = [...notes, ...(request.content.trim() === "" ? [] : [request.content])].join("\n");
    const stopTyping = gateway.startTyping(channelId);
    const turn: RunningEntry = {
      guildId,
      turnSeq: ++lastTurnSeq,
      ...(kind === "session" ? { controller: new AbortController() } : {}),
      startedAt: now(),
      toolCalls: 0,
      steps: [],
      source: request.source,
      kind,
    };
    running.set(channelId, turn);
    // 途中経過と [中断] はセッションのチャンネルのターンだけ
    const progress = turn.controller === undefined ? undefined : startTurnProgress(channelId, turn.turnSeq);
    const persona = personaOf(channelId);
    // 進行中に戻したことは、返事とは別の行に残す（返事の行の text には付けない）
    if (revived) recordHistory(history, { guildId, channelId, kind: "notice", source: request.source, persona, text: REVIVED_NOTE }, log);
    // history に残す手順の label と実行中のターンの手順（history があるとき（Web UI が有効なとき）だけ集める）。途中経過にもそのまま渡す
    const steps: string[] = [];
    const onProgress =
      history === undefined
        ? progress?.onProgress
        : (step: { label: string }) => {
            if (steps.length < HISTORY_STEPS_COLLECT_MAX) steps.push(step.label);
            turn.toolCalls++;
            turn.label = step.label;
            turn.steps.push(step.label);
            if (turn.steps.length > RUNNING_STEPS_MAX) turn.steps.shift();
            progress?.onProgress(step);
          };
    // 許可を待っている要求（プロジェクトのセッション）は実行中のターンと途中経過に出す
    const onPermissionWaiting = (waiting: PermissionWaiting | undefined): void => {
      if (waiting === undefined) delete turn.waitingPermission;
      else turn.waitingPermission = waiting;
      progress?.onPermissionWaiting(waiting);
    };
    const startedAt = now().getTime();
    let result: RunResult | undefined;
    try {
      // 会話の単位はチャンネル（key は channelId）
      result = await runChannelTurn(turnDeps, {
        guildId,
        channelId,
        kind,
        // 日時はキュー待ちでずれないよう、発言の時刻（[続ける] は押した時刻）を使う
        prompt: buildTurnPrompt(body, request.at, cfg.timeZone, channelName),
        ...(images.length === 0 ? {} : { images }),
        ...(prepared === undefined || prepared.attachmentIds.length === 0 ? {} : { attachmentIds: prepared.attachmentIds }),
        // WebFetch で取得できるのは、この発言に貼られた URL だけ（右腕が書いた依頼は空）
        allowedUrls: request.allowedUrls ?? extractUrls(request.content),
        ...(turn.controller === undefined ? {} : { signal: turn.controller.signal }),
        ...(onProgress === undefined ? {} : { onProgress }),
        // 許可を待つのはプロジェクトのセッション（セッションのチャンネル）だけ
        ...(turn.controller === undefined ? {} : { onPermissionWaiting }),
      });
    } finally {
      stopTyping();
      if (running.get(channelId) === turn) running.delete(channelId);
      // 途中経過のタイマーはターンの終わりで必ず止める
      await progress?.finish(storedOutcome(turnOutcome(result)));
    }

    const finished = result;
    const outcome = turnOutcome(finished);
    // その会話の依頼が上限でなく終わったら、待っていた自動のやり直しを取り消し、返信の先頭で知らせる（§4.5。やり直しのターンは行を取ってから始める）
    const cancelled = request.retry === undefined && outcome !== "rate_limited" && deps.limitRetries?.remove(channelId) === true;
    if (cancelled) {
      retryUrls.delete(channelId);
      log(`発言があったため利用枠待ちの依頼の自動のやり直しを取り消しました（guild=${guildId}）`);
      recordHistory(history, { guildId, channelId, kind: "notice", source: request.source, persona, text: LIMIT_RETRY_CANCELLED_LINE }, log);
    }
    /** 取り消しの 1 行を先頭に付けた返信の本文（history の行には付けない） */
    const withCancelled = (text: string): string => (cancelled ? `${LIMIT_RETRY_CANCELLED_LINE}\n${text}` : text);
    // 返事の行は返信の後に書く（text は REVIVED_NOTE を付ける前の返信の本文）
    /** turnEnd が偽なら統括のまとめに渡さない（利用枠待ちの待つ間の返事は番でも失敗でもない。決定 7） */
    const recordReply = (text: string, withButtons = false, turnEnd = true): number | undefined => {
      const stored = storedOutcome(outcome);
      const durationMs = finished.ok ? finished.durationMs : now().getTime() - startedAt;
      const rowId = recordHistory(
        history,
        {
          guildId,
          channelId,
          kind: "agent",
          // やり直しのターンは owner の発言でないので system
          source: request.retry === undefined ? request.source : "system",
          persona,
          text,
          outcome: stored,
          steps,
          toolCalls: finished.toolCalls,
          durationMs,
        },
        log,
      );
      // 統括のまとめは話題（セッションのチャンネル）のターンだけ。返信・history・ターンの結果は変えない
      if (kind !== "session" || deps.onTurnEnd === undefined || !turnEnd) return rowId;
      try {
        deps.onTurnEnd({
          guildId,
          channelId,
          durationMs,
          outcome: stored,
          ...(request.via === undefined ? {} : { via: request.via }),
          byRightHand: current?.origin === "inbox",
          // Discord のオーナーの発言への返信で返した（上限の 1 通は返信にしない）
          pinged: request.source === "discord" && request.replyToId !== undefined && !withButtons,
          // 利用枠待ちの自動のやり直しのターンの終わりは鳴らさない（§5.3）
          ...(request.retry === undefined ? {} : { quiet: true }),
        });
      } catch {
        log("まとめの受け付けに失敗しました");
      }
      return rowId;
    };

    if (result.ok) {
      const body = result.text.trim() === "" ? EMPTY_REPLY : result.text;
      const text = result.compacted === undefined ? body : `${body}\n${COMPACTED_NOTE}`;
      await reply(request, revived ? `${REVIVED_NOTE}\n${withCancelled(text)}` : withCancelled(text));
      recordReply(text);
      return;
    }

    log(`ターンが失敗しました: ${result.errorMessage}`);
    // プロジェクトのセッションを動かせない（SELF_AGENT_CC が無効）。理由をそのまま返す
    if (result.errorMessage === PROJECT_NEEDS_CC_ERROR) {
      await reply(request, withCancelled(PROJECT_NEEDS_CC_ERROR));
      recordReply(PROJECT_NEEDS_CC_ERROR);
      return;
    }
    if (result.errorMessage === ABORTED_ERROR) {
      await reply(request, withCancelled(ABORTED_REPLY));
      recordReply(ABORTED_REPLY);
      return;
    }
    // 利用枠の上限: 24 時間以内に解けるなら予約して、待つ間の文と［やり直さない］を返す。自動にしないなら失敗の返事に理由を添える（§4.4・§4.6）
    const limited =
      outcome === "rate_limited" && deps.limitRetries !== undefined
        ? planLimited(request, result.rateLimit?.resetsAt, result.rateLimit?.type)
        : undefined;
    if (limited !== undefined && limited.auto) {
      const text = limitRetryWaitingText(limited.dueAt, cfg.timeZone);
      // 返信先は付けるが鳴らさない（あなたの番にしない。決定 7）
      await replyWithButtons(request, {
        text,
        components: [{ kind: "buttons", buttons: [noRetryButton(channelId)] }],
        ...(request.replyToId === undefined ? {} : { replyToId: request.replyToId }),
      });
      const rowId = recordReply(text, true, false);
      try {
        deps.onLimitWait?.(guildId);
      } catch {
        log("利用枠待ちの知らせの受け付けに失敗しました");
      }
      // ［もう一度送る］（Web の口）で送り直せるよう、セッションのチャンネルでは依頼を覚えておく（送り直したら予約は消す）
      if (kind === "session") failedRequests.set(channelId, { request: resendable(request), rowId, conversation: conversationOf(channelId) });
      return;
    }
    // sdk-runner は result の失敗を subtype から書き始める
    if (!result.errorMessage.startsWith(MAX_TURNS_ERROR_PREFIX)) {
      const recorded = limited === undefined ? FAILURE_REPLY : limitRetryGiveUpText(limited.reason);
      // セッションのチャンネルだけ [もう一度送る] を付け（今までどおり発言への返信で、返信先を鳴らす）、その依頼と返事の行を覚えておく
      if (kind === "session") {
        await replyWithButtons(request, {
          text: withCancelled(recorded),
          components: [{ kind: "buttons", buttons: [resendTurnButton(channelId)] }],
          ...(request.replyToId === undefined ? {} : { replyToId: request.replyToId, pingReply: true }),
        });
        failedRequests.set(channelId, { request: resendable(request), rowId: recordReply(recorded), conversation: conversationOf(channelId) });
        return;
      }
      await reply(request, withCancelled(recorded));
      recordReply(recorded);
      return;
    }
    // セッションのチャンネルだけ [続ける] を付ける
    if (kind === "session") {
      await replyWithButtons(request, {
        text: withCancelled(MAX_TURNS_REPLY),
        components: [{ kind: "buttons", buttons: [continueTurnButton(channelId)] }],
      });
      recordReply(MAX_TURNS_REPLY, true);
      return;
    }
    await reply(request, withCancelled(MAX_TURNS_REPLY));
    recordReply(MAX_TURNS_REPLY);
  };

  /**
   * 利用枠の上限で止まったターンの予約（§4.4・§4.5）。線引き（§4.2）が自動なら行を積み（やり直しのターンなら回数を 1 足し、
   * 待っている行が在れば依頼をまとめて回数は変えない。stopped_at と依頼は元のまま）、due_at を返す。
   * 自動にしない・3 回目のやり直しも上限なら行を消して理由を返す
   */
  const planLimited = (
    request: TurnRequest,
    resetsAt: number | undefined,
    limitType: string | undefined,
  ): { auto: true; dueAt: Date } | { auto: false; reason: LimitRetryGiveUp } => {
    const store = deps.limitRetries;
    if (store === undefined) throw new Error("limitRetries がありません");
    const { guildId, channelId } = request;
    const at = now();
    const plan = planLimitRetry(resetsAt, at);
    const attempts = request.retry === undefined ? 0 : nextLimitRetryAttempts(request.retry.attempts);
    if (!plan.auto || attempts === undefined) {
      store.remove(channelId);
      retryUrls.delete(channelId);
      const reason: LimitRetryGiveUp = !plan.auto ? plan.reason : "gave_up";
      if (reason === "stale") log(`利用枠の解除の時刻が古すぎるため自動でやり直しません（guild=${guildId}）`);
      if (reason === "gave_up") log(`利用枠待ちの依頼をやり直しても上限だったため諦めました（guild=${guildId}）`);
      return { auto: false, reason };
    }
    const waiting = store.get(channelId);
    // WebFetch で取得できる URL はメモリに持つ（まとめる時は和集合。再起動の前の行の分は空）
    const urls = request.allowedUrls ?? extractUrls(request.content);
    const kept = retryUrls.get(channelId);
    retryUrls.set(
      channelId,
      request.retry === undefined && waiting !== undefined
        ? [...new Set([...(kept ?? []), ...urls])]
        : [...urls],
    );
    const base =
      request.retry !== undefined
        ? { stoppedAt: request.retry.stoppedAt, attempts, requestText: request.retry.requestText }
        : waiting !== undefined
          ? { stoppedAt: waiting.stoppedAt, attempts: waiting.attempts, requestText: mergeLimitRetryRequests(waiting.requestText, ownerText(request)) }
          : { stoppedAt: at, attempts: 0, requestText: clipLimitRetryRequest(ownerText(request)) };
    store.put({
      channelId,
      guildId,
      ...base,
      // 自動のときは resetsAt が在る（planLimitRetry）
      resetsAt: new Date(resetsAt ?? plan.dueAt.getTime()),
      ...(limitType === undefined ? {} : { limitType }),
      dueAt: plan.dueAt,
    });
    log(`利用枠の上限で止まったため自動のやり直しを予約しました（guild=${guildId}、放った回数 ${base.attempts}）`);
    return plan;
  };

  /**
   * 発言の画像を取る（入力中表示を出しながら）。画像が無い・取る手段が無ければ undefined。
   * 投げたら（prepareImages は reject しないはず）全部を取得の失敗として扱う。log は枚数だけ
   */
  const prepareTurnImages = async (request: TurnRequest): Promise<PreparedImages | undefined> => {
    const attachments = request.attachments;
    if (attachments === undefined || attachments.images.length === 0 || prepareImages === undefined) return undefined;
    const stopTyping = gateway.startTyping(request.channelId);
    let prepared: PreparedImages;
    try {
      prepared = await prepareImages(
        { guildId: request.guildId, channelId: request.channelId, messageId: attachments.messageId },
        attachments.images,
      );
    } catch {
      prepared = { images: [], attachmentIds: [], tooLarge: 0, failed: attachments.images.length };
    } finally {
      stopTyping();
    }
    log(
      `画像を受け取りました（渡す ${prepared.images.length} 枚・大きすぎ ${prepared.tooLarge} 枚・取得失敗 ${prepared.failed} 枚）`,
    );
    return prepared;
  };

  /** rowId が、そのチャンネルの知らせ以外の最後の行か。history が読めなければ（Web UI が無効）見ない */
  const isLatestRow = (channelId: string, rowId: number | undefined): boolean => {
    if (history?.list === undefined) return true;
    if (rowId === undefined) return false;
    const rows = history.list(channelId, { limit: 50 }).filter((row) => row.kind !== "notice");
    return rows.at(-1)?.id === rowId;
  };

  /** 受け付けた依頼をキューに入れる（発言と [続ける] で共通） */
  const submit = async (request: TurnRequest): Promise<void> => {
    // 次の依頼を入れたら、前の失敗のターンはもう一度送れない
    failedRequests.delete(request.channelId);
    // 日時ヘッダのチャンネル名（#inbox・#tasks。セッションは題名）
    let channelName = request.kind === "tasks" ? "tasks" : "inbox";
    let revived = false;
    if (request.kind === "session") {
      // 最終発言の時刻はキュー待ちの前に記録する。日時ヘッダには題名を出す
      const session = topicSessions.touch(request.channelId);
      if (session === undefined) return;
      channelName = session.title;
      // 待ち・完了なら進行中に戻して進行中カテゴリへ移す（ターンは通常どおり行い、返信の先頭で知らせる）
      revived = revive(session);
    }
    // オーナーの発言の行はキューに入れる前に書く（Web の発言は呼び出し側が先に書いている。自動のやり直しは書かない）
    if (request.historyId === undefined && request.retry === undefined) {
      const messageId = request.attachments?.messageId ?? request.replyToId;
      recordHistory(
        history,
        {
          guildId: request.guildId,
          channelId: request.channelId,
          kind: "owner",
          source: request.source,
          persona: personaOf(request.channelId),
          text: ownerText(request),
          ...(messageId === undefined ? {} : { messageId }),
        },
        log,
      );
    }
    // セッションのターンは同時実行の枠を 1 つ #inbox・#tasks 用に残す
    // 枠を取って呼ばれたら順番待ちから外す（呼ばれずに終わった・投げたときは finally で外す）
    queued.set(request.channelId, (queued.get(request.channelId) ?? 0) + 1);
    let started = false;
    try {
      await queue.run(
        request.channelId,
        () => {
          started = true;
          unqueue(request.channelId);
          return handleTurn(request, channelName, revived);
        },
        { session: request.kind === "session" },
      );
    } finally {
      if (!started) unqueue(request.channelId);
    }
  };

  return {
    handleMessage: async (event) => {
      try {
        // 受付判定は DB を引くので try の中で行う
        const kind = acceptedChannel(event, cfg, resolveChannel, ownerOf);
        // 受け付けた発言は必ずサーバー内（guildId は null でない）
        if (kind === null || event.guildId === null) return;
        await submit({
          guildId: event.guildId,
          channelId: event.channelId,
          kind,
          content: event.content,
          at: event.createdAt,
          replyToId: event.id,
          source: "discord",
          ...(event.images === undefined && event.skippedAttachments === undefined
            ? {}
            : {
                attachments: {
                  messageId: event.id,
                  images: event.images ?? [],
                  ...(event.skippedAttachments === undefined ? {} : { skipped: event.skippedAttachments }),
                },
              }),
        });
      } catch (error) {
        log(`ターンの処理中にエラーが発生しました: ${describeError(error)}`);
      }
    },
    continueTurn: async (guildId, channelId, at) => {
      try {
        if (resolveChannel(guildId, channelId) !== "session") return;
        await submit({ guildId, channelId, kind: "session", content: CONTINUE_PROMPT, at, source: "discord" });
      } catch (error) {
        log(`ターンの処理中にエラーが発生しました: ${describeError(error)}`);
      }
    },
    resendTurn: (guildId, channelId, at) => {
      const failed = failedRequests.get(channelId);
      if (resolveChannel(guildId, channelId) !== "session" || failed === undefined || failed.request.guildId !== guildId) {
        return { result: "not_failed" };
      }
      // /renew・/close の要約のターンも同じキューに入る（実行中はどれも running）
      if (running.has(channelId) || queued.has(channelId) || queue.has(channelId)) return { result: "running" };
      // 失敗の返事の後に区切り（/renew・/close・場所の付け替え）や別の行が来ていれば、古い依頼は送り直さない（知らせの行は見ない）
      if (failed.conversation !== conversationOf(channelId) || !isLatestRow(channelId, failed.rowId)) return { result: "not_failed" };
      // 送り直したら、利用枠待ちの自動のやり直しは取り消す（§4.5。知らせは出さない）
      retryUrls.delete(channelId);
      if (deps.limitRetries?.remove(channelId) === true) log(`[もう一度送る] で利用枠待ちの依頼の自動のやり直しを取り消しました（guild=${guildId}）`);
      // owner の行は submit で書き直す（Web の発言の行の id は持ち越さない）
      const { historyId: _, retry: _retry, ...rest } = failed.request;
      const done = submit({ ...rest, at }).catch((error: unknown) => {
        log(`ターンの処理中にエラーが発生しました: ${describeError(error)}`);
      });
      return { result: "accepted", done };
    },
    retryLimited: (row, at) => {
      const store = deps.limitRetries;
      const kind = resolveChannel(row.guildId, row.channelId);
      if (store === undefined || kind === null) return { result: "gone" };
      if (kind === "session") {
        const session = topicSessions.get(row.channelId);
        if (session === undefined || session.state === "done" || session.state === "deleted") return { result: "gone" };
      }
      if (deps.stopping?.() === true) return { result: "busy" };
      // 持ち主の Bot がまだ Discord に繋がっていない（足した人格のログイン前）なら待つ
      if (deps.ownerConnected?.(row.channelId) === false) return { result: "busy" };
      if (running.has(row.channelId) || queued.has(row.channelId) || queue.has(row.channelId)) return { result: "busy" };
      const taken = store.take(row.channelId, limitRetryFloor(at));
      if (taken === undefined) return { result: "gone" };
      // メモリに無い（再起動の後）なら出どころが分からないので空
      const allowedUrls = retryUrls.get(taken.channelId) ?? [];
      retryUrls.delete(taken.channelId);
      const done = submit({
        guildId: taken.guildId,
        channelId: taken.channelId,
        kind,
        content: limitRetryPrompt(taken.requestText),
        at,
        source: "discord",
        allowedUrls,
        retry: { stoppedAt: taken.stoppedAt, attempts: taken.attempts, requestText: taken.requestText },
      }).catch((error: unknown) => {
        log(`ターンの処理中にエラーが発生しました: ${describeError(error)}`);
      });
      return { result: "accepted", done };
    },
    dropLimitRetry: (guildId, channelId) => {
      const row = deps.limitRetries?.get(channelId);
      if (row === undefined || row.guildId !== guildId) return false;
      retryUrls.delete(channelId);
      return deps.limitRetries?.remove(channelId) === true;
    },
    abortTurn: (channelId, turnSeq) => {
      const turn = running.get(channelId);
      if (turn === undefined || turn.controller === undefined || turn.turnSeq !== turnSeq) return false;
      turn.controller.abort();
      return true;
    },
    submitText: async ({ guildId, channelId, content, at, source, via }) => {
      const kind = resolveChannel(guildId, channelId);
      if (kind === null) return { result: "not_accepted" };
      if (deps.ownerConnected !== undefined && !deps.ownerConnected(channelId)) return { result: "bot_disconnected" };
      if (deps.stopping?.() === true) return { result: "stopping" };
      // Discord の時系列に Web の発言を残す（返事はこの投稿への返信になる）。メンションは鳴らさない（sendMessage の既定）
      const prefix = via === "right_hand" ? RIGHT_HAND_ECHO_PREFIX : via === "github" ? GITHUB_ECHO_PREFIX : WEB_ECHO_PREFIX;
      const speaker = via === "right_hand" ? "右腕の" : via === "github" ? "GitHub の通知の" : "Web の";
      let messageId: string;
      try {
        messageId = await gateway.sendMessage(channelId, { text: `${prefix}\n${content}` });
      } catch (error) {
        log(`${speaker}発言の投稿に失敗しました: ${describeError(error)}`);
        return { result: "echo_failed" };
      }
      const turnId =
        recordHistory(
          history,
          { guildId, channelId, kind: "owner", source, persona: personaOf(channelId), text: content, messageId },
          log,
        ) ?? 0;
      // echo の間に停止を始めていれば、ターンにしない（停止の待ちに入らないため）
      if (deps.stopping?.() === true) {
        log(`停止中のため ${speaker}投稿をターンにしませんでした`);
        // owner の行が返事の無いまま残らないように知らせを足す
        recordHistory(
          history,
          { guildId, channelId, kind: "notice", source, persona: personaOf(channelId), text: WEB_STOPPING_NOTICE },
          log,
        );
        return { result: "stopping" };
      }
      // 返信までは待たない（最終発言の記録・進行中に戻すのは submit の最初で同期に済む）。owner の行は書いたので submit では書かない
      void submit({
        guildId,
        channelId,
        kind,
        content,
        at,
        replyToId: messageId,
        source,
        historyId: turnId,
        ...(via === "right_hand" || via === "github" ? { allowedUrls: [] } : {}),
        ...(via === undefined ? {} : { via }),
      }).catch((error: unknown) =>
        log(`ターンの処理中にエラーが発生しました: ${describeError(error)}`),
      );
      return { result: "accepted", turnId, messageId };
    },
    queuedChannels: () => [...queued.keys()],
    runningTurns: () =>
      [...running.entries()].map(([channelId, turn]) => ({
        guildId: turn.guildId,
        channelId,
        turnSeq: turn.turnSeq,
        startedAt: turn.startedAt.toISOString(),
        toolCalls: turn.toolCalls,
        label: turn.label,
        steps: [...turn.steps],
        source: turn.source,
        abortable: turn.kind === "session",
        ...(turn.waitingPermission === undefined
          ? {}
          : {
              waitingPermission: {
                toolName: turn.waitingPermission.toolName,
                ...(turn.waitingPermission.displayName === undefined ? {} : { displayName: turn.waitingPermission.displayName }),
                since: turn.waitingPermission.since.toISOString(),
              },
            }),
      })),
  };
}
