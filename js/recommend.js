// いまのおすすめ：学習の記録から「いま何をやると一番効くか」を選んで、すぐ始められるようにする
// AI には聞かず、記録を数えて決めるだけ(通信もお金もかからない)
(() => {
  "use strict";

  const { make, records, filter } = window.App;
  const DAY = 24 * 60 * 60 * 1000;
  const EXAM_DAY = new Date(2026, 11, 20); // 試験日 2026年12月20日(月は0から数えるので 11 = 12月)
  const MAX_CARDS = 3;      // おすすめは多すぎると迷うので、3つまで
  const WEAK_MIN = 5;       // 苦手ジャンル：このジャンルで何回以上解いていたら判定するか
  const WEAK_RATE = 0.7;    // 苦手ジャンル：正解率がこれより低ければ「苦手」
  const WEAK_COUNT = 10;    // 苦手ジャンル：何問やるか
  const B_GAP_DAYS = 3;     // 科目B：何日あいたら声をかけるか
  const TAB_NAME = { match: "用語あてはめ", choice: "4択クイズ", term: "用語カード", kamokuB: "科目B" };
  const AM_MODES = ["choice", "match"]; // 科目A(4択・あてはめ)の記録

  const sessions = () => window.App.sessions;

  // そのタブを開いてから始める(タブの切り替えは app.js)
  function go(view, run) {
    window.App.showView(view);
    run(sessions()[view]);
  }

  // 科目Aの問題のうち、いまのジャンルの絞り込みに入るもの
  const amQuestions = () => (window.QUESTIONS || []).filter(filter.matches);

  // 科目A(4択・あてはめ)のどちらかで、一度でも解いたか
  const solvedAm = (id) => AM_MODES.some((m) => records.get(m, id));

  // 今日はじめて解いた問題の数(履歴のいちばん古い回が今日なら「今日はじめて」)
  function firstToday(ids) {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return ids.filter((id) => {
      const firsts = AM_MODES.map((m) => records.get(m, id)?.history?.[0]?.at).filter(Boolean);
      return firsts.length && Math.min(...firsts) >= start.getTime();
    }).length;
  }

  // ===== 1. 復習の時期が来た問題(いちばんたまっているタブ) =====
  function reviewCard() {
    const best = ["choice", "match", "term", "kamokuB"]
      .map((mode) => ({ mode, due: sessions()[mode].queueNow().due }))
      .sort((a, b) => b.due - a.due)[0];
    if (!best || !best.due) return null;
    const isTerm = best.mode === "term";
    return {
      kind: "review",
      title: `復習が ${best.due}${isTerm ? "語" : "問"} たまってるよ`,
      detail: `${TAB_NAME[best.mode]}で、忘れかけている${isTerm ? "用語" : "問題"}から出します`,
      button: "復習する",
      run: () => go(best.mode, (s) => s.begin()),
    };
  }

  // ===== 2. 苦手ジャンル(4択とあてはめの記録を合わせて、正解率がいちばん低いもの) =====
  // 見つからなければ null。{ tag, attempts, correct, rate }
  function weakestTag() {
    const qs = amQuestions();
    const byTag = new Map(); // tag → { attempts, correct }
    qs.forEach((q) => {
      AM_MODES.forEach((m) => {
        const rec = records.get(m, q.id);
        if (!rec) return;
        const t = byTag.get(q.tag) || { tag: q.tag, attempts: 0, correct: 0 };
        t.attempts += rec.attempts;
        t.correct += rec.correct;
        byTag.set(q.tag, t);
      });
    });
    const weakest = [...byTag.values()]
      .filter((t) => t.attempts >= WEAK_MIN)
      .map((t) => ({ ...t, rate: t.correct / t.attempts }))
      .sort((a, b) => a.rate - b.rate)[0];
    return weakest && weakest.rate < WEAK_RATE ? weakest : null;
  }

  function weakCard() {
    const weakest = weakestTag();
    if (!weakest) return null;
    const name = weakest.tag.split("：").pop();
    return {
      kind: "weak",
      title: `${name}の正解率 ${Math.round(weakest.rate * 100)}%`,
      detail: `${weakest.attempts}回中${weakest.correct}回正解。4択で${WEAK_COUNT}問、集中してやろう`,
      button: `${name}を${WEAK_COUNT}問`,
      run: () => go("choice", (s) => s.beginPicked((q) => q.tag === weakest.tag, WEAK_COUNT)),
    };
  }

  // ===== 3. たまたま正解した問題 =====
  function unsureCard() {
    const best = AM_MODES
      .map((mode) => {
        const qs = sessions()[mode].questions();
        return { mode, n: qs.filter((q) => records.lastUnsure(records.get(mode, q.id) || { history: [] })).length };
      })
      .sort((a, b) => b.n - a.n)[0];
    if (!best.n) return null;
    return {
      kind: "unsure",
      title: `たまたま正解が ${best.n}問`,
      detail: "もう一度解いて、「自信あり」に変えよう",
      button: "解き直す",
      run: () => go(best.mode, (s) => s.beginPicked((q) => records.lastUnsure(records.get(best.mode, q.id) || { history: [] }), best.n)),
    };
  }

  // ===== 4. 科目B(しばらくやっていなければ) =====
  function kamokuBCard() {
    if (!(window.KAMOKU_B || []).length) return null;
    const last = records.entries()
      .filter((e) => e.mode === "kamokuB")
      .reduce((max, e) => Math.max(max, e.rec.history.at(-1)?.at || 0), 0);
    const days = last ? Math.floor((Date.now() - last) / DAY) : null;
    if (days !== null && days < B_GAP_DAYS) return null;
    return {
      kind: "kamokuB",
      title: days === null ? "科目Bはまだ一度もやってないよ" : `科目Bを ${days}日 やってないよ`,
      detail: "本番の後半は科目B。時間を計って、少しずつ慣れておこう",
      button: "科目Bをやる",
      run: () => go("kamokuB", (s) => s.begin()),
    };
  }

  // ===== おすすめバトル =====
  // ステージの★と、フリーバトルの勝ち負けから選ぶ。上から順に強いおすすめ
  //   1. ボスに挑める  2. ボスまで★が足りない(★の少ないステージを取り直す)
  //   3. 苦手ジャンルのワールドの次のステージ  4. まだ手つかずのワールド  5. フリーバトルの次の難易度
  const LEVEL_ORDER = ["easy", "normal", "hard", "oni"];

  function battlePicks() {
    const st = window.App.stages;
    const battle = window.App.battle;
    if (!st || !battle) return [];
    const picks = [];
    const used = new Set(); // 同じステージを2回すすめない
    const stageRun = (id) => () => go("battle", () => battle.startStageById(id));
    const push = (p) => {
      if (p.id && used.has(p.id)) return;
      if (p.id) used.add(p.id);
      picks.push({ kind: "battle", ...p });
    };
    const flat = (w) => w.chapters.flatMap((ch) => [...ch.stages, ch.boss].map((s) => ({ ch, s })));
    // まだクリアしていない、いちばん手前の挑戦できるステージ
    const nextOpen = (w) => flat(w).find(({ ch, s }) => !st.starsOf(s.id) && st.status(w, ch, s).open);

    // 1・2. ボス
    st.worlds.forEach((w) => {
      w.chapters.forEach((ch) => {
        if (st.starsOf(ch.boss.id)) return; // もう倒した
        if (st.status(w, ch, ch.boss).open) {
          push({
            id: ch.boss.id, order: 1,
            title: `${w.name} ${ch.boss.label}に挑めるよ！`,
            detail: `${Math.min(st.BOSS_SIZE, ch.boss.items.length)}問の大ボス。倒すと次の章が開く`,
            button: "ボスに挑む", run: stageRun(ch.boss.id),
          });
          return;
        }
        if (ch.stages.some((s) => !st.starsOf(s.id))) return; // まだクリアしていないステージがある
        const short = st.bossNeed(ch) - st.chapterStars(ch);
        const low = ch.stages.slice().sort((a, b) => st.starsOf(a.id) - st.starsOf(b.id))[0];
        const n = st.starsOf(low.id);
        push({
          id: low.id, order: 2,
          title: `${w.name} ${ch.boss.label}まで ★あと${short}個`,
          detail: `★${n}の ${low.label} を取り直そう（${n < 2 ? "ノーダメージで★2" : "「むずかしい」で★3"}）`,
          button: `${low.label}に挑む`, run: stageRun(low.id),
        });
      });
    });

    // 3. 苦手ジャンルのワールド(まとめられたジャンルもあるので、問題のジャンルで探す)
    const weak = weakestTag();
    if (weak) {
      const w = st.worlds.find((x) => x.chapters.some((ch) => ch.stages.some((s) => s.items.some((it) => it.q.tag === weak.tag))));
      const next = w && nextOpen(w);
      if (next) {
        push({
          id: next.s.id, order: 3,
          title: `苦手な${w.name}、次は ${next.s.label}`,
          detail: "バトルで苦手つぶし。間違えた問題は、正解し直すまで敵が倒れない",
          button: `${next.s.label}に挑む`, run: stageRun(next.s.id),
        });
      }
    }

    // 4. まだ手つかずのワールド(シラバスの順で、いちばん手前)
    const fresh = st.worlds.find((w) => st.worldStars(w).have === 0);
    if (fresh) {
      const first = fresh.chapters[0].stages[0];
      push({
        id: first.id, order: 4,
        title: `${fresh.name}のワールドはまだ手つかず`,
        detail: `${first.label} からどう？ 1ステージ ${first.items.length}問`,
        button: `${first.label}に挑む`, run: stageRun(first.id),
      });
    }

    // 5. フリーバトル：勝ったことのある、いちばん上の難易度の次
    const best = battle.best();
    const won = LEVEL_ORDER.filter((l) => Object.keys(best).some((k) => k.startsWith(`${l}:`)));
    const top = won.length ? LEVEL_ORDER.indexOf(won[won.length - 1]) : -1;
    const next = LEVEL_ORDER[top + 1];
    if (top >= 0 && next && (next !== "oni" || battle.oniOpen())) {
      push({
        order: 5,
        title: `フリーバトル：「${battle.LEVELS[LEVEL_ORDER[top]].name}」に勝ったね`,
        detail: `次は「${battle.LEVELS[next].name}」に挑戦！`,
        button: `${battle.LEVELS[next].name}で戦う`,
        run: () => go("battle", () => battle.startFree(next)),
      });
    }

    return picks.sort((a, b) => a.order - b.order);
  }

  // ===== 試験までのペース(いつも出す1行) =====
  function pace() {
    const now = new Date();
    const daysLeft = Math.ceil((EXAM_DAY - now) / DAY); // 試験の前日まで、あと何日あるか
    if (daysLeft <= 0) return null;
    const ids = amQuestions().map((q) => q.id);
    const unsolved = ids.filter((id) => !solvedAm(id));
    const perDay = Math.ceil(unsolved.length / daysLeft);
    const today = firstToday(ids);
    const filtered = ids.length < (window.QUESTIONS || []).length; // ジャンルを絞り込んでいるか
    return { daysLeft, unsolved: unsolved.length, perDay, today, total: ids.length, filtered };
  }

  function paceNode(p) {
    const box = make("div", "recommend-pace");
    box.append(make("p", "recommend-days", `試験まで あと${p.daysLeft}日`));
    if (p.filtered) box.append(make("p", "recommend-filtered", "（いま選んでいるジャンルの中で数えています）"));
    if (!p.unsolved) {
      box.append(make("p", "recommend-pace-text", `${p.total}問すべて一度は解いたよ。あとは復習と苦手つぶし！`));
      return box;
    }
    const done = p.today >= p.perDay;
    box.append(make("p", "recommend-pace-text",
      `まだ解いていない問題 ${p.unsolved}問 → 1日 ${p.perDay}問 ペースで全部回れる` +
      `（今日はじめて解いた問題 ${p.today}問${done ? "。今日のペースは達成！" : ""}）`));
    if (!done) {
      const n = p.perDay - p.today;
      const btn = make("button", "recommend-go", `まだの問題を ${n}問`);
      btn.type = "button";
      btn.addEventListener("click", () => go("choice", (s) => s.beginPicked((q) => !solvedAm(q.id), n)));
      box.append(btn);
    }
    return box;
  }

  // ===== 画面に出す =====
  function render(root) {
    // 勉強のおすすめ(3つまで)のあとに、バトルのおすすめを1つ(気分転換・負けず嫌いスイッチ用)
    const cards = [reviewCard(), weakCard(), unsureCard(), kamokuBCard()].filter(Boolean).slice(0, MAX_CARDS);
    const fight = battlePicks()[0];
    if (fight) cards.push(fight);
    const p = pace();

    const head = make("p", "recommend-title", "いまのおすすめ");
    const nodes = [head];
    if (p) nodes.push(paceNode(p));

    if (!cards.length) {
      nodes.push(make("p", "recommend-done", "復習も苦手つぶしも、いまやることは全部終わってるよ！"));
    } else {
      const list = make("ol", "recommend-list");
      cards.forEach((c) => {
        const li = make("li", `recommend-item ${c.kind}`);
        const text = make("div", "recommend-text");
        text.append(make("p", "recommend-item-title", c.title), make("p", "recommend-item-detail", c.detail));
        const btn = make("button", "recommend-go", c.button);
        btn.type = "button";
        btn.addEventListener("click", c.run);
        li.append(text, btn);
        list.append(li);
      });
      nodes.push(list);
    }
    root.replaceChildren(...nodes);
  }

  window.App.recommend = { render, battlePicks };
})();
