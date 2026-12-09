// セッションのチャンネルの /renew。会話を要約して SDK セッションを捨て、次の発言から新しい SDK セッションで続ける
// （長くなった会話や、前の返事の癖を引きずらずに続けたいときに使う。システムプロンプトの変更は snapshot: false で次のターンから届く）。
// 要約はツールを足さず、要約を頼むターンの返答本文を使う（#inbox・#tasks の切り替えと同じ）。セッションの状態とカテゴリは変えない
import { labelOf } from "../agent/models.ts";
import { type HistoryStore, recordHistory } from "../store/history.ts";
import { RENEW_SUMMARY_MAX_LENGTH, type TopicSessionStore } from "../store/topic-sessions.ts";
import type { KeyedSerialQueue } from "./queue.ts";
import { clip, EMPTY_SUMMARY } from "./summary.ts";
import type { RunContext } from "../agent/runner.ts";
import {
  PROJECT_NEEDS_CC_ERROR,
  recordTurnUsage,
  RESUME_FAILURE_PATTERN,
  resumeSeed,
  type TurnDeps,
  turnPersonaOf,
} from "./turn.ts";

export const RENEWED_FRESH_REPLY = "前の会話の記録が見つからないため、要約せずに新しくしました。次の発言から新しい会話で続けます";

/** セッションの会話を新しくした返信（要約を添える）。model（完全な ID）は `/renew model:` で変えたモデル（1 行目に足す） */
export function renewedText(summary: string, model?: string): string {
  const head = model === undefined ? "会話を新しくしました" : `モデルを ${labelOf(model)} に変えて、会話を新しくしました`;
  return `${head}。次の発言から新しい会話で続けます。\n\n**要約**\n${summary}`;
}

/** `/renew model:` で、会話の記録が無く要約せずに新しくした返信 */
export function renewedFreshModelText(model: string): string {
  return `${RENEWED_FRESH_REPLY}\nモデルは ${labelOf(model)} にしました`;
}

/** `/renew model:` で、まだ会話が無かった（要約せずにモデルだけ変えた）返信。区切りの行も同じ文 */
export function modelOnlyText(model: string): string {
  return `モデルを ${labelOf(model)} に変えました。次の発言から新しい会話で始まります`;
}

/** /renew の要約を頼むターンの prompt。静的に保つ（日時ヘッダも付けない。字数は要約を切り詰める上限と揃える） */
export const RENEW_PROMPT =
  `会話を新しくするので、続きに必要なこと（目的・決めたこと・やり残し・約束・作っているものの URL）だけを ${RENEW_SUMMARY_MAX_LENGTH} 字以内の箇条書きで返答してください。SPEC.md があれば、その中身は書き写さず、SPEC.md があることだけ書いてください。ツールは使わないでください。`;

/** 新しくした後の最初のターンの prompt の先頭に付ける seed の見出し（システムプロンプトでこの文を説明している） */
export const RENEWED_SEED_HEADER = "会話を新しくしました。前の会話の要約:";

export type SessionRenewDeps = {
  /** projectDirOf があれば、プロジェクトのセッションの要約のターンを projectRunner で動かす（会話の記録の場所を合わせる。docs/plan/unify.md） */
  topicSessions: Pick<TopicSessionStore, "get" | "setRenewed"> & Partial<Pick<TopicSessionStore, "projectDirOf" | "modelOf" | "setModel">>;
  /** 発言のターンと同じキュー（key は channelId）。要約のターンが発言のターンと重ならないようにする */
  turnQueue: Pick<KeyedSerialQueue, "run"> & Partial<Pick<KeyedSerialQueue, "has">>;
  /** 要約のターンの runner（チャンネルの持ち主の人格のもの）と、SDK セッション・seed・usage */
  turn: Pick<TurnDeps, "runner" | "projectRunner" | "personas" | "sessions" | "seeds" | "usage" | "log" | "takeover">;
  /** Web UI のためのターンの記録（Web UI が有効なときだけ渡す）。新しくしたら区切りの行を書く。無ければ書かない */
  history?: Pick<HistoryStore, "add">;
  log: (message: string) => void;
};

