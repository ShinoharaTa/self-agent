// CSS・JS の見張りの道具（新しい入口 n-* の検査が使う。docs/plan/web-ui-home.md §4.5）。
// test/web-components.test.ts の同じ名前の物の写し（頭に export を付けただけ。元の検査は触らない）。
// 元と同じ字である事は test/web-next.test.ts が見張る。元を直したら、ここも写し直す

export const FINE = "(hover: hover) and (pointer: fine)";

export type CssRule = { at: string[]; selectors: string[]; body: string; keyframe: boolean };

export const stripCssComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "");

export const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

/** 入れ子の規則のセレクタ（& を親に置き換える。& が無ければ親の子孫） */
export const nestSelectors = (parents: string[], own: string[]): string[] =>
  parents.length === 0 ? own : parents.flatMap((p) => own.map((o) => (o.includes("&") ? o.replaceAll("&", p) : `${p} ${o}`)));

/**
 * コメントを消し、波括弧をたどって規則を返す。at は外側の at-rule の並び、body はその規則の宣言だけ（入れ子の規則は別の項目）。
 * 入れ子の規則（&:hover など）のセレクタは親と組み合わせる。@keyframes の中の規則は keyframe: true（セレクタの決まりは見ない）
 */
export function parseCss(text: string): CssRule[] {
  const src = stripCssComments(text);
  const rules: CssRule[] = [];
  type Frame = { at?: string; selectors?: string[]; keyframe: boolean; body: string };
  const stack: Frame[] = [];
  const top = (): Frame | undefined => stack[stack.length - 1];
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (ch === "{") {
      const prelude = squash(src.slice(start, i));
      start = i + 1;
      const inKeyframes = stack.some((f) => f.keyframe);
      if (prelude.startsWith("@")) {
        stack.push({ at: prelude, keyframe: inKeyframes || prelude.startsWith("@keyframes"), body: "" });
      } else {
        const own = prelude.split(",").map((sel) => sel.trim());
        const parent = [...stack].reverse().find((f) => f.selectors !== undefined);
        stack.push({ selectors: nestSelectors(parent?.selectors ?? [], own), keyframe: inKeyframes, body: "" });
      }
    } else if (ch === ";") {
      const frame = top();
      if (frame?.selectors !== undefined) frame.body += src.slice(start, i + 1);
      start = i + 1;
    } else if (ch === "}") {
      const frame = stack.pop();
      if (frame?.selectors !== undefined) {
        frame.body += src.slice(start, i);
        rules.push({ at: stack.flatMap((f) => (f.at === undefined ? [] : [f.at])), selectors: frame.selectors, body: squash(frame.body), keyframe: frame.keyframe });
      }
      start = i + 1;
    }
  }
  if (stack.length > 0) throw new Error("閉じていない波括弧");
  return rules;
}

/** var(--x) の名前 */
export const varsIn = (text: string): string[] => [...text.matchAll(/var\(\s*(--[a-z0-9-]+)/g)].map((m) => m[1] ?? "");

/** セレクタに出るクラスの名前（全部） */
export const classesInSelector = (selector: string): string[] => [...selector.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map((m) => m[1] ?? "");

export const COLOR_VALUE = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark)\(|(?<![-\w])(?:white|black)(?![-\w])/i;

/** 単位付きの数（負の数・大文字の単位も） */
export const UNIT_NUMBER = /(?<![\w.])-?(\d*\.?\d+)(px|rem|em|ms|s)\b/gi;

/** WCAG の相対輝度（#rrggbb） */
export function luminance(hex: string): number {
  const ch = (i: number): number => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(0) + 0.7152 * ch(1) + 0.0722 * ch(2);
}

export const contrast = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

/** JS のコメントを消す（文字列の中の // と htm の閉じ <//> は残す。部品の JS の書き方に合わせた最小のもの） */
export const stripJsComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\<])\/\/.*$/gm, "$1");

/** JS が書くクラスの名前（class="…"・class='…'・class = "…" と class: "…"） */
export const classesInJs = (text: string): string[] =>
  [...text.matchAll(/\bclass\s*[=:]\s*(["'])(.*?)\1/g)].flatMap((m) => (m[2] ?? "").split(/\s+/).filter((s) => s !== ""));

/** import の先（二重・単引用符）と動的な import の有無 */
export const importsOf = (text: string): { from: string[]; dynamic: boolean } => ({
  from: [...text.matchAll(/\bfrom\s*(["'])([^"']+)\1/g)].map((m) => m[2] ?? ""),
  dynamic: /\bimport\s*\(/.test(stripJsComments(text)),
});
