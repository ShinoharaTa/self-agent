// セッションの操作（作る・待ちにする・進行中に戻す・閉じる・会話を新しくする）の本体。Discord のコマンド・ボタン（commands/）と Web UI が共有する。
// 応答（interaction への返信・保留）は呼び出し側が行い、ここは結果の種類を返す。保留が要る操作は、受け付けた（断らない）と決まった時点で onAccepted を呼ぶ
import { removeNodeModules } from "../agent/disk.ts";
import { assigneeLine, type ModelChoice, resolveModelKey } from "../agent/models.ts";
import { type CcPlaces, ensureGeneralDir, projectDir as verifiedProjectDir } from "../cc/starter.ts";
import { DEFAULT_PERSONA_ID, type PersonaConfig } from "../config.ts";
import { normalizeChannelName } from "../discord/channel-name.ts";
import { escapeDiscordText } from "../discord/escape.ts";
import { type HistoryStore, recordHistory } from "../store/history.ts";
import type { ChannelSeedStore } from "../store/channel-seeds.ts";
import type { PlaceSettingStore } from "../store/place-settings.ts";
import type { SummaryChannelKind } from "../store/inbox-summaries.ts";
import type { CloseDraft, TopicSession, TopicSessionOrigin } from "../store/topic-sessions.ts";
import { findStateCategory } from "./categories.ts";
import type { CloseDeps } from "./commands/close.ts";
import { ALREADY_CLOSED_REPLY, CLOSE_PROMPT, closedText } from "./commands/close-text.ts";
import type { NewSessionDeps } from "./commands/new.ts";
import type { RenewDeps } from "./commands/renew.ts";
import { layoutQueueKey } from "./commands/setup.ts";
import type { WaitDeps } from "./commands/wait.ts";
import type { Handler } from "./handler.ts";
import { ROTATED_NOTICE, ROTATED_NOTICE_FRESH, type RotateNowResult } from "./inbox-rotate.ts";
import { modelOnlyText, RENEWED_FRESH_REPLY, type RenewOutcome, renewedFreshModelText, renewedText, renewSession } from "./session-renew.ts";
import { applySessionEvent } from "./session-state.ts";
import { fallbackSummary } from "./summary.ts";
import { runChannelTurn, turnPersonaOf } from "./turn.ts";

export const WAITED_REPLY = "待ちに移しました";
/** [続ける] を押した後の、待ちに移した知らせの本文 */
export const CONTINUED_TEXT = "進行中に戻しました";

export const NOT_RENEWABLE_REPLY = "セッションのチャンネルか #inbox・#tasks で実行してください";
export const NO_CONVERSATION_REPLY = "新しい会話はまだ始まっていません。次の発言から新しい会話で始まります";
export const RENEW_NOT_SET_UP_REPLY = "/setup を実行してください";
export const RENEW_FAILURE_REPLY = "失敗しました。もう一度 /renew を実行してください";
/** `/renew model:` を #inbox・#tasks・#<NAME> で使った（docs/plan/models.md §3。長く続く会話なので対象外） */
export const RENEW_MODEL_ENTRY_REPLY = "モデルを変えられるのはセッションのチャンネルだけです（#inbox・#tasks は全体の既定のまま）";
/** `/renew model:` を足した人格の話題で使った（人格のモデルが決める。/new の model と同じ扱い） */
export const RENEW_MODEL_PERSONA_REPLY = "モデルを変えられるのは既定の人格の話題だけです";
/** `/renew model:` を実行中のターンがある間に使った */
export const RENEW_MODEL_BUSY_REPLY = "担当が作業中です。終わってから変えてください";
/** `/renew model:` で今と同じモデルを選んだ（会話も新しくしない） */
export const RENEW_MODEL_SAME_REPLY = "もうそのモデルです";
/** Web の［モデルを変える］から始めて要約に失敗した（Discord の /renew の文は RENEW_FAILURE_REPLY のまま） */
export const RENEW_MODEL_FAILURE_REPLY = "要約に失敗しました。モデルは変えていません。もう一度押してください";

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// ---- 作る（/new・ホームパネル） ----

/** /setup が作る最初の進行中カテゴリ */
const FIRST_ORDINAL = 1;
/** 正規化して空になった題名のチャンネル名 */
const FALLBACK_CHANNEL_NAME = "session";

/**
 * 題名をチャンネル名にする。前後の空白を除く → 空白の連続を `-` に → `-` と `_` 以外の ASCII 記号を除く →
 * ASCII 英字を小文字に → `-` の連続を 1 つに、先頭・末尾の `-` を除く → 100 字で切る → 空なら `session`。日本語はそのまま残す
 */
export function toChannelName(title: string): string {
  const name = normalizeChannelName(title);
  return name === "" ? FALLBACK_CHANNEL_NAME : name;
}

/** セッションを作る人格（既定の人格以外）。チャンネル名の接頭辞と topic に表示名を使う */
export type SessionOwner = Pick<PersonaConfig, "id" | "name">;

/** セッションのチャンネル名。既定の人格は題名だけ（今のまま）、足した人格は `<NAME>-<題名>`（どちらも toChannelName の規則で 100 字まで） */
export function sessionChannelName(title: string, owner?: SessionOwner): string {
  if (owner === undefined) return toChannelName(title);
  return toChannelName(`${normalizeChannelName(owner.name)}-${toChannelName(title)}`);
}

/**
 * セッションのチャンネルの topic。既定の人格は題名だけ（今のまま）、足した人格は題名に表示名を添える。
 * プロジェクトのセッション（既定の人格だけ）は題名にプロジェクトの名前を添える
 */