/**
 * /renew の結果。not_session・closed はキュー待ちの間に変わった、no_conversation は SDK セッションが無く何も変えなかった、
 * renewed は要約して新しくした、renewed_fresh は会話の記録が無く要約せずに新しくした、failed は何も変えなかった。
 * model は `/renew model:` で変えたモデル（完全な ID。no_conversation でも変える。failed では変えないので付かない）
 */
export type RenewOutcome =
  | { result: "not_session" }
  | { result: "closed" }
  | { result: "no_conversation"; model?: string }
  | { result: "renewed"; summary: string; model?: string }
  | { result: "renewed_fresh"; model?: string }
  | { result: "failed"; errorMessage: string };

/** 新しくした後の最初のターンに付ける seed */
export function renewedSeed(summary: string): string {
  return `${RENEWED_SEED_HEADER}\n${summary}`;
}

/**
 * 発言のターンと同じキューの中で（セッションのジョブとして）行う。状態はキュー待ちの間に変わりうるので、キューの中で確かめる。
 * 要約のターンは resume だけで、resume 失敗からの復旧はしない（runChannelTurn は使わず、usage の記録と SDK が記録した session_id の保存だけ同じように行う）。
 * context は渡さない（session_report・session_open は not_available になる）。WebFetch に許す URL も渡さない。
 * プロジェクトのセッションだけは projectRunner で、context（purpose renew・projectDir・permissionMode）を渡す（許可の橋がツールを全部拒否する）。
 * projectRunner が無ければ run せずに failed（PROJECT_NEEDS_CC_ERROR）
 * - 成功: 要約（返答本文の前後の空白を除いた先頭 RENEW_SUMMARY_MAX_LENGTH 字）を保存 → SDK セッションを捨てる → seed を入れる。
 *   返答本文が空なら要約は保存せず（前の /renew の要約を残す）、seed は題名にし、返信には「（要約なし）」を出す
 * - 会話の記録が無い（RESUME_FAILURE_PATTERN）: 要約は作らずに SDK セッションを捨て、resume 失敗の復旧と同じ seed を入れる
 * - それ以外の失敗: 何も変えない
 * newModel（完全な ID。`/renew model:`。docs/plan/models.md §5）を渡すと、要約は今のモデルで走らせ、新しくした後（renewed・renewed_fresh）に
 * sessions.model を書き換える。SDK セッションがまだ無い（no_conversation）ときは要約せずにモデルだけ変え、区切りの行を書く。失敗したら変えない。
 * 検査（セッションのチャンネルか・人格・実行中）は呼び出し側（session-ops.ts の renewChannel）
 */
export async function renewSession(deps: SessionRenewDeps, guildId: string, channelId: string, newModel?: string): Promise<RenewOutcome> {
  return deps.turnQueue.run(channelId, () => renewTurn(deps, guildId, channelId, newModel), { session: true });
}

