// 新しい入口（index.html）の起動（docs/plan/web-ui-home.md §4.5 の N0a）。classic script で、head の CSS の後ろに置く（CSP で inline が書けないため）。
// 最初の描画の前に、保存した明るさと色を根の data-theme・data-color に付ける。知らない値は捨てる（付けない = OS に合わせる・藍）。
// 読むだけで鍵は書かず、属性は付けるだけで外さない。localStorage が読めなければ何も付けない。
// ブラウザの上の帯の色（theme-color の meta の全部）は、属性を付けた後の --ground の値にする（色の値をここに書かない）
(() => {
  "use strict";
  const root = document.documentElement;
  let theme;
  let color;
  try {
    theme = localStorage.getItem("self-agent-web:theme");
    color = localStorage.getItem("self-agent-web:color");
  } catch {
    return;
  }
  if (theme === "dark" || theme === "light") root.setAttribute("data-theme", theme);
  if (color === "wakatake" || color === "kaki" || color === "nezumi") root.setAttribute("data-color", color);
  const ground = getComputedStyle(root).getPropertyValue("--ground").trim();
  if (ground === "") return;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute("content", ground);
})();