export function sessionTopic(title: string, owner?: SessionOwner, projectDir?: string): string {
  if (owner !== undefined) return `${title}（${owner.name}）`;
  return projectDir === undefined ? title : `${title}（${projectDir}）`;
}

/**
 * 最初の投稿。プロジェクトのセッションならその装備と許可の答え方の 1 行を足す（名前の `_` などの Markdown は無効にする）。
 * 最後に担当の 1 行（assigneeLine。model は完全な ID、assignee は場所の担当の表示名。どちらも無ければ足さない）
 */
export function welcomeText(title: string, projectDir?: string, model?: string, assignee?: string): string {
  const head = `セッション「${title}」を始めました。ここで話しかけてください。`;
  const body =
    projectDir === undefined
      ? head
      : `${head}\nプロジェクト: ${escapeDiscordText(projectDir)}。このチャンネルの発言は Claude Code と同じ装備（CLAUDE.md・skills・Bash）で動き、許可はここのボタンか Web で答えます`;
  const line = assigneeLine(model, assignee === undefined ? undefined : escapeDiscordText(assignee));
  return line === undefined ? body : `${body}\n${line}`;
}

/**
 * プロジェクトのセッションを作れるか（docs/plan/unify.md §5.2・§6.1 の 7・8。SELF_AGENT_CC=1 のときだけ main が作る）。
 * places は cc/starter.ts の ccPlacesOf、ready は起動時の共有の link の確認（agent/unify-setup-check.ts）が通ったか
 */
export type ProjectSessionGate = { places: CcPlaces; ready: () => boolean };

/** プロジェクトの名前を確かめた結果。not_set_up は共有の link が済んでいない、invalid_project は cc/starter.ts の projectDir を通らない */
export type ProjectSessionCheck = { ok: true; projectDir: string } | { ok: false; reason: "not_set_up" | "invalid_project" };

/** /new の project と POST /api/sessions の projectDir の検証（直下だけ。1 つ下（worktree）は U5） */
export function checkSessionProject(name: string, gate: ProjectSessionGate): ProjectSessionCheck {
  if (!gate.ready()) return { ok: false, reason: "not_set_up" };
  if (verifiedProjectDir(name, gate.places) === undefined) return { ok: false, reason: "invalid_project" };
  return { ok: true, projectDir: name };
}

/** 場所の既定の鍵（place_settings.place。docs/plan/models.md §4）。projectDir が無い・General なら general、ほかは p:<名前>（app/topics.ts の groupKeyOf と同じ規則） */
export function placeKeyOf(projectDir: string | undefined, generalDir: string | undefined): string {
  return projectDir === undefined || projectDir === generalDir ? "general" : `p:${projectDir}`;
}

export type TopicModelInput = {
  /** 明示のモデルの key（/new の model・session_open の model・POST /api/topics の model） */
  key?: string;
  /** 足した人格の話題か（人格の話題にはモデルを付けない） */
  persona: boolean;
  projectDir: string | undefined;
  generalDir: string | undefined;
  placeSettings: Pick<PlaceSettingStore, "get"> | undefined;
};

/**
 * 話題のモデルを決める（docs/plan/models.md §3）: 人格の話題 → 無し、明示の key → 場所の既定の key → 無し（全体の既定に従う）。
 * 一覧に無い key は無いものとして次へ進む。投げない（placeSettings.get の例外だけはそのまま投げる）
 */
export function resolveTopicModel(input: TopicModelInput): ModelChoice | undefined {
  if (input.persona) return undefined;
  if (input.key !== undefined) {
    const picked = resolveModelKey(input.key);
    if (picked !== undefined) return picked;
  }
  const placed = input.placeSettings?.get(placeKeyOf(input.projectDir, input.generalDir))?.model;
  return placed === null || placed === undefined ? undefined : resolveModelKey(placed);
}

/** 場所の担当の表示名（docs/plan/models.md の PR-4）。人格の話題・行や表示名が無ければ undefined（placeSettings.get の例外はそのまま投げる） */
export function placeAssigneeOf(input: Omit<TopicModelInput, "key">): string | undefined {
  if (input.persona) return undefined;
  return input.placeSettings?.get(placeKeyOf(input.projectDir, input.generalDir))?.label ?? undefined;
}

/** created の model は sessions.model に置いた完全な ID（無ければ欄ごと無い） */
export type NewSessionResult = { result: "not_set_up" } | { result: "created"; channelId: string; model?: string };

/** /setup 前か（サーバーの設定の行か、最初の進行中カテゴリが無い）。createTopicChannel と createTopicSession のローカルの枝で同じ条件 */
function isNotSetUp(guildId: string, guildSettings: NewSessionDeps["guildSettings"]): boolean {
  return guildSettings.get(guildId) === undefined || guildSettings.getStateCategory(guildId, "active", FIRST_ORDINAL) === undefined;
}

/** createTopicChannel の結果（created は作ったチャンネルとその親の進行中カテゴリ） */
export type NewTopicChannelResult = { result: "not_set_up" } | { result: "created"; channelId: string; categoryId: string };

/**
 * 空きのある進行中カテゴリにセッション用のチャンネルを作る（sessions の行は作らない。createTopicSession の前半と、取り込み（docs/plan/takeover.md §3.1））。
 * /setup 前（進行中カテゴリが無い）なら何もしない。名前・topic・親は createTopicSession と同じ。owner・projectDir は createTopicSession と同じ意味
 */