async function renewTurn(deps: SessionRenewDeps, guildId: string, channelId: string, newModel: string | undefined): Promise<RenewOutcome> {
  const { topicSessions, turn, log } = deps;
  const { sessions, seeds } = turn;
  const session = topicSessions.get(channelId);
  if (session === undefined || session.guildId !== guildId) return { result: "not_session" };
  if (session.state === "done" || session.state === "deleted") return { result: "closed" };
  /** 新しくした後にモデルを変える（渡されていなければ何もしない）。結果に付ける値 */
  const switchModel = (): { model?: string } => {
    if (newModel === undefined) return {};
    if (topicSessions.setModel === undefined) throw new Error("/renew model: に setModel がありません");
    topicSessions.setModel(channelId, newModel);
    log(`/renew でセッションのモデルを変えました（guild=${guildId}）`);
    return { model: newModel };
  };
  const sessionId = sessions.get(channelId);
  if (sessionId === undefined) {
    if (newModel === undefined) return { result: "no_conversation" };
    const changed = switchModel();
    recordDivider(deps, guildId, channelId, turnPersonaOf(turn, channelId).id, modelOnlyText(newModel));
    return { result: "no_conversation", ...changed };
  }

  // オーナーの発言ではないので、WebFetch で取得できる URL は無い。ターンはチャンネルの持ち主の人格で動かす
  const persona = turnPersonaOf(turn, channelId);
  const project = topicSessions.projectDirOf?.(channelId);
  if (project !== undefined && turn.projectRunner === undefined) return { result: "failed", errorMessage: PROJECT_NEEDS_CC_ERROR };
  // 要約のターンも話題のモデルで動かす（会話の途中でモデルを変えない）。軽いモードは context を渡さないので RunInput.model で渡す
  const model = topicSessions.modelOf?.(channelId);
  const context: RunContext | undefined =
    project === undefined
      ? undefined
      : {
          guildId,
          channelId,
          kind: "session",
          purpose: "renew",
          projectDir: project.projectDir,
          permissionMode: project.permissionMode,
          ...(model === undefined ? {} : { model }),
        };
  const runner = project !== undefined && turn.projectRunner !== undefined ? turn.projectRunner : persona.runner;
  const result = await runner.run({
    prompt: RENEW_PROMPT,
    sessionId,
    context,
    allowedUrls: [],
    ...(project !== undefined || model === undefined ? {} : { model }),
  });
  recordTurnUsage(turn, channelId, "session-renew", result, persona);

  if (result.ok) {
    const text = result.text.trim();
    const summary = text === "" ? undefined : clip(text, RENEW_SUMMARY_MAX_LENGTH);
    if (summary !== undefined) topicSessions.setRenewed(channelId, summary);
    sessions.delete(channelId);
    seeds.set(channelId, renewedSeed(summary ?? `題名: ${session.title}`));
    log(`/renew でセッションの会話を新しくしました（guild=${guildId}）`);
    const changed = switchModel();
    // 区切りの行は返信の 1 行目と要約
    const shown = summary ?? EMPTY_SUMMARY;
    const headline = renewedText(shown, changed.model).split("\n")[0] ?? "";
    recordDivider(deps, guildId, channelId, persona.id, `${headline}\n${shown}`);
    return { result: "renewed", summary: shown, ...changed };
  }

  if (RESUME_FAILURE_PATTERN.test(result.errorMessage)) {
    // 会話の記録が既に無いので要約は作れない。resume 失敗の復旧と同じ seed（前の /renew の要約 → /close の要約 → 題名）にする
    // 取り込んだ会話なら捨てる前に知らせる（turn.ts と同じく、投げても続ける。docs/plan/takeover.md §3.6.3）
    try {
      turn.takeover?.resumeDropped(channelId, sessionId);
    } catch (error) {
      log(`取り込みの resumeDropped で例外（${error instanceof Error ? error.name : "unknown"}）が出たため、飛ばして続けます`);
    }
    sessions.delete(channelId);
    const seed = resumeSeed(session, undefined, "inbox");
    if (seed !== undefined) seeds.set(channelId, seed);
    // 実機の文言の確認のため、元のエラー文も出す
    log(
      `/renew でセッションの会話の記録が見つからないため、要約せずに新しくしました（guild=${guildId}）: ${result.errorMessage}`,
    );
    const changed = switchModel();
    recordDivider(deps, guildId, channelId, persona.id, changed.model === undefined ? RENEWED_FRESH_REPLY : renewedFreshModelText(changed.model));
    return { result: "renewed_fresh", ...changed };
  }

  // 途中まで記録された会話は次の発言で続ける（同じ SDK セッションなら置き換えない）
  if (result.sessionRecorded && result.sessionId !== undefined && result.sessionId !== sessions.get(channelId)) {
    sessions.set(channelId, result.sessionId);
  }
  log(`/renew の要約に失敗しました（guild=${guildId}）: ${result.errorMessage}`);
  return { result: "failed", errorMessage: result.errorMessage };
}

/** 会話を新しくした区切りの行を history に書く（無ければ何もしない。失敗は log だけ） */
function recordDivider(deps: SessionRenewDeps, guildId: string, channelId: string, persona: string, text: string): void {
  recordHistory(deps.history, { guildId, channelId, kind: "divider", source: "system", persona, text }, deps.log);
}
