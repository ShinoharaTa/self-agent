// 新しい入口の明るさと色の組（docs/plan/web-ui-home.md §4.5 の N0b）。選べる物の表と、保存した字を読む決まり・根に付ける属性。純粋。
// 保存する字は id そのもの（端末ごと。サーバーには置かない）。n-boot.js は classic script でここを読めないので、同じ答えになる事を test/web-n-shell.test.ts が揃える

/** 覚える鍵（明るさは今の殻と同じ鍵と値） */
export const THEME_KEY = "self-agent-web:theme";
export const COLOR_KEY = "self-agent-web:color";

/** 明るさ（設定の並び） */
export const THEMES = Object.freeze([
  Object.freeze({ id: "system", label: "OS に合わせる" }),
  Object.freeze({ id: "light", label: "ライト" }),
  Object.freeze({ id: "dark", label: "ダーク" }),
]);

/** 色の組（設定の並び。藍が既定） */
export const COLORS = Object.freeze([
  Object.freeze({ id: "ai", label: "藍" }),
  Object.freeze({ id: "wakatake", label: "若竹" }),
  Object.freeze({ id: "kaki", label: "柿" }),
  Object.freeze({ id: "nezumi", label: "鼠" }),
]);

/** 保存した字の明るさ（知らない字は OS に合わせる） */
export function themeOf(v) {
  return THEMES.some((t) => t.id === v) ? v : "system";
}

/** 保存した字の色の組（知らない字は藍） */
export function colorOf(v) {
  return COLORS.some((c) => c.id === v) ? v : "ai";
}

/** 根に付ける data-theme・data-color の値（null = 外す。OS に合わせる・藍は属性を付けない） */
export function rootAttrs(pref) {
  const t = themeOf(pref ? pref.theme : null);
  const c = colorOf(pref ? pref.color : null);
  return { theme: t === "system" ? null : t, color: c === "ai" ? null : c };
}