export async function createTopicChannel(
  guildId: string,
  title: string,
  deps: Pick<NewSessionDeps, "gateway" | "guildSettings" | "log">,
  owner?: SessionOwner,
  projectDir?: string,
): Promise<NewTopicChannelResult> {
  const { gateway, guildSettings } = deps;
  if (isNotSetUp(guildId, guildSettings)) return { result: "not_set_up" };
  const categoryId = await findStateCategory(guildId, "active", deps);
  // name は作成時にだけ設定する。topic は場所の付け替え（topic-move.ts）で書き換える
  const channelId = await gateway.createTextChannel(guildId, {
    name: sessionChannelName(title, owner),
    parentId: categoryId,
    topic: sessionTopic(title, owner, projectDir),
  });
  return { result: "created", channelId, categoryId };
}

/**
 * 空きのある進行中カテゴリにセッション用のチャンネルを作り、sessions に保存する。/setup 前（進行中カテゴリが無い）なら何もしない。
 * origin は作られ方（/new・ホームパネルは command、#inbox・#<NAME> の session_open は inbox）。
 * owner は作る人格（チャンネルの持ち主。省略は既定の人格）。足した人格ならチャンネル名に `<NAME>-` を付け、topic に表示名を添える。
 * model はその話題のモデル（完全な ID。省略は NULL）。
 * owner が場所がローカルの人格（deps.localPlaces の述語。既定の人格は見ない）なら、Discord を呼ばずにローカルの番号で sessions に保存する
 * （docs/plan/personas-web-antigravity.md §3.1）
 */
export async function createTopicSession(
  guildId: string,
  title: string,
  deps: Pick<NewSessionDeps, "gateway" | "guildSettings" | "topicSessions" | "log" | "localPlaces">,
  origin: TopicSessionOrigin = "command",
  owner?: SessionOwner,
  projectDir?: string,
  model?: string,
): Promise<NewSessionResult> {
  const { topicSessions, log, localPlaces } = deps;
  if (owner !== undefined && owner.id !== DEFAULT_PERSONA_ID && localPlaces?.isLocalPersona(owner.id) === true) {
    if (isNotSetUp(guildId, deps.guildSettings)) return { result: "not_set_up" };
    // 番号はトランザクションの外で取る（LocalIdStore.next）。Discord に何も作らないので、保存の失敗はそのまま投げる
    const channelId = localPlaces.ids.next();
    topicSessions.create({
      channelId,
      guildId,
      title,
      categoryId: "local",
      origin,
      persona: owner.id,
      place: "local",
      ...(model === undefined ? {} : { model }),
    });
    return { result: "created", channelId };
  }
  const created = await createTopicChannel(guildId, title, deps, owner, projectDir);
  if (created.result === "not_set_up") return created;
  const { channelId, categoryId } = created;
  try {
    // プロジェクトのセッションの project_dir・permission_mode（default 固定。docs/plan/unify.md §5.1）も同じ INSERT で書く
    topicSessions.create({
      channelId,
      guildId,
      title,
      categoryId,
      origin,
      ...(owner === undefined ? {} : { persona: owner.id }),
      ...(projectDir === undefined ? {} : { projectDir, permissionMode: "default" as const }),
      ...(model === undefined ? {} : { model }),
    });
  } catch (error) {
    // チャンネルだけが Discord に残る。手で消せるよう、ログにチャンネル ID を出す（ログ方針の例外）
    log(
      `セッションのチャンネルを作りましたが DB への保存に失敗しました（guild=${guildId}、channel=${channelId}）: ${describeError(error)}`,
    );
    throw error;
  }
  return { result: "created", channelId };
}

export type OpenTopicSessionResult = { result: "empty_title" } | NewSessionResult;

/**
 * 題名からセッションを作る（/new・ホームパネルの [新しいセッション]・Web で共通）。
 * 空白だけの題名は作らない（empty_title。onAccepted は呼ばない）→ onAccepted → /setup と同じキューで作成 → 最初の投稿（チャンネルの持ち主の Bot。失敗は log だけ）。
 * via は log の主語（「/new で」など）。owner は作る人格（省略は既定の人格）。projectDir はプロジェクトのセッションのプロジェクト
 * （checkSessionProject を通った名前。owner とは同時に渡さない）。
 * options の origin は作られ方（省略は command）、welcome は最初の投稿（決めたモデルの完全な ID と場所の担当の表示名を受ける。省略は welcomeText）、
 * onCreated は作った直後（キューの中・最初の投稿より前）に呼ぶ、model は明示のモデルの key（resolveTopicModel で場所の既定と合わせて決める）
 */
export async function openTopicSession(
  guildId: string,
  rawTitle: string,
  owner: SessionOwner | undefined,
  deps: Pick<NewSessionDeps, "gateway" | "personas" | "guildSettings" | "topicSessions" | "queue" | "log" | "projectSessions" | "placeSettings" | "localPlaces">,
  via: string,
  onAccepted?: () => Promise<void>,
  projectDir?: string,
  options?: {
    origin?: TopicSessionOrigin;
    welcome?: (model: string | undefined, assignee: string | undefined) => string;
    onCreated?: (channelId: string) => void;
    model?: string;
  },
): Promise<OpenTopicSessionResult> {
  const { gateway, personas, queue, log } = deps;
  // 空白だけの題名は Discord の min_length・必須の検証を通ってしまうので、ここで弾く
  const title = rawTitle.trim();
  if (title === "") return { result: "empty_title" };
  // Discord への作成が複数回ありうるので、呼び出し側はここで保留する
  await onAccepted?.();
  // チャンネルを作る前に決める（投げたらチャンネルはできない）
  const place = { persona: owner !== undefined, projectDir, generalDir: deps.projectSessions?.places.generalDir, placeSettings: deps.placeSettings };
  const chosen = resolveTopicModel({ key: options?.model, ...place });
  const assignee = placeAssigneeOf(place);
  // 同時に走ると空きの数え方がずれるので、/setup と同じ key で 1 つずつ実行する
  const result = await queue.run(layoutQueueKey(guildId), async () => {
    const created = await createTopicSession(guildId, title, deps, options?.origin ?? "command", owner, projectDir, chosen?.model);
    if (created.result === "created") options?.onCreated?.(created.channelId);
    return created;
  });
  if (result.result === "not_set_up") return result;
  // プロジェクトの名前は log に出さない
  log(
    `${via}セッションを作りました（guild=${guildId}${owner === undefined ? "" : `、人格 ${owner.id}`}${projectDir === undefined ? "" : "、プロジェクトのセッション"}）`,
  );
  const opened = { ...result, ...(chosen === undefined ? {} : { model: chosen.model }) };
  // ローカルの話題には最初の投稿をしない（履歴に残すかは WP4）。personas が無いと既定の Bot に落ちるので、gatewayFor 任せにせず行の place で見る
  if (deps.topicSessions.get(result.channelId)?.place === "local") return opened;
  try {
    // 最初の投稿はチャンネルの持ち主の Bot が行う（足した人格のセッションはその人格の Bot）
    await (personas?.gatewayFor(result.channelId) ?? gateway).send(
      result.channelId,
      options?.welcome?.(chosen?.model, assignee) ?? welcomeText(title, projectDir, chosen?.model, assignee),
    );
  } catch (error) {
    // チャンネルと DB の行はできているので、失敗の返信にはしない
    log(`セッションの最初の投稿に失敗しました: ${describeError(error)}`);
  }
  return opened;
}

