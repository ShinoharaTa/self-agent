// 新しい入口（next.html）の画面の入口（docs/plan/web-ui-home.md §4.5 の N0a）。今は題を描くだけ（N0b でタブ・経路・設定に入れ替える）。
// 通信・タイマー・localStorage には触らない
import { html, render } from "./c-lib.js";

render(html`<main class="n-app"><h1 class="n-app-title">self-agent</h1></main>`, document.getElementById("n-root"));
