// 前のアプリの部品(js/trace.js など)を、ドパ基本情報でも使うための最小の土台
// trace.js は window.App.make(要素を作る関数)を使うので、それだけ用意する
// 文字は必ず textContent で入れる(innerHTML は使わない = XSS対策)。前のアプリの js/common.js と同じ作り
window.App = window.App || {};
window.App.make = window.App.make || function (tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