// ---- 話題を始める（POST /api/topics。docs/plan/web-ui-v3.md §5・§11 の M4） ----

/** 題名の制御文字（改行・タブを含む）を空白にし、連続する空白を 1 つにして、前後の空白を除く（Web の題名で共通） */
export function normalizeTopicTitle(title: string): string {
  return title.replace(/\p{Cc}/gu, " ").replace(/ {2,}/g, " ").trim();
}

/** 最初の一言から作る題名の長さ（コードポイント） */
export const TOPIC_TITLE_FROM_TEXT_MAX = 30;
export const UNTITLED_TOPIC = "無題";
/** 題名の長さ（commands/new.ts の TITLE_MAX_LENGTH と同じ値。循環 import を避けてここにも置き、テストで同じことを確かめる） */
export const TOPIC_TITLE_MAX_LENGTH = 100;
/** 最初の一言の長さ（web/routes/turns.ts の WEB_MESSAGE_MAX_LENGTH と同じ値。テストで同じことを確かめる） */
export const TOPIC_TEXT_MAX_LENGTH = 1900;

/** 最初の一言から題名を作る（純関数）: 最初の空でない行 → normalizeTopicTitle → 先頭 30 字（コードポイント）→ 末尾の空白を除く。空なら 無題 */
export function titleFromText(text: string): string {
  const line = text.split(/\r\n|\r|\n/).find((part) => normalizeTopicTitle(part) !== "") ?? "";
  const title = [...normalizeTopicTitle(line)].slice(0, TOPIC_TITLE_FROM_TEXT_MAX).join("").trimEnd();
  return title === "" ? UNTITLED_TOPIC : title;
}

export type StartTopicPlace = { kind: "general" } | { kind: "project"; name: string };
export type StartTopicInput = {
  guildId: string;
  title?: string;
  text?: string;
  place: StartTopicPlace;
  /**
   * 誰が始めたか（log の主語・仕切り・最初の投稿・origin）。right_hand は #inbox のエージェント（docs/plan/web-ui-v3.md §4）、
   * github は GitHub の通知の［対応］（app/github-topics.ts。docs/plan/terminal-handover.md の H5）
   */
  by: "web" | "right_hand" | "github";
  at: Date;
  /** 持ち主の人格（足した人格の入口から）。あるときは place を見ず、その人格の軽いセッションを作る */
  owner?: SessionOwner;
  /** 作った直後に入れる seed（最初のターンのプロンプトの先頭に付く） */
  seed?: string;
  /** 頼んだチャンネルの名前（# なし）。by が right_hand のときの最初の投稿に使う。省略は "inbox" */
  from?: string;
  /** モデルの key（呼ぶ側が resolveModelKey で確かめた物）。省略は場所の既定 */
  model?: string;
};
export type StartTopicResult =
  | { result: "empty" }
  | { result: "too_long"; field: "title" | "text" }
  | { result: "cc_disabled" }
  | { result: "unify_not_ready" }
  | { result: "invalid_project" }
  | { result: "not_set_up" }
  | {
      result: "created";
      channelId: string;
      title: string;
      /** 作ったセッションの project_dir（軽いセッションなら null） */
      projectDir: string | null;
      /** started: 最初のターンを受け付けた・none: 一言が無い・failed: 受け付けられなかった（話題は作ってある） */
      turn: "started" | "none" | "failed";
      /** sessions.model に置いた完全な ID（無ければ欄ごと無い） */
      model?: string;
    };
export type StartTopicDeps = Pick<NewSessionDeps, "gateway" | "personas" | "guildSettings" | "topicSessions" | "queue" | "log" | "placeSettings" | "localPlaces"> & {
  history: Pick<HistoryStore, "add"> | undefined;
  submitText: Handler["submitText"];
  /** SELF_AGENT_CC=1 のときだけ。places には generalDir が入っている */
  projectSessions?: ProjectSessionGate;
  /** seed を入れる先（無ければ seed は入れない） */
  seeds?: Pick<ChannelSeedStore, "set">;
};

/**
 * 話題を始めたときの仕切りの文（純関数）。projectDir が undefined なら場所なし（軽いセッション）。by が right_hand なら頭に「右腕が」、
 * github なら「GitHub の通知から」を付ける
 */
