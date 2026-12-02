// 新しい入口の会話の上の 1 段の形（docs/plan/web-ui-home.md §3.1・§3.4・§4.6 の N5）: 描く物の表を作る純粋な関数だけ（描くのは n-conv.js の Strip）。
// 並びは n-calc.js の pinStrip（右腕 → 留めた順 → 開いている話題が留めていない物なら最後に仮の 1 つ。上限はサーバーが持つ）。
// 印と状態の語は話題のタブ（n-topic.js の stateOf・handRow）と同じ: 番・止まった番・動いている・順番待ち・利用枠待ち（#483）・未読・済み・待機。右腕は印の在る時だけ（待機の輪は出さない）
import { pinStrip } from "./n-calc.js";
import { handRow, stateOf } from "./n-topic.js";

/** 印だけで語の無い状態の、読み上げの語 */
const MARK_WORD = Object.freeze({ unread: "未読", done: "済み", idle: "待機" });

const str = (value) => (typeof value === "string" ? value : "");

/**
 * 1 段の描く物の表。topics・seen はデータ層の同じ名前の物、running は実行中のターン（右腕の動いているに使う）、
 * open は開いている会話のチャンネル（ch: を付けない。null = 右腕）、title は開いている会話の題（開いている札が一覧に無い時の名前）、zone は利用枠待ちの時刻の字のため。
 * 返す: 項目 { key, id: チャンネル, kind: "hand"|"pin"|"temp", title, mark, label: 読み上げの字, current } の配列（右腕も留めた話題も無ければ空）
 */
export function stripView({ topics, seen, running, open, title, zone }) {
  const openId = typeof open === "string" && open !== "" ? "ch:" + open : null;
  const items = pinStrip({ topics, seen: seen || {} }, openId);
  const ids = Array.isArray(running) ? running.map((r) => (r && typeof r === "object" ? r.channelId : null)).filter((x) => typeof x === "string") : [];
  const out = [];
  for (const it of items) {
    if (typeof it.id !== "string" || !it.id.startsWith("ch:")) continue;
    const id = it.id.slice(3);
    const current = openId === null ? it.kind === "hand" : it.id === openId;
    if (it.kind === "hand") {
      const r = handRow(topics, { running: ids, seen: seen || {}, current: null, zone });
      const name = str(it.src && it.src.title) || "右腕";
      out.push({ key: it.key, id, kind: "hand", title: name, mark: r.none ? "idle" : r.mark, label: name + " · " + (r.none ? "右腕" : r.sub), current });
      continue;
    }
    const t = it.src && typeof it.src === "object" ? it.src : null;
    const s = t ? stateOf(t, seen || {}, zone) : { mark: "idle", word: null };
    // 一覧に無い札の題は、開いている会話なら会話の題、ほかは「会話」（今の殻の pins.js の titleOf と同じ順）
    const name = (t && str(t.title)) || (current ? str(title) : "") || "会話";
    out.push({ key: it.key, id, kind: it.kind, title: name, mark: s.mark, label: name + " · " + (s.word || MARK_WORD[s.mark] || "待機"), current });
  }
  return out;
}
