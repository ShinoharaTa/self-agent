// 予期しない例外で落ちるときの受け口と、落ちて起き直したときの知らせ（#547）。
// uncaughtException・unhandledRejection を受けたら console に 1 行出し、<dataDir>/crashed に理由と時刻の印を書き、片付けを短い上限で待ってから exit 1 する
// （握って続けない。起き直すのは systemd の Restart=on-failure）。起動時に印が在れば読み、#system に「起き直しました」を出してから消す
// （出す前に止まった起動では印が残り、次の起動でまた知らせる）。
// 手での再起動（シグナルでの停止）では印を書かないので、知らせも出ない
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** 片付けを待つ上限の既定（ミリ秒） */
export const CRASH_CLEANUP_TIMEOUT_MS = 5000;

/** 理由の要約の最大の文字数 */
const REASON_MAX_CHARS = 120;

export type CrashKind = "uncaughtException" | "unhandledRejection";

/** 印のファイルの中身。reason は理由の短い要約、at は時刻（ISO 8601） */
export type CrashMark = { reason: string; at: string };

export function crashMarkPath(dataDir: string): string {
  return join(dataDir, "crashed");
}

/** 種類と、例外の名前・message の 1 行目を 1 行にまとめる（長ければ切る） */
export function crashReason(kind: CrashKind, error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error;
  const message = (error instanceof Error ? error.message : String(error)).split("\n")[0]!.trim();
  const text = message === "" ? `${kind}: ${name}` : `${kind}: ${name}: ${message}`;
  return text.length > REASON_MAX_CHARS ? `${text.slice(0, REASON_MAX_CHARS - 1)}…` : text;
}

/** 印の時刻を timeZone の「M/D HH:MM」にする。読めなければ undefined */
export function crashTime(at: string, timeZone: string): string | undefined {
  const date = new Date(at);
  if (at === "" || Number.isNaN(date.getTime())) return undefined;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("month")}/${part("day")} ${part("hour")}:${part("minute")}`;
}

/** 起き直したときの #system への知らせの本文（時刻が読めなければ時刻を省く） */
export function restartNotice(mark: CrashMark, timeZone: string): string {
  const time = crashTime(mark.at, timeZone);
  return `起き直しました（前回の終了: ${time === undefined ? "" : `${time} `}${mark.reason}）`;
}

/** 印を書く。投げる（呼び出し側が受ける） */
export function writeCrashMark(dataDir: string, mark: CrashMark): void {
  writeFileSync(crashMarkPath(dataDir), `${JSON.stringify(mark)}\n`, { mode: 0o600 });
}

/** 印が在れば中身を返す（消さない）。無ければ undefined。中身が読めない（壊れている）ときは理由を「不明」として返す。ENOENT 以外の読めないは投げる */
export function readCrashMark(dataDir: string): CrashMark | undefined {
  const path = crashMarkPath(dataDir);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null) {
      const { reason, at } = parsed as Record<string, unknown>;
      if (typeof reason === "string" && reason !== "" && typeof at === "string") return { reason, at };
    }
  } catch {
    // 壊れた印は理由を不明として扱う
  }
  return { reason: "不明", at: "" };
}

/** 印を消す（無くてもよい）。消せなければ投げる */
export function removeCrashMark(dataDir: string): void {
  rmSync(crashMarkPath(dataDir), { force: true });
}

/** console にだけ出す詳細（stack。無ければ String(error)） */
export function crashDetail(error: unknown): string {
  return error instanceof Error && typeof error.stack === "string" && error.stack !== "" ? error.stack : String(error);
}

export type CrashHandlerDeps = {
  dataDir: string;
  /** 片付け（Discord との切断・DB を閉じるなど）。まだ用意できていなければ undefined を返す */
  cleanup: () => (() => Promise<void> | void) | undefined;
  log: (message: string) => void;
  exit: (code: number) => void;
  now: () => Date;
  /** 既定 CRASH_CLEANUP_TIMEOUT_MS */
  timeoutMs?: number;
};

/**
 * 受け取った例外で終わる。1 行と詳細（stack）を log に出し、印を書き、片付けを timeoutMs まで待ってから exit(1)。
 * 終わる途中に来た 2 つ目以降は log に 1 行出すだけ（1 つ目の終わり方のまま）
 */
export function createCrashHandler(deps: CrashHandlerDeps): (kind: CrashKind, error: unknown) => Promise<void> {
  const { dataDir, cleanup, log, exit, now } = deps;
  const timeoutMs = deps.timeoutMs ?? CRASH_CLEANUP_TIMEOUT_MS;
  let handling = false;
  return async (kind, error) => {
    const reason = crashReason(kind, error);
    if (handling) {
      log(`終了の途中に予期しない例外を受けました（${reason}）`);
      return;
    }
    handling = true;
    log(`予期しない例外のため終了します（${reason}）`);
    log(crashDetail(error));
    try {
      writeCrashMark(dataDir, { reason, at: now().toISOString() });
    } catch (markError) {
      log(`終了の印を書けませんでした: ${markError instanceof Error ? markError.message : String(markError)}`);
    }
    const run = cleanup();
    if (run !== undefined) {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<"timeout">((resolve) => {
        timer = setTimeout(() => resolve("timeout"), timeoutMs);
      });
      try {
        const result = await Promise.race([Promise.resolve().then(run).then(() => "done" as const), timeout]);
        if (result === "timeout") log(`片付けが ${timeoutMs / 1000} 秒で終わらなかったため、待たずに終了します`);
      } catch (cleanupError) {
        log(`片付けに失敗しました: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`);
      } finally {
        clearTimeout(timer);
      }
    }
    exit(1);
  };
}

/** process に uncaughtException・unhandledRejection の受け口を付ける */
export function installCrashHandlers(deps: CrashHandlerDeps): void {
  const handle = createCrashHandler(deps);
  process.on("uncaughtException", (error) => void handle("uncaughtException", error));
  process.on("unhandledRejection", (reason) => void handle("unhandledRejection", reason));
}