export function startedDividerText(place: StartTopicPlace, projectDir: string | undefined, by: "web" | "right_hand" | "github" = "web"): string {
  if (by === "github") {
    if (projectDir === undefined) return "GitHub の通知から場所なしで始めました";
    return place.kind === "project" ? `GitHub の通知から ${place.name} で始めました` : "GitHub の通知から General で始めました";
  }
  if (by === "right_hand") {
    if (projectDir === undefined) return "右腕が場所なしで始めました";
    return place.kind === "project" ? `右腕が ${place.name} で始めました` : "右腕が General で始めました";
  }
  if (projectDir === undefined) return "場所なしで始めました";
  return place.kind === "project" ? `${place.name} で始めました` : "General で始めました";
}

/** by が right_hand のときの最初の投稿（welcomeText の後ろに 1 行足す。担当（モデル）の行はその前） */
export function rightHandWelcomeText(title: string, from: string, projectDir?: string, model?: string, assignee?: string): string {
  return `${welcomeText(title, projectDir, model, assignee)}\n#${from} の話の続きです。`;
}

/**
 * 話題を始める（場所・題名・最初の一言。種類は選ばせない）。既定の人格・origin command。応答はせず結果の種類を返す。
 * General は使えれば（連携・共有の link・ディレクトリ）プロジェクトのセッション、使えなければ軽いセッション。プロジェクトは使えなければ断る。
 * owner があれば場所を見ずにその人格の軽いセッション。by が right_hand なら origin inbox・最初の投稿に頼んだチャンネル・最初の一言は via right_hand。
 * by が github なら origin command・最初の投稿は welcomeText のまま・最初の一言は via github。
 * seed があれば作った直後（最初の投稿より前）に seeds へ入れる（seeds が無い・入れられないときは log だけで話題は作る）。
 * 作った後に仕切りを 1 行書き、一言があれば submitText で最初のターンを入れる（受け付けられなくても話題は残す）。
 * 投げた例外は握らない。log に題名・本文・チャンネル ID・プロジェクトの名前・パスを出さない
 */
export async function startTopic(input: StartTopicInput, deps: StartTopicDeps): Promise<StartTopicResult> {
  let title = normalizeTopicTitle(input.title ?? "");
  const text = (input.text ?? "").trim();
  if (title === "" && text === "") return { result: "empty" };
  if (title.length > TOPIC_TITLE_MAX_LENGTH) return { result: "too_long", field: "title" };
  if (text.length > TOPIC_TEXT_MAX_LENGTH) return { result: "too_long", field: "text" };
  if (title === "") title = titleFromText(text);

  let projectDir: string | undefined;
  const gate = deps.projectSessions;
  if (input.owner !== undefined) {
    // 足した人格の話題は軽いセッションだけ（プロジェクトのセッションは既定の人格だけ）
  } else if (input.place.kind === "project") {
    if (gate === undefined) return { result: "cc_disabled" };
    const checked = checkSessionProject(input.place.name, gate);
    if (!checked.ok) return { result: checked.reason === "not_set_up" ? "unify_not_ready" : "invalid_project" };
    projectDir = checked.projectDir;
  } else if (gate !== undefined && gate.ready()) {
    const general = ensureGeneralDir(gate.places);
    if (general !== "unavailable") projectDir = gate.places.generalDir;
    if (general === "created") deps.log("General のディレクトリを作りました");
  }

  const rightHand = input.by === "right_hand";
  const seed = input.seed;
  // seed を入れられなくても話題は作れたことにする（中身・ID は log に出さない）
  const putSeed = (created: string, text: string): void => {
    if (deps.seeds === undefined) {
      deps.log("seed の置き場が無いので入れませんでした");
      return;
    }
    try {
      deps.seeds.set(created, text);
    } catch (error) {
      deps.log(`seed を入れられませんでした: ${describeError(error)}`);
    }
  };
  const opened = await openTopicSession(
    input.guildId,
    title,
    input.owner,
    deps,
    rightHand ? "右腕から" : input.by === "github" ? "GitHub の通知から" : "Web から",
    undefined,
    projectDir,
    {
      ...(rightHand
        ? {
            origin: "inbox" as const,
            welcome: (model: string | undefined, assignee: string | undefined) => rightHandWelcomeText(title, input.from ?? "inbox", projectDir, model, assignee),
          }
        : {}),
      ...(input.model === undefined ? {} : { model: input.model }),
      ...(seed === undefined ? {} : { onCreated: (created: string) => putSeed(created, seed) }),
    },
  );
  if (opened.result === "empty_title") return { result: "empty" };
  if (opened.result === "not_set_up") return { result: "not_set_up" };
  const { channelId } = opened;

  recordHistory(
    deps.history,
    {
      guildId: input.guildId,
      channelId,
      kind: "divider",
      source: "system",
      // 足した人格の話題は持ち主の人格で書く（無ければ既定の人格）
      ...(input.owner === undefined ? {} : { persona: input.owner.id }),
      text: startedDividerText(input.place, projectDir, input.by),
    },
    deps.log,
  );

  let turn: "started" | "none" | "failed" = "none";
  if (text !== "") {
    const submitted = await deps.submitText({
      guildId: input.guildId,
      channelId,
      content: text,
      at: input.at,
      source: "web",
      ...(rightHand ? { via: "right_hand" as const } : input.by === "github" ? { via: "github" as const } : {}),
    });
    turn = submitted.result === "accepted" ? "started" : "failed";
    if (turn === "failed") deps.log(`話題は作りましたが、最初の一言を送れませんでした（${submitted.result}）`);
  }
  return {
    result: "created",
    channelId,
    title,
    projectDir: projectDir ?? null,
    turn,
    ...(opened.model === undefined ? {} : { model: opened.model }),
  };
}

