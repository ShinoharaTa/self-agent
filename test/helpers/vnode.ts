// 部品の描き出しを木にして見る道具（新しい入口 n-* の検査が使う。docs/plan/web-ui-home.md §4.5 の N0b）。
// test/web-components.test.ts の同じ名前の物の写し（頭に export を付けただけ。元の検査は触らない）。
// 元と同じ字である事は test/web-next.test.ts が見張る。元を直したら、ここも写し直す
import assert from "node:assert/strict";

export type VNode = { type: unknown; props: Record<string, unknown> };
export type El = { type: string; props: Record<string, unknown>; children: Tree[] };
export type Tree = El | string;
export type Fn = (props: Record<string, unknown>) => unknown;

/** 関数の vnode をその関数で開き、要素の木にする（null・false・undefined は落とす） */
export function expand(node: unknown): Tree[] {
  if (node === null || node === undefined || node === false || node === true) return [];
  if (Array.isArray(node)) return node.flatMap(expand);
  if (typeof node === "string" || typeof node === "number") return [String(node)];
  const v = node as VNode;
  if (typeof v.type === "function") return expand((v.type as Fn)(v.props));
  return [{ type: v.type as string, props: v.props, children: expand(v.props.children) }];
}

export const one = (node: unknown): El => {
  const tree = expand(node);
  assert.equal(tree.length, 1);
  return tree[0] as El;
};

/** class が cls の要素を全部（木の順） */
export function find(tree: Tree | Tree[], cls: string): El[] {
  const list = Array.isArray(tree) ? tree : [tree];
  return list.flatMap((t) => (typeof t === "string" ? [] : [...(String(t.props.class ?? "").split(" ").includes(cls) ? [t] : []), ...find(t.children, cls)]));
}

export const textOf = (t: Tree | Tree[]): string => (Array.isArray(t) ? t.map(textOf).join("") : typeof t === "string" ? t : textOf(t.children));
