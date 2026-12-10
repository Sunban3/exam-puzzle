// モード(タブ)の切り替えと、全体のつなぎ役
(() => {
  "use strict";

  const { storage, filter, createSession } = window.App;
  const VIEW_KEY = "exam-puzzle:view";
  const ANALYSIS = "analysis";
  const BATTLE = "battle"; // バトルも、問題を解くけれど流れの管理役(セッション)は使わない(battle.js が自分で管理する)

  // 各モードに「流れの管理役(セッション)」をつける
  const players = { match: window.App.match, choice: window.App.choice, term: window.App.terms, kamokuB: window.App.kamokuB };
  const prefixes = { match: "m", choice: "c", term: "t", kamokuB: "b" };
  window.App.sessions = {};
  Object.keys(players).forEach((name) => {
    window.App.sessions[name] = createSession({ mode: name, prefix: prefixes[name], player: players[name] });
  });
  const sessions = window.App.sessions;

  let current = "match";
  const tabs = document.getElementById("tabs");

  // タブの横の問題数(絞り込み後の数)
  function updateCounts() {
    Object.keys(players).forEach((name) => {
      document.getElementById(`count-${name}`).textContent = `${players[name].count()}${players[name].unit || "問"}`;
    });
  }

  function show(view) {
    current = view;
    tabs.querySelectorAll("[data-view]").forEach((b) => {
      b.setAttribute("aria-selected", String(b.dataset.view === view));
    });
    Object.keys(players).forEach((name) => {
      document.getElementById(`view-${name}`).hidden = name !== view;
    });
    // 自己分析は、問題を解くモードではない(ジャンルの絞り込みも使わない)
    const isAnalysis = view === ANALYSIS;
    const isBattle = view === BATTLE;
    document.getElementById("view-analysis").hidden = !isAnalysis;
    document.getElementById("view-battle").hidden = !isBattle;
    document.getElementById("filter").hidden = isAnalysis;
    storage.set(VIEW_KEY, view);
    if (isBattle) window.App.battle.shown();
    else window.App.battle.hidden(); // バトルの途中で別のタブに行ったら、制限時間を止める
    if (isAnalysis) window.App.analysis.render(); // 開くたびに最新の記録で描き直す
    else if (!isBattle) sessions[view].shown();
    updateRecommend();
  }

  // ===== いまのおすすめ =====
  // 問題を解くタブ(用語あてはめ・4択・科目B)の設定画面にいるときだけ出す(解いている間はじゃまなので隠す)
  const recommendBox = document.getElementById("recommend");
  function updateRecommend() {
    const setup = prefixes[current] && document.getElementById(`${prefixes[current]}-setup`);
    recommendBox.hidden = !setup || setup.hidden;
    if (!recommendBox.hidden) window.App.recommend.render(recommendBox); // 開くたびに最新の記録で選び直す
  }
  window.addEventListener("exam-puzzle:screen", () => updateRecommend());
  window.addEventListener("exam-puzzle:synced", () => updateRecommend());
  window.App.showView = (view) => show(view);

  // エンドレスは、線でつなぐ画面がある「用語あてはめ」タブで解く(4択タブの「はじめる」もここに来る)
  window.App.openEndless = () => {
    show("match");
    sessions.match.startEndless();
  };

  // イベント委任: タブの親に1つだけイベントをつける
  tabs.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-view]");
    if (!btn) return;
    show(btn.dataset.view);
    window.App.buddy.onView(btn.dataset.view); // おねぇモード：タブごとのひと言(開いた瞬間はあいさつを優先するので、押したときだけ)
  });

  // ジャンルが変わったら、両方のモードを設定画面に戻す
  filter.onChange(() => {
    Object.values(sessions).forEach((s) => s.refresh());
    updateCounts();
  });

  Object.values(sessions).forEach((s) => s.showSetup());
  updateCounts();

  // 保存された値をそのまま信じず、知っているモードのときだけ使う
  const saved = storage.get(VIEW_KEY);
  show(saved in players || saved === ANALYSIS ? saved : "match");
})();