// ---- 待ちにする・進行中に戻す（/wait・[続ける]） ----

export type WaitSessionDeps = Pick<WaitDeps, "topicSessions" | "channelOps" | "personas" | "history" | "limitRetries" | "log">;

/** 待ち・進行中の切り替えの知らせの行を history に書く（無ければ何もしない。失敗は log だけ） */
function recordStateNotice(deps: WaitSessionDeps, session: Pick<TopicSession, "guildId" | "channelId">, text: string): void {
  recordHistory(
    deps.history,
    {
      guildId: session.guildId,
      channelId: session.channelId,
      kind: "notice",
      source: "system",
      persona: deps.personas?.ownerOf(session.channelId) ?? DEFAULT_PERSONA_ID,
      text,
    },
    deps.log,
  );
}

/**
 * /wait: セッションを待ちにして待ちカテゴリへ移す。not_session は行が無い・サーバーが違う、closed は完了・削除済み、
 * waited は待ちに移した（log と history の知らせ）、unchanged は既に待ちで何も変えなかった
 */
export function waitSession(
  guildId: string,
  channelId: string,
  deps: WaitSessionDeps,
): "not_session" | "closed" | "waited" | "unchanged" {
  const session = deps.topicSessions.get(channelId);
  if (session === undefined || session.guildId !== guildId) return "not_session";
  if (session.state === "done" || session.state === "deleted") return "closed";
  // /wait は既に待ち（12 時間の放置の自動の待ちを含む）でも、利用枠待ちの自動のやり直しを取り消す（知らせは出さない。#483）
  if (deps.limitRetries?.remove(channelId) === true) deps.log(`/wait で利用枠待ちの依頼の自動のやり直しを取り消しました（guild=${guildId}）`);
  // 既に待ちなら何も変えない
  if (applySessionEvent(session, "wait", deps).move === null) return "unchanged";
  deps.log(`/wait でセッションを待ちに移しました（guild=${guildId}）`);
  recordStateNotice(deps, session, WAITED_REPLY);
  return "waited";
}

/**
 * [続ける]: 待ち・完了のセッションを進行中に戻す。not_session は行が無い・サーバーが違う、deleted は削除済み、
 * continued は進行中に戻した（log と history の知らせ）、unchanged は既に進行中で何も変えなかった
 */
export function continueSession(
  guildId: string,
  channelId: string,
  deps: WaitSessionDeps,
): "not_session" | "deleted" | "continued" | "unchanged" {
  const session = deps.topicSessions.get(channelId);
  if (session === undefined || session.guildId !== guildId) return "not_session";
  if (session.state === "deleted") return "deleted";
  if (applySessionEvent(session, "continue", deps).move === null) return "unchanged";
  deps.log(`[続ける] でセッションを進行中に戻しました（guild=${session.guildId}）`);
  recordStateNotice(deps, session, CONTINUED_TEXT);
  return "continued";
}

// ---- 閉じる（/close・[閉じる]・確認のボタン） ----

/** /close を受け付けられるセッションか（行が無い・サーバーが違えば「セッションでない」、完了・削除済みは「閉じている」） */
export function closable(session: TopicSession | undefined, guildId: string): "ok" | "not_session" | "closed" {
  if (session === undefined || session.guildId !== guildId) return "not_session";
  return session.state === "done" || session.state === "deleted" ? "closed" : "ok";
}

/**
 * 閉じる: 選んだタスク（draft.tasks の添字）を登録 → 完了にして要約を残し下書きを消す → 完了カテゴリへの移動を列に入れる。
 * DB の更新は await を挟まずに行う（同じ下書きで 2 回登録しない）。登録した件数を返す
 */
function finalizeClose(
  session: TopicSession,
  draft: CloseDraft,
  selected: readonly number[],
  deps: Pick<CloseDeps, "topicSessions" | "tasks" | "channelOps" | "personas" | "history" | "log">,
): number {
  const { topicSessions, tasks, channelOps, log } = deps;
  // 選んだ順ではなく候補の順に登録する
  const chosen = [...new Set(selected)]
    .sort((a, b) => a - b)
    .flatMap((index) => {
      const task = draft.tasks[index];
      return task === undefined ? [] : [task];
    });
  for (const task of chosen) tasks.add({ title: task.title, due: task.due });
  topicSessions.close(session.channelId, draft.summary);
  channelOps.enqueueMove(session.channelId, { kind: "state", guildId: session.guildId, state: "done" });
  log(`/close でセッションを閉じました（guild=${session.guildId}、登録 ${chosen.length} 件）`);
  recordHistory(
    deps.history,
    {
      guildId: session.guildId,
      channelId: session.channelId,
      kind: "divider",
      source: "system",
      persona: deps.personas?.ownerOf(session.channelId) ?? DEFAULT_PERSONA_ID,
      text: closedText(draft.summary, chosen.length),
    },
    log,
  );
  return chosen.length;
}

/**
 * 閉じた後に、そのチャンネルのプロジェクト（あれば）の node_modules を消す（作り直せるもの。disk.ts の removeNodeModules）。
 * 発言と同じキュー（turnQueue、key は channelId）の中で行い、そのチャンネルの新しいターンと重ならないようにする。その時点で完了でなければ（戻っていれば）消さない。
 * プロジェクトの dir を確かめられなければ何も消さない。失敗は log だけで、/close の結果は変えない（パスは出さない）。reject しない。
 * closeSession の finalized・confirmClose の closed の後に、呼び出し側が結果を出してから呼ぶ（キューを待つ間、結果を遅らせない）
 */
