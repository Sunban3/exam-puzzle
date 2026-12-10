// テーマ(自動・ライト・ダーク)の切り替え
//   自動   … 端末の設定(ダークモードかどうか)に合わせる。端末の設定が変わったら、その場で合わせ直す
//   ライト … いつも明るい
//   ダーク … いつも暗い
// 色そのものは CSS の :root[data-theme="dark"] に書いてある。ここは <html> の data-theme を dark / light にするだけ
// (開いた瞬間の1回目は、チラつかないように index.html の <head> の中で決めている)
(() => {
  "use strict";

  const KEY = "exam-puzzle:theme";
  const ORDER = ["auto", "light", "dark"]; // ボタンを押すたびに、この順に回る
  const LABEL = { auto: "🌗 テーマ：自動", light: "☀️ テーマ：ライト", dark: "🌙 テーマ：ダーク" };
  const media = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

  // 保存が使えない環境でも止まらないように(common.js の storage と同じ考え方。common.js より先に読むので自前で書く)
  const read = () => {
    try { return localStorage.getItem(KEY); } catch { return null; }
  };
  const write = (v) => {
    try { localStorage.setItem(KEY, v); } catch { /* 保存できなくても、今の画面は切り替わる */ }
  };

  // 保存された値をそのまま信じず、知っている値のときだけ使う
  const choice = () => (ORDER.includes(read()) ? read() : "auto");

  // 実際に使う色(自動なら、端末の設定で決める)
  const resolved = (c) => (c === "dark" || (c === "auto" && media?.matches) ? "dark" : "light");

  function apply({ fade = false } = {}) {
    const root = document.documentElement;
    const next = resolved(choice());
    const changed = root.getAttribute("data-theme") !== next;
    if (fade && changed) {
      // 押したときだけ、色をふわっと変える(0.3秒後に外す)
      root.classList.add("theme-fade");
      setTimeout(() => root.classList.remove("theme-fade"), 300);
    }
    root.setAttribute("data-theme", next);
    const btn = document.getElementById("theme-toggle");
    if (btn) {
      btn.textContent = LABEL[choice()];
      btn.title = `押すと「${LABEL[ORDER[(ORDER.indexOf(choice()) + 1) % ORDER.length]].replace(/^\S+ テーマ：/, "")}」に切り替わります`;
    }
    // 手書きの線の色など、CSS の色を読んで描いている部品に知らせる
    if (changed) window.dispatchEvent(new Event("exam-puzzle:theme"));
  }

  // ボタン(このファイルは <body> の最後で読むので、ボタンはもうある)
  document.getElementById("theme-toggle")?.addEventListener("click", () => {
    write(ORDER[(ORDER.indexOf(choice()) + 1) % ORDER.length]);
    apply({ fade: true });
  });

  // 「自動」のとき、端末のダークモードが切り替わったら合わせる(夜に自動でダークになる設定など)
  media?.addEventListener?.("change", () => {
    if (choice() === "auto") apply({ fade: true });
  });

  // クラウド同期で、別の端末のテーマが入ってきたとき
  window.addEventListener("exam-puzzle:synced", () => apply());

  apply();
  window.App = window.App || {};
  window.App.theme = { choice, resolved: () => resolved(choice()) };
})();
