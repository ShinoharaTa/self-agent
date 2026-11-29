// 新しい入口の状態の帯（docs/plan/web-ui-home.md §4.5 の N0b）。上に細い帯を 1 本だけ出す。字の決め方（bandOf）は純粋。
// 字は今の殻の言葉に揃えた（api.js・shell.js）。1 文なので句点なし。再読み込みは頼まない（データ層が 3 秒ごとに確かめ、戻れば帯が消える）
import { html } from "./c-lib.js";

/** つながらない状態がこの長さ続いたら帯を出す（ms）。データ層は 1 回落ちるだけで offline にし、次の成功で戻すので、待たずに出すと帯がぱたぱたする */
export const BAND_HOLD_MS = 5000;

/** 既定の Bot（isDefault の先頭。無ければゲストでない先頭）。読めていない・Bot が無ければ null */
function defaultBot(status) {
  const bots = status && Array.isArray(status.bots) ? status.bots.filter((b) => b && typeof b === "object") : [];
  return bots.find((b) => b.isDefault === true) || bots.find((b) => b.guest !== true) || null;
}

/**
 * 帯に出す字か null。conn はデータ層のつながり（ok・offline・restarting・auth）、status は /api/status の中身、
 * offlineMs は conn が offline になってからの長さ（入口が数える。offline でなければ 0）。上から順に当たった物
 */
export function bandOf(o) {
  const { conn, status, offlineMs } = o || {};
  if (conn === "auth") return null;
  if (conn === "restarting") return "再起動中です";
  if (conn === "offline" && typeof offlineMs === "number" && offlineMs >= BAND_HOLD_MS) return "サーバーにつながりません";
  const bot = defaultBot(status);
  if (bot && bot.connected === false) return "Discord につながっていません";
  return null;
}

/** 帯（text が無ければ描かない）。出入りの動きは付けない */
export function Band({ text }) {
  if (typeof text !== "string" || text === "") return null;
  return html`<div class="n-band" role="status">${text}</div>`;
}