export async function removeClosedNodeModules(
  deps: Pick<CloseDeps, "topicSessions" | "projects" | "projectsDir" | "turnQueue" | "log">,
  channelId: string,
): Promise<void> {
  const { topicSessions, projects, projectsDir, turnQueue, log } = deps;
  try {
    await turnQueue.run(
      channelId,
      async () => {
        // キューを待つ間に発言などで進行中に戻っていれば消さない
        if (topicSessions.get(channelId)?.state !== "done") return;
        const project = projects.getByChannel(channelId);
        if (project === undefined) return;
        const removed = await removeNodeModules(projectsDir, project.slug);
        if (removed === undefined) log("プロジェクトのディレクトリを確かめられないため node_modules を消しませんでした");
        else if (removed > 0) log(`node_modules を消しました（${removed} 件）`);
      },
      { session: true },
    );
  } catch {
    log("node_modules を消せませんでした");
  }
}

export type CloseTurnOutcome =
  | { result: "closed" }
  | { result: "failed"; errorMessage: string }
  | { result: "finalized"; summary: string }
  | { result: "confirm"; draft: CloseDraft };

/** 発言のターンと同じキューの中で行う（状態はキュー待ちの間に変わりうるので、ここでも確かめる） */
async function closeTurn(deps: CloseDeps, guildId: string, channelId: string): Promise<CloseTurnOutcome> {
  const { topicSessions, turn } = deps;
  const session = topicSessions.get(channelId);
  if (session === undefined || closable(session, guildId) !== "ok") return { result: "closed" };
  // 前の /close や通常のターンで残った下書きは使わない
  topicSessions.clearCloseDraft(channelId);
  // オーナーの発言ではないので、WebFetch で取得できる URL は無い
  const result = await runChannelTurn(turn, {
    guildId,
    channelId,
    kind: "session",
    prompt: CLOSE_PROMPT,
    allowedUrls: [],
    // 要約のターンでは Bash を使わせない（run の context の印）
    purpose: "close",
  });
  if (!result.ok) return { result: "failed", errorMessage: result.errorMessage };
  const draft = topicSessions.getCloseDraft(channelId) ?? { summary: fallbackSummary(result.text), tasks: [] };
  if (draft.tasks.length > 0) return { result: "confirm", draft };
  finalizeClose(session, draft, [], deps);
  return { result: "finalized", summary: draft.summary };
}

/** /close の要約が走っている（キューで待っている間を含む）チャンネル（プロセス内）。Discord の /close・[閉じる] と Web の /close で共通 */
const closingChannels = new Set<string>();

/** そのチャンネルの /close の要約が走っているか（キューで待っている間を含む） */
export function closeInProgress(channelId: string): boolean {
  return closingChannels.has(channelId);
}

/**
 * /close の流れ: 閉じられるか確かめる（not_session・closed なら onAccepted を呼ばずに返す）→
 * 同じチャンネルの /close の要約が走っていれば（キューで待っている間を含む）要約を始めずに closing（onAccepted を呼ばない）→ onAccepted →
 * 発言のターンと同じキュー（セッションのジョブ）でそのセッションの会話に要約とやることの候補を作らせる →
 * 候補があれば confirm（下書きは DB に残る）、無ければ閉じて finalized。キューを待つ間に閉じられていれば closed、ターンの失敗は failed（log に出す）。
 * closing の印は最初の await の前に付ける（呼び出し側が待たずに呼んでも、戻った時点で closeInProgress が true）。
 * after（Web の確認・結果の投稿などの後始末）を渡せば、印を外す前に outcome で待つ（投げれば closeSession も投げる。印は外す）
 */
export async function closeSession(
  guildId: string,
  channelId: string,
  deps: CloseDeps,
  onAccepted?: () => Promise<void>,
  after?: (outcome: CloseTurnOutcome) => Promise<void>,
): Promise<{ result: "not_session" } | { result: "closing" } | CloseTurnOutcome> {
  const check = closable(deps.topicSessions.get(channelId), guildId);
  if (check === "not_session") return { result: "not_session" };
  if (check === "closed") return { result: "closed" };
  if (closingChannels.has(channelId)) return { result: "closing" };
  closingChannels.add(channelId);
  // 閉じ始めたら、利用枠待ちの自動のやり直しは取り消す（知らせは出さない。#483）
  if (deps.limitRetries?.remove(channelId) === true) deps.log(`/close で利用枠待ちの依頼の自動のやり直しを取り消しました（guild=${guildId}）`);
  try {
    await onAccepted?.();
    // セッションのターンなので、発言のターンと同じく同時実行の枠を 1 つ #inbox 用に残す
    const outcome = await deps.turnQueue.run(channelId, () => closeTurn(deps, guildId, channelId), { session: true });
    if (outcome.result === "failed") deps.log(`/close のターンが失敗しました: ${outcome.errorMessage}`);
    await after?.(outcome);
    return outcome;
  } finally {
    closingChannels.delete(channelId);
  }
}

/**
 * /close の確認の確定: DB の下書きで、選んだ候補（添字・全部・なし）を登録して閉じる。
 * セッションでない・閉じている・下書きが無ければ no_draft（何も変えない）
 */
export function confirmClose(
  guildId: string,
  channelId: string,
  selected: readonly number[] | "all" | "none",
  deps: Pick<CloseDeps, "topicSessions" | "tasks" | "channelOps" | "personas" | "history" | "log">,
): { result: "no_draft" } | { result: "closed"; summary: string; registered: number } {
  const session = deps.topicSessions.get(channelId);
  const draft = deps.topicSessions.getCloseDraft(channelId);
  if (session === undefined || draft === undefined || closable(session, guildId) !== "ok") return { result: "no_draft" };
  const indices = selected === "all" ? draft.tasks.map((_task, index) => index) : selected === "none" ? [] : selected;
  const registered = finalizeClose(session, draft, indices, deps);
  return { result: "closed", summary: draft.summary, registered };
}

