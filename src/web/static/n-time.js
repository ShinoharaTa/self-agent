// 新しい入口の時刻の字（docs/plan/web-ui-home.md §4.6 の N1a-3）。今の画面の ui.js の zoned・hm・dateOf と同じ決まり:
// 表示のタイムゾーンは /api/status の timeZone（呼ぶ側が zone で渡す）。空・文字列でない・無効な名前ならブラウザの既定。時刻として読めなければ null（字を返す口は ""）。
// 純粋な関数だけ。今の時刻は読まない（同じ日かを見る今は、呼ぶ側が now で渡す）。使うのは Intl.DateTimeFormat だけ。import は無い

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const OPTIONS = { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", hourCycle: "h23" };

/** タイムゾーンの名前 → 整形する物。その名前で最初に呼ばれた時に作って使い回す（無効な名前は、ブラウザの既定で作った物をその名前で覚える） */
const formatters = new Map();

function formatter(zone) {
  const key = typeof zone === "string" ? zone : "";
  let f = formatters.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat("en-US", key ? { ...OPTIONS, timeZone: key } : OPTIONS);
    } catch {
      f = new Intl.DateTimeFormat("en-US", OPTIONS);
    }
    formatters.set(key, f);
  }
  return f;
}

/** Date・ISO の文字列・ミリ秒の数 → Date。読めなければ（ほかの型・無効な時刻）null */
function timeOf(at) {
  const d = at instanceof Date ? at : typeof at === "string" || typeof at === "number" ? new Date(at) : null;
  return d !== null && !Number.isNaN(d.getTime()) ? d : null;
}

const pad2 = (n) => String(n).padStart(2, "0");

/** 表示のタイムゾーンでの { year, month, day, hour, minute, weekday（0 が日曜）, date: "YYYY-MM-DD" }。読めなければ null */
export function zoned(at, zone) {
  const d = timeOf(at);
  if (d === null) return null;
  const p = {};
  for (const part of formatter(zone).formatToParts(d)) p[part.type] = part.value;
  const year = Number(p.year);
  const month = Number(p.month);
  const day = Number(p.day);
  // 曜日はその日付の暦から（2 桁の年を 1900 年代にしない書き方）
  const cal = new Date(0);
  cal.setUTCFullYear(year, month - 1, day);
  return {
    year,
    month,
    day,
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    weekday: cal.getUTCDay(),
    date: `${year}-${pad2(month)}-${pad2(day)}`,
  };
}

/** "HH:MM"。読めなければ "" */
export function hm(at, zone) {
  const z = zoned(at, zone);
  return z ? `${pad2(z.hour)}:${pad2(z.minute)}` : "";
}

/** "11/29(日)"。読めなければ "" */
export function dayText(at, zone) {
  const z = zoned(at, zone);
  return z ? `${z.month}/${z.day}(${WEEKDAYS[z.weekday]})` : "";
}

/** at と now が表示のタイムゾーンで同じ日なら "HH:MM"、違えば（now が読めない時も）"11/27(金) 14:05"。at が読めなければ "" */
export function stamp(at, now, zone) {
  const z = zoned(at, zone);
  if (!z) return "";
  const n = zoned(now, zone);
  const time = `${pad2(z.hour)}:${pad2(z.minute)}`;
  return n && n.date === z.date ? time : `${z.month}/${z.day}(${WEEKDAYS[z.weekday]}) ${time}`;
}