// ---- 会話を新しくする（/renew） ----

/** セッションの /renew の結果の文 */
export function sessionReply(outcome: RenewOutcome): string {
  switch (outcome.result) {
    case "renewed":
      return renewedText(outcome.summary, outcome.model);
    case "renewed_fresh":
      return outcome.model === undefined ? RENEWED_FRESH_REPLY : renewedFreshModelText(outcome.model);
    case "no_conversation":
      return outcome.model === undefined ? NO_CONVERSATION_REPLY : modelOnlyText(outcome.model);
    case "not_session":
      return NOT_RENEWABLE_REPLY;
    case "closed":
      return ALREADY_CLOSED_REPLY;
    case "failed":
      return RENEW_FAILURE_REPLY;
  }
}

/** #inbox・#tasks・#<NAME> の /renew（rotateNow）の結果の文 */
export function rotateReply(result: RotateNowResult): string {
  switch (result) {
    case "rotated":
      return ROTATED_NOTICE;
    case "rotated_fresh":
      return ROTATED_NOTICE_FRESH;
    case "no_conversation":
      return NO_CONVERSATION_REPLY;
    case "not_set_up":
      return RENEW_NOT_SET_UP_REPLY;
    case "failed":
      return RENEW_FAILURE_REPLY;
  }
}

/**
 * 会話を要約して新しい SDK セッションに切り替える。#inbox・#tasks と足した人格の #<NAME>（/setup 済みのサーバーの DB のもの。#<NAME> は設定にある人格のものだけ）
 * では日次の切り替えと同じ処理（rotateNow）、セッションのチャンネルでは session-renew.ts。
 * どれでもない・セッションが閉じていれば onAccepted を呼ばずに not_renewable・closed を返す。それ以外は onAccepted の後に行い、結果の文を done で返す
 * （区切りの history の行は rotateNow・renewSession が書く）。
 * model（完全な ID。`/renew model:`・Web の［モデルを変える］。docs/plan/models.md §5）を渡すと、#inbox・#tasks・#<NAME> は model_entry、
 * 足した人格の話題は model_persona、今と同じモデルなら model_same、実行中・順番待ちのターンが在れば busy で、onAccepted を呼ばずに断る（どれも何も変えない）
 */
export async function renewChannel(
  guildId: string,
  channelId: string,
  deps: Pick<
    RenewDeps,
    "guildSettings" | "inboxRotator" | "personas" | "topicSessions" | "turnQueue" | "turn" | "history" | "limitRetries" | "runningTurns" | "log"
  >,
  onAccepted?: () => Promise<void>,
  model?: string,
): Promise<
  | { result: "not_renewable" }
  | { result: "closed" }
  | { result: "model_entry" }
  | { result: "model_persona" }
  | { result: "model_same" }
  | { result: "busy" }
  | { result: "done"; text: string }
> {
  const { guildSettings, topicSessions, inboxRotator } = deps;
  // #inbox・#tasks は /setup 済みのサーバーの DB のものだけ（/setup 前の env の #inbox は対象外）
  const settings = guildSettings.get(guildId);
  let channelKind: SummaryChannelKind | undefined;
  let persona = DEFAULT_PERSONA_ID;
  if (settings?.inboxChannelId === channelId) channelKind = "inbox";
  else if (settings?.tasksChannelId === channelId) channelKind = "tasks";
  else if (settings !== undefined && deps.personas !== undefined) {
    // 足した人格の #<NAME>: 持ち主がその人格のまま（設定から外していない）ときだけ
    const entry = guildSettings.entryChannel(channelId);
    if (
      entry !== undefined &&
      entry.guildId === guildId &&
      entry.kind === "inbox" &&
      entry.persona !== DEFAULT_PERSONA_ID &&
      deps.personas.ownerOf(channelId) === entry.persona
    ) {
      channelKind = "inbox";
      persona = entry.persona;
    }
  }
  // 受け付けたら、利用枠待ちの自動のやり直しは取り消す（日ごとの切り替えでは取り消さない。知らせは出さない。#483）
  const cancelLimitRetry = (): void => {
    if (deps.limitRetries?.remove(channelId) === true) deps.log(`/renew で利用枠待ちの依頼の自動のやり直しを取り消しました（guild=${guildId}）`);
  };
  if (channelKind !== undefined) {
    if (model !== undefined) return { result: "model_entry" };
    cancelLimitRetry();
    await onAccepted?.();
    const result = await inboxRotator.rotateNow(guildId, channelKind, persona);
    return { result: "done", text: rotateReply(result) };
  }

  const session = topicSessions.get(channelId);
  if (session === undefined || session.guildId !== guildId) return { result: "not_renewable" };
  if (session.state === "done" || session.state === "deleted") return { result: "closed" };
  if (model !== undefined) {
    // 人格の話題は runner が context.model を人格のモデルより先に使うので、モデルを付けない（docs/plan/models.md の PR-2 の (c)）
    if (turnPersonaOf(deps.turn, channelId).id !== DEFAULT_PERSONA_ID) return { result: "model_persona" };
    if (topicSessions.modelOf?.(channelId) === model) return { result: "model_same" };
    if (deps.runningTurns?.().some((running) => running.channelId === channelId) === true || deps.turnQueue.has?.(channelId) === true) {
      return { result: "busy" };
    }
  }
  cancelLimitRetry();
  // 要約のターンは 3 秒を超えるので、呼び出し側はここで保留する
  await onAccepted?.();
  const outcome = await renewSession(deps, guildId, channelId, model);
  return { result: "done", text: sessionReply(outcome) };
}
