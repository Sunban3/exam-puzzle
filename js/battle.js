// バトルモード(問題に正解すると敵のHPを削る。間違える・時間切れだと反撃される)
// 4択・用語あてはめ・科目Bの問題を、別々にもミックスでも出せる
// 答えた結果は、4択・科目Bの学習記録(復習の予定)にも入る
(() => {
  "use strict";

  const { NUMBERS, make, shuffle, renderExtras, renderChoices, sourceText, matchItems, records, filter, storage } = window.App;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const KEY = "exam-puzzle:battle"; // 設定と自己ベスト

  // ===== 調整用の数値(遊んでみて、きつい・ゆるいと思ったらここを変える) =====
  //   enemyHp … 敵のHP
  //   lives   … 自分のHP(何回まで間違えられるか)
  //   time    … 1問の制限時間(秒)。0 なら制限なし。計算は ×3、科目Bは ×20
  //   weak    … 苦手問題を出す割合(0〜1)
  const LEVELS = {
    easy: { name: "やさしい", enemyHp: 60, lives: 5, time: 0, weak: 0 },
    normal: { name: "ふつう", enemyHp: 100, lives: 3, time: 30, weak: 0.2 },
    hard: { name: "むずかしい", enemyHp: 150, lives: 2, time: 20, weak: 0.5 },
    oni: { name: "鬼", enemyHp: 200, lives: 1, time: 15, weak: 1 },
  };
  const TIME_FACTOR = { calc: 3, kamokuB: 20 };
  const DAMAGE = { normal: 10, kamokuB: 30 };   // 1問あたりの基本ダメージ(科目Bは時間がかかる分、大きい)
  const COMBO_RATE = [1, 1, 1.2, 1.5, 2];       // 連続正解の数(4以上は ×2)
  const CRITICAL = 1.5;                          // 制限時間の前半で答えたら
  const UNSURE = 0.5;                            // 「自信なし」で答えたら、与えるダメージも受けるダメージも半分
  const MIX = [["choice", 0.5], ["match", 0.35], ["kamokuB", 0.15]]; // ミックスのときの出やすさ
  const STAGE_HP = { normal: 1.4, kamokuB: 1 }; // ステージの敵のHP ＝ 問題数 × 基本ダメージ × これ(コンボで早く倒れすぎないように)
  const WEAK_RATE = 0.6;                         // 正解率がこれ未満か、最後に間違えた問題が「苦手」

  const SOURCES = [
    { key: "mix", label: "ミックス" },
    { key: "choice", label: "4択" },
    { key: "match", label: "用語あてはめ" },
    { key: "kamokuB", label: "科目B" },
  ];

  // 敵(出る問題の分野で決まる。鬼は自分の苦手問題の化身)
  const ENEMIES = {
    テクノロジ: { name: "バグの魔王", color: "#7c5cff" },
    マネジメント: { name: "炎上プロジェクト", color: "#ef6c2f" },
    ストラテジ: { name: "赤字の亡霊", color: "#2f9e8f" },
    科目B: { name: "無限ループの番人", color: "#3b6cf6" },
    mix: { name: "試験の番人", color: "#d64592" },
    oni: { name: "苦手の化身", color: "#b3261e" },
  };

  // ===== 保存(設定・自己ベスト) =====
  // { source, level, oniOpen, best: { "normal:mix": { ms, combo } } }
  function load() {
    let v = {};
    try {
      v = JSON.parse(storage.get(KEY) || "{}") || {};
    } catch {
      v = {};
    }
    const best = {};
    if (v.best && typeof v.best === "object") {
      Object.entries(v.best).forEach(([k, b]) => {
        if (/^\w+:\w+$/.test(k) && b && typeof b.ms === "number" && typeof b.combo === "number") best[k] = { ms: b.ms, combo: b.combo };
      });
    }
    return {
      source: SOURCES.some((s) => s.key === v.source) ? v.source : "mix",
      level: LEVELS[v.level] ? v.level : "normal",
      oniOpen: v.oniOpen === true,
      mode: v.mode === "free" ? "free" : "stage", // ステージ ／ フリーバトル
      best,
    };
  }
  const saved = load();
  const save = () => storage.set(KEY, JSON.stringify(saved));

  // ===== 問題を用意する =====
  const kamokuB = window.KAMOKU_B || [];
  const pools = () => {
    const all = (window.QUESTIONS || []).filter(filter.matches);
    return {
      choice: all,
      match: all.filter((q) => q.match && !q.calc),
      kamokuB,
    };
  };

  // 苦手かどうか(4択の記録を使う。科目Bは科目Bの記録)
  function isWeak(kind, q) {
    const rec = records.get(kind === "kamokuB" ? "kamokuB" : "choice", q.id);
    if (!rec || !rec.attempts) return false;
    const last = rec.history?.[rec.history.length - 1];
    return last?.ok === false || rec.correct / rec.attempts < WEAK_RATE;
  }

  function pickKind(source, p) {
    if (source !== "mix") return source;
    const ok = MIX.filter(([k]) => p[k].length);
    let r = Math.random() * ok.reduce((s, [, w]) => s + w, 0);
    for (const [k, w] of ok) {
      if ((r -= w) < 0) return k;
    }
    return ok[0][0];
  }

  // 次の1問。同じバトルの中では同じ問題を出さない(出し尽くしたら、また最初から)
  function nextQuestion() {
    if (state.stage) return nextStageQuestion();
    const p = state.pools;
    const kind = pickKind(state.source, p);
    const list = p[kind];
    let fresh = list.filter((q) => !state.used.has(`${kind}:${q.id}`));
    if (!fresh.length) {
      list.forEach((q) => state.used.delete(`${kind}:${q.id}`));
      fresh = list;
    }
    const weak = fresh.filter((q) => isWeak(kind, q));
    const useWeak = weak.length && Math.random() < LEVELS[state.level].weak;
    const from = useWeak ? weak : fresh;
    const q = from[Math.floor(Math.random() * from.length)];
    state.used.add(`${kind}:${q.id}`);
    return kind === "match" ? matchQuestion(q) : { kind, q, show: q };
  }

  // ステージ：決まった問題を順番に出す。間違えた問題は列の最後に戻るので、正解し直さないと倒せない
  const MATCH_SHARE = 0.3; // 用語あてはめのデータがある知識問題は、この割合で「用語あてはめ」の形で出す
  function nextStageQuestion() {
    const st = state.stage;
    if (!st.queue.length) st.queue = shuffle(st.all); // 自信なしで半分ずつ削った等で足りなくなったら、もう一周
    const { kind, q } = st.queue.shift();
    if (kind === "choice" && q.match && !q.calc && Math.random() < MATCH_SHARE) return matchQuestion(q);
    return { kind, q, show: q };
  }

  // 用語あてはめは、バトルでは「この説明に当てはまる用語はどれ？」の1問にする(テンポよく答えられるように)
  function matchQuestion(q) {
    const items = matchItems(q);
    const t = Math.floor(Math.random() * items.length);
    const show = {
      id: q.id, tag: q.tag, year: q.year, no: q.no, note: q.note,
      stem: `次の説明に当てはまる用語はどれか。\n「${items[t].meaning}」`,
      choices: items.map((it) => it.term),
      answer: t,
    };
    return { kind: "match", q, show };
  }

  function enemyFor() {
    if (state.level === "oni") return ENEMIES.oni;
    if (state.source === "kamokuB") return ENEMIES.科目B;
    if (state.source === "mix") return ENEMIES.mix;
    // 出る問題の分野(テクノロジ・マネジメント・ストラテジ)でいちばん多いもの
    const count = {};
    state.pools[state.source].forEach((q) => {
      const major = q.tag.split("：")[0];
      count[major] = (count[major] || 0) + 1;
    });
    const top = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    return ENEMIES[top] || ENEMIES.mix;
  }

  // ===== 状態 =====
  const state = {
    phase: "setup", // setup → fight → end
    source: saved.source,
    level: saved.level,
    pools: null,
    used: new Set(),
    enemy: null,
    enemyHp: 0,
    hp: 0,          // 自分のHP(半分ずつ減ることがあるので、ハート1つ＝2)
    combo: 0,
    maxCombo: 0,
    answered: 0,
    correct: 0,
    missed: [],     // 間違えた問題(終わったあとに見せる)
    cur: null,      // 今の問題 { kind, q, show }
    stage: null,    // ステージで戦っているとき { world, ch, stage, queue, all }
    damaged: false, // 一度でも反撃を受けたか(★2の条件)
    picked: null,
    unsure: false,
    startedAt: 0,   // バトル開始の時刻
    qStartedAt: 0,  // この問題を出した時刻
    limitMs: 0,
    pausedLeft: null, // タブを離れたときの残り時間
    tick: null,
    auto: null,
  };

  // ===== 画面の部品 =====
  const root = document.getElementById("battle-root");
  const el = {};

  // ----- 設定画面 -----
  function chips(list, current, onPick, disabled = () => false) {
    const row = make("div", "chips");
    list.forEach(({ key, label }) => {
      const b = make("button", "chip", label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(key === current));
      b.disabled = disabled(key);
      b.addEventListener("click", () => onPick(key));
      row.append(b);
    });
    return row;
  }

  function bestText(level, source) {
    const b = saved.best[`${level}:${source}`];
    return b ? `自己ベスト：${formatTime(b.ms)}・最大${b.combo}コンボ` : "まだ勝ったことがない";
  }

  // 上の「ステージ／フリーバトル」の切り替え
  function modeChips() {
    return chips([{ key: "stage", label: "ステージ" }, { key: "free", label: "フリーバトル" }], saved.mode, (k) => {
      saved.mode = k;
      save();
      renderSetup();
    });
  }

  // 難易度の切り替え(ステージとフリーで共通)
  function levelChips(after) {
    const levelList = Object.entries(LEVELS).map(([key, l]) => ({ key, label: key === "oni" && !saved.oniOpen ? "鬼 🔒" : l.name }));
    return chips(levelList, state.level, (k) => {
      state.level = k;
      saved.level = k;
      save();
      after();
    }, (k) => k === "oni" && !saved.oniOpen);
  }

  function levelText(l) {
    return `自分のHP ${l.lives}・1問 ${l.time ? `${l.time}秒（計算${l.time * TIME_FACTOR.calc}秒・科目B${(l.time * TIME_FACTOR.kamokuB) / 60}分）` : "時間制限なし"}`;
  }

  // ステージはジャンルごとに分かれているので、上の「ジャンル」の絞り込みは隠す(フリーバトルでは使う)
  function syncFilter() {
    const f = document.getElementById("filter");
    if (f && !document.getElementById("view-battle").hidden) f.hidden = saved.mode === "stage";
  }

  function renderSetup() {
    syncFilter();
    stopTimer();
    state.phase = "setup";
    state.stage = null;
    if (saved.mode === "stage") return state.openWorld ? renderWorld(state.openWorld) : renderWorlds();
    const p = pools();
    const box = make("section", "battle-setup");
    box.append(make("h2", "battle-title", "バトル"), modeChips());
    const picks = pickBox();
    if (picks) box.append(picks);
    box.append(make("p", "battle-lead", "フリーバトル：好きな問題で、強さを選んで戦う。正解すると攻撃、間違える・時間切れだと反撃される。連続正解でダメージが上がるよ。"));

    box.append(make("p", "battle-label", "問題"));
    box.append(chips(SOURCES, state.source, (k) => {
      state.source = k;
      saved.source = k;
      save();
      renderSetup();
    }, (k) => k !== "mix" && !p[k].length));

    box.append(make("p", "battle-label", "難易度"));
    box.append(levelChips(renderSetup));

    const l = LEVELS[state.level];
    const detail = make("ul", "battle-detail");
    [
      `敵のHP：${l.enemyHp}`,
      `自分のHP：${l.lives}（${l.lives}回間違えると負け）`,
      `1問の時間：${l.time ? `${l.time}秒（計算は${l.time * TIME_FACTOR.calc}秒、科目Bは${(l.time * TIME_FACTOR.kamokuB) / 60}分）` : "制限なし"}`,
      l.weak === 1 ? "出る問題：自分の苦手な問題だけ（足りなければほかの問題も）" : l.weak ? `出る問題：苦手な問題が多め（${Math.round(l.weak * 100)}%）` : "出る問題：全部から",
    ].forEach((t) => detail.append(make("li", null, t)));
    box.append(detail);
    if (!saved.oniOpen) box.append(make("p", "battle-note", "「むずかしい」に勝つと、「鬼」に挑戦できるようになる。"));
    box.append(make("p", "battle-best", bestText(state.level, state.source)));

    const start = make("button", "primary battle-start", "バトル開始");
    start.type = "button";
    start.addEventListener("click", startBattle);
    box.append(start);
    root.replaceChildren(box);
  }

  // ----- ステージ：ワールド(ジャンル)の一覧 -----
  const stages = window.App.stages;
  const starText = (n) => "★".repeat(n) + "☆".repeat(3 - n);

  // 「おすすめバトル」(いまのおすすめ と同じ選び方。recommend.js)。上から2つまで
  function pickBox() {
    const picks = window.App.recommend?.battlePicks().slice(0, 2) || [];
    if (!picks.length) return null;
    const box = make("div", "battle-picks");
    box.append(make("p", "battle-label", "おすすめバトル"));
    picks.forEach((p) => {
      const b = make("button", "battle-pick");
      b.type = "button";
      b.append(make("span", "battle-pick-title", p.title), make("span", "battle-pick-detail", p.detail));
      b.addEventListener("click", p.run);
      box.append(b);
    });
    return box;
  }

  function renderWorlds() {
    state.openWorld = null;
    const box = make("section", "battle-setup");
    box.append(make("h2", "battle-title", "バトル"), modeChips());
    const picks = pickBox();
    if (picks) box.append(picks);
    box.append(
      make("p", "battle-lead", "ジャンルごとのステージを順番に攻略しよう。間違えた問題は最後にもう一度出るので、正解し直すまで敵は倒れない。"),
      make("p", "battle-note", "★1 クリア　★2 ノーダメージ　★3 「むずかしい」以上でクリア。章のボスに挑むには★が必要。"));
    const list = make("div", "world-list");
    let major = "";
    stages.worlds.forEach((w) => {
      if (w.major !== major) {
        major = w.major;
        list.append(make("p", "world-major", major));
      }
      const { have, max } = stages.worldStars(w);
      const btn = make("button", "world-card");
      btn.type = "button";
      const bar = make("span", "world-bar");
      const fill = make("span", "world-fill");
      fill.style.width = `${(have / max) * 100}%`;
      bar.append(fill);
      btn.append(make("span", "world-name", w.name), make("span", "world-stars", `★ ${have} / ${max}`), bar);
      if (have === max) btn.classList.add("complete");
      btn.addEventListener("click", () => renderWorld(w.key));
      list.append(btn);
    });
    box.append(list);
    root.replaceChildren(box);
  }

  // ----- ステージ：ワールドのマップ(1-1, 1-2 …) -----
  function renderWorld(key) {
    const w = stages.worlds.find((x) => x.key === key);
    if (!w) return renderWorlds();
    state.openWorld = key;
    const box = make("section", "battle-setup");
    const back = make("button", "link-button", "← ジャンルの一覧");
    back.type = "button";
    back.addEventListener("click", renderWorlds);
    const { have, max } = stages.worldStars(w);
    box.append(back, make("h2", "battle-title", `${w.name}　★ ${have} / ${max}`));
    box.append(make("p", "battle-label", "難易度"), levelChips(() => renderWorld(key)), make("p", "battle-note", levelText(LEVELS[state.level])));

    w.chapters.forEach((ch) => {
      const head = make("p", "chapter-head", `${ch.no}章`);
      head.append(make("span", "chapter-stars", `★ ${stages.chapterStars(ch)}（ボスまで ${stages.bossNeed(ch)}）`));
      const grid = make("div", "stage-grid");
      [...ch.stages, ch.boss].forEach((st) => {
        const s = stages.status(w, ch, st);
        const n = stages.starsOf(st.id);
        const btn = make("button", `stage-btn${st.boss ? " boss" : ""}${n ? " cleared" : ""}`);
        btn.type = "button";
        btn.disabled = !s.open;
        btn.append(make("span", "stage-label", st.label), make("span", "stage-stars", s.open ? starText(n) : "🔒"));
        btn.append(make("span", "stage-info", s.open ? `${st.boss ? Math.min(stages.BOSS_SIZE, st.items.length) : st.items.length}問` : s.why));
        btn.addEventListener("click", () => startStage(w, ch, st));
        grid.append(btn);
      });
      box.append(head, grid);
    });
    root.replaceChildren(box);
  }

  // ----- バトル画面 -----
  function buildFight() {
    const wrap = make("section", "battle-fight");

    // 敵
    const enemyBox = make("div", "battle-enemy");
    el.monster = make("div", "monster");
    el.monster.append(monsterSvg(state.enemy.color, state.level === "oni" || Boolean(state.stage?.stage.boss)));
    const title = state.stage ? `${state.stage.world.name} ${state.stage.stage.label}${state.stage.stage.boss ? "　" : ""}` : "";
    el.enemyName = make("p", "enemy-name", `${title}${state.enemy.name}（${LEVELS[state.level].name}）`);
    el.enemyBar = make("div", "hp-bar enemy");
    el.enemyFill = make("span", "hp-fill");
    el.enemyBar.append(el.enemyFill);
    el.enemyHpText = make("p", "hp-text");
    el.float = make("div", "damage-layer");
    enemyBox.append(el.enemyName, el.monster, el.enemyBar, el.enemyHpText, el.float);

    // 自分
    const me = make("div", "battle-me");
    el.hearts = make("p", "hearts");
    el.combo = make("p", "combo");
    me.append(el.hearts, el.combo);

    // 制限時間
    el.timerBar = make("div", "time-bar");
    el.timerFill = make("span", "time-fill");
    el.timerBar.append(el.timerFill);

    // 問題
    const card = make("div", "card-q battle-q");
    el.tag = make("p", "battle-tag");
    el.stem = make("p", "stem");
    el.extras = make("div", "extras");
    card.append(el.tag, el.stem, el.extras);

    // 計算・科目Bのメモ欄(文字／手書き)
    el.memoBox = make("div", "memo-box calc-memo");
    el.memoBox.append(make("span", "memo-title", "メモ"));
    el.memo = make("textarea");
    el.memo.rows = 3;
    el.memo.setAttribute("aria-label", "メモ");
    el.memoBox.append(el.memo);
    el.memoPad = window.App.sketch.attach(el.memoBox, el.memo);

    // 自信なし
    el.unsure = make("button", "chip battle-unsure", "自信なしで答える");
    el.unsure.type = "button";
    el.unsure.title = "当たったときのダメージは半分。でも、外したときに受けるダメージも半分";
    el.unsure.addEventListener("click", () => {
      if (state.picked !== null) return;
      state.unsure = !state.unsure;
      el.unsure.setAttribute("aria-pressed", String(state.unsure));
    });

    el.choices = make("ol", "choices");
    el.feedback = make("div", "battle-feedback");
    el.next = make("button", "primary battle-next", "次の問題");
    el.next.type = "button";
    el.next.hidden = true;
    el.next.addEventListener("click", goNext);
    el.source = make("p", "source");
    const quit = make("button", "link-button battle-quit", "にげる");
    quit.type = "button";
    quit.addEventListener("click", () => finish(false, true));

    wrap.append(enemyBox, me, el.timerBar, card, el.memoBox, el.unsure, el.choices, el.feedback, el.next, el.source, quit);
    root.replaceChildren(wrap);
  }

  // オリジナルの敵(丸いモンスター)。鬼はツノが生える
  function monsterSvg(color, horns) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 120 110");
    svg.setAttribute("width", "120");
    svg.setAttribute("height", "110");
    svg.setAttribute("aria-hidden", "true");
    const add = (tag, attrs) => {
      const n = document.createElementNS(SVG_NS, tag);
      Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v));
      svg.append(n);
      return n;
    };
    if (horns) {
      add("path", { d: "M34 34 L28 6 L48 26 Z", fill: "#3a1a1a" });
      add("path", { d: "M86 34 L92 6 L72 26 Z", fill: "#3a1a1a" });
    }
    add("path", { d: "M12 92 C8 50 30 20 60 20 C90 20 112 50 108 92 C100 100 88 94 84 100 C76 106 70 96 60 100 C50 106 44 96 36 100 C28 104 20 98 12 92 Z", fill: color, class: "monster-body" });
    add("ellipse", { cx: "44", cy: "56", rx: "10", ry: "12", fill: "#fff" });
    add("ellipse", { cx: "76", cy: "56", rx: "10", ry: "12", fill: "#fff" });
    add("circle", { cx: "46", cy: "59", r: "5", fill: "#1d2330", class: "monster-eye" });
    add("circle", { cx: "78", cy: "59", r: "5", fill: "#1d2330", class: "monster-eye" });
    add("path", { d: "M36 40 L54 46 M84 40 L66 46", stroke: "#1d2330", "stroke-width": "4", "stroke-linecap": "round" });
    add("path", { d: "M46 80 Q60 72 74 80", stroke: "#1d2330", "stroke-width": "4", fill: "none", "stroke-linecap": "round", class: "monster-mouth" });
    return svg;
  }

  // ===== バトルの流れ =====
  // ステージで戦う。敵のHPは「全部の問題に、コンボをつなぎながら正解すると倒せる」くらいの量
  // (コンボがないと足りないので、間違えた問題や、もう一周ぶんの問題も解くことになる)
  function startStage(world, ch, stage) {
    const picked = stage.boss ? shuffle(stage.items).slice(0, stages.BOSS_SIZE) : shuffle(stage.items);
    const hp = Math.round(picked.reduce((sum, it) => sum + (it.kind === "kamokuB" ? DAMAGE.kamokuB * STAGE_HP.kamokuB : DAMAGE.normal * STAGE_HP.normal), 0));
    const l = LEVELS[state.level];
    const base = ENEMIES[world.major === "科目B" ? "科目B" : world.major] || ENEMIES.mix;
    Object.assign(state, {
      phase: "fight", pools: null, used: new Set(), enemyHp: hp, enemyMax: hp, hp: l.lives * 2, damaged: false,
      combo: 0, maxCombo: 0, answered: 0, correct: 0, missed: [], startedAt: Date.now(),
      stage: { world, ch, stage, queue: picked.slice(), all: picked },
      enemy: stage.boss ? base : { name: "の見張り", color: base.color },
    });
    buildFight();
    window.App.buddy.say("battleStart");
    ask();
  }

  function startBattle() {
    state.stage = null;
    const p = pools();
    if (state.source !== "mix" && !p[state.source].length) return;
    const l = LEVELS[state.level];
    Object.assign(state, {
      phase: "fight", pools: p, used: new Set(), enemyHp: l.enemyHp, enemyMax: l.enemyHp, hp: l.lives * 2, damaged: false,
      combo: 0, maxCombo: 0, answered: 0, correct: 0, missed: [], startedAt: Date.now(),
    });
    state.enemy = enemyFor();
    buildFight();
    window.App.buddy.say("battleStart");
    ask();
  }

  function ask() {
    clearTimeout(state.auto);
    state.cur = nextQuestion();
    state.picked = null;
    state.unsure = false;
    const { kind, show } = state.cur;
    const isB = kind === "kamokuB";
    el.tag.textContent = `${kind === "match" ? "用語あてはめ" : isB ? "科目B" : "4択"}｜${show.tag}${show.calc ? "｜計算" : ""}`;
    el.stem.textContent = isB && show.title ? `【${show.title}】\n${show.stem}` : show.stem;
    el.extras.replaceChildren(renderExtras(show));
    el.memoBox.hidden = !(show.calc || isB);
    el.memoPad.clear();
    el.unsure.setAttribute("aria-pressed", "false");
    el.unsure.disabled = false;
    el.feedback.replaceChildren();
    el.next.hidden = true;
    el.source.textContent = sourceText(show);
    paint();
    drawChoices(true);
    startTimer();
    // 問題の頭が画面の上に隠れていたら、見える位置まで戻す
    if (root.getBoundingClientRect().top < 0) window.scrollTo({ top: root.getBoundingClientRect().top + window.scrollY - 8, behavior: "smooth" });
  }

  function drawChoices(entering = false) {
    const { kind, show } = state.cur;
    renderChoices(el.choices, show, {
      picked: state.picked,
      onPick: answer,
      entering,
      confirm: Boolean(show.calc) || kind === "kamokuB", // メモを書く問題は2段階(腕が当たって答えないように)
    });
  }

  // ----- 制限時間 -----
  function limitFor(cur) {
    const base = LEVELS[state.level].time;
    if (!base) return 0;
    const f = cur.kind === "kamokuB" ? TIME_FACTOR.kamokuB : cur.show.calc ? TIME_FACTOR.calc : 1;
    return base * f * 1000;
  }

  function startTimer(leftMs) {
    stopTimer();
    state.limitMs = limitFor(state.cur);
    el.timerBar.hidden = !state.limitMs;
    if (!state.limitMs) {
      state.qStartedAt = Date.now();
      return;
    }
    // leftMs があれば、タブから戻ってきたときの続き
    state.qStartedAt = Date.now() - (leftMs !== undefined ? state.limitMs - leftMs : 0);
    const step = () => {
      const left = state.limitMs - (Date.now() - state.qStartedAt);
      el.timerFill.style.width = `${Math.max(0, (left / state.limitMs) * 100)}%`;
      el.timerBar.classList.toggle("hurry", left < state.limitMs * 0.25);
      if (left <= 0) {
        stopTimer();
        answer(null); // 時間切れ
      }
    };
    step();
    state.tick = setInterval(step, 100);
  }

  function stopTimer() {
    clearInterval(state.tick);
    state.tick = null;
  }

  // ----- 答える -----
  function answer(i) {
    if (state.phase !== "fight" || state.picked !== null) return;
    stopTimer();
    const { kind, q, show } = state.cur;
    state.picked = i === null ? -1 : i;
    const ok = i === show.answer;
    const elapsed = Date.now() - state.qStartedAt;
    state.answered += 1;
    el.unsure.disabled = true;
    drawChoices();

    // 学習記録(用語あてはめの1問は、4つ全部をつなぐ本来の問題とは違うので記録しない)
    if (kind !== "match") {
      const mode = kind === "kamokuB" ? "kamokuB" : "choice";
      records.add(mode, q.id, ok);
      if (ok && state.unsure) records.setUnsure(mode, q.id, true);
    }

    const msgs = [];
    if (ok) {
      state.correct += 1;
      state.combo += 1;
      state.maxCombo = Math.max(state.maxCombo, state.combo);
      const rate = COMBO_RATE[Math.min(state.combo, COMBO_RATE.length - 1)];
      const crit = Boolean(state.limitMs) && elapsed < state.limitMs / 2;
      let dmg = (kind === "kamokuB" ? DAMAGE.kamokuB : DAMAGE.normal) * rate * (crit ? CRITICAL : 1) * (state.unsure ? UNSURE : 1);
      dmg = Math.round(dmg);
      state.enemyHp = Math.max(0, state.enemyHp - dmg);
      hitEnemy(dmg, crit);
      msgs.push(make("p", "score", `${crit ? "クリティカル！ " : ""}正解！ ${dmg}ダメージ`));
      const why = [];
      if (rate > 1) why.push(`${state.combo}コンボ ×${rate}`);
      if (crit) why.push(`速攻 ×${CRITICAL}`);
      if (state.unsure) why.push(`自信なし ×${UNSURE}`);
      if (why.length) msgs.push(make("p", "battle-why", why.join("　")));
      // 正解したときは折りたたみ。開いたら、自動で次に進むのを止める(ゆっくり読めるように)
      msgs.push(explainDetails(state.cur, "解説を見る", () => clearTimeout(state.auto)));
      if (state.combo >= 3) window.App.buddy.say("battleCombo", { rate: state.combo }, "mid");
    } else {
      state.combo = 0;
      const loss = state.unsure ? 1 : 2;
      state.hp = Math.max(0, state.hp - loss);
      hitMe();
      state.damaged = true;
      state.missed.push(state.cur);
      if (state.stage) state.stage.queue.push({ kind: kind === "match" ? "choice" : kind, q }); // 正解し直すまで倒せない
      msgs.push(make("p", "score", i === null ? `時間切れ… 正解は ${NUMBERS[show.answer]}` : `不正解… 正解は ${NUMBERS[show.answer]}`));
      msgs.push(make("p", "battle-why", `${state.unsure ? "自信なしなので、ダメージ半分。" : ""}反撃を受けた！${state.stage ? "この問題は、あとでもう一度出るよ。" : ""}`));
      msgs.push(...explainNodes(state.cur)); // 間違えたときは、解説を最初から全部見せる
    }
    el.feedback.className = `battle-feedback ${ok ? "ok" : "ng"}`;
    el.feedback.replaceChildren(...msgs);
    paint();

    if (state.enemyHp <= 0) return setTimeout(() => finish(true), 900);
    if (state.hp <= 0) return setTimeout(() => finish(false), 900);
    el.next.hidden = false;
    el.next.focus({ preventScroll: true });
    // 知識問題に正解したときは、自動で次へ(テンポよく)。間違えたときと、計算・科目Bは自分で進める
    if (ok && !show.calc && kind !== "kamokuB") state.auto = setTimeout(goNext, 1100);
  }

  function goNext() {
    if (state.phase !== "fight") return;
    clearTimeout(state.auto);
    ask();
  }

  // ----- 見た目を状態に合わせる -----
  function paint() {
    const l = LEVELS[state.level];
    el.enemyFill.style.width = `${(state.enemyHp / state.enemyMax) * 100}%`;
    el.enemyHpText.textContent = `HP ${state.enemyHp} / ${state.enemyMax}`;
    // ハート：満タン ♥、半分 ♡(自信なしで外したとき)、なくなった分 ・
    const full = Math.floor(state.hp / 2);
    const half = state.hp % 2;
    const empty = l.lives - full - half;
    el.hearts.textContent = `自分のHP ${"♥".repeat(full)}${half ? "♡" : ""}${"・".repeat(empty)}`;
    el.combo.textContent = state.combo >= 2 ? `${state.combo}コンボ！ ×${COMBO_RATE[Math.min(state.combo, COMBO_RATE.length - 1)]}` : "";
    el.combo.classList.toggle("hot", state.combo >= 3);
  }

  // 敵に当たったときの演出(揺れて一瞬止まる・ダメージの数字が飛ぶ)
  function hitEnemy(dmg, crit) {
    restart(el.monster, crit ? "hit crit" : "hit");
    const num = make("span", `damage${crit ? " crit" : ""}`, `-${dmg}`);
    el.float.append(num);
    setTimeout(() => num.remove(), 1000);
    if (crit) restart(root, "flash");
  }

  function hitMe() {
    restart(root, "shake");
    restart(el.monster, "attack");
  }

  // 同じアニメーションをもう一度最初から動かす
  function restart(node, cls) {
    const list = cls.split(" ");
    node.classList.remove("hit", "crit", "attack", "shake", "flash");
    void node.offsetWidth;
    node.classList.add(...list);
  }

  // ===== 解説 =====
  // 答えたあとに出す解説の中身(正解の文章・選択肢の意味・解き方)。バトル中と、終わったあとの一覧で使う
  function explainNodes({ kind, q, show }) {
    const nodes = [];
    // 正解の選択肢の文章(選択肢が図のときは番号だけ)
    const text = q.choiceImages ? "（図の選択肢）" : show.choices[show.answer];
    nodes.push(make("p", "battle-answer", `正解：${NUMBERS[show.answer]} ${text}`));
    // 解説(あれば)。用語あてはめの形で出したときは、もとの4択の番号とずれるので出さない
    const exp = kind === "match" ? null : window.App.explainBox(q);
    if (exp) nodes.push(exp);

    // 選択肢がそれぞれ何なのか(用語あてはめのデータがある問題)
    if (q.match) {
      const box = make("div", "original");
      box.append(make("p", "original-title", kind === "match" ? "4つの用語と説明" : "選択肢の意味"));
      matchItems(q).forEach((item, n) => {
        const row = make("p", "fix");
        row.append(make("strong", null, `${kind === "match" ? "" : `${NUMBERS[n]} `}${item.term}`), make("span", null, `：${item.meaning}`));
        box.append(row);
      });
      nodes.push(box);
    }

    // 解き方(計算問題のテクニック／科目Bのポイント)
    const tech = window.App.technique.explain(q);
    if (tech) nodes.push(tech);
    else if (q.point) {
      const tip = make("div", "original");
      tip.append(make("p", "original-title", "解き方のポイント"), make("p", "point", q.point));
      nodes.push(tip);
    }
    return nodes;
  }

  // 折りたたみの解説(開いたら onOpen を呼ぶ)
  function explainDetails(cur, summary, onOpen) {
    const d = make("details", "battle-explain");
    d.append(make("summary", null, summary), ...explainNodes(cur));
    if (onOpen) d.addEventListener("toggle", () => d.open && onOpen());
    return d;
  }

  // ===== 終わり =====
  function formatTime(ms) {
    const s = Math.round(ms / 1000);
    return `${Math.floor(s / 60)}分${String(s % 60).padStart(2, "0")}秒`;
  }

  function finish(win, ran = false) {
    if (state.phase !== "fight") return;
    stopTimer();
    clearTimeout(state.auto);
    state.phase = "end";
    const ms = Date.now() - state.startedAt;
    const box = make("section", `battle-end ${win ? "win" : "lose"}`);
    box.append(make("h2", "battle-result", win ? "勝利！" : ran ? "にげた…" : "負けた…"));

    const rate = state.answered ? Math.round((state.correct / state.answered) * 100) : 0;
    const stats = make("ul", "battle-detail");
    [`かかった時間：${formatTime(ms)}`, `最大コンボ：${state.maxCombo}`, `正解：${state.correct} / ${state.answered}（${rate}%）`].forEach((t) => stats.append(make("li", null, t)));
    box.append(stats);

    if (win && state.stage) {
      const st = state.stage;
      const n = 1 + (state.damaged ? 0 : 1) + (state.level === "hard" || state.level === "oni" ? 1 : 0);
      const gained = stages.record(st.stage.id, n);
      const starBox = make("p", "battle-stars", starText(n));
      box.append(starBox);
      const why = [`★ クリア`, state.damaged ? "☆ ノーダメージならもう1つ" : "★ ノーダメージ", n === 3 || state.level === "hard" || state.level === "oni" ? "★ むずかしい以上" : "☆ 「むずかしい」以上ならもう1つ"];
      box.append(make("p", "battle-note", why.join("　")));
      if (gained) box.append(make("p", "battle-record", `★ が ${gained} 個ふえた！`));
      if (state.level === "hard" && !saved.oniOpen) {
        saved.oniOpen = true;
        save();
        box.append(make("p", "battle-record", "「鬼」に挑戦できるようになった…！"));
      }
      window.App.buddy.say("battleWin");
    } else if (win) {
      const k = `${state.level}:${state.source}`;
      const old = saved.best[k];
      const newTime = !old || ms < old.ms;
      const newCombo = !old || state.maxCombo > old.combo;
      if (newTime || newCombo) {
        saved.best[k] = { ms: newTime ? ms : old.ms, combo: newCombo ? state.maxCombo : old.combo };
        box.append(make("p", "battle-record", old ? `自己ベスト更新！${newTime ? "（タイム）" : ""}${newCombo ? "（コンボ）" : ""}` : "はじめての勝利！"));
      } else {
        box.append(make("p", "battle-best", bestText(state.level, state.source)));
      }
      if (state.level === "hard" && !saved.oniOpen) {
        saved.oniOpen = true;
        box.append(make("p", "battle-record", "「鬼」に挑戦できるようになった…！"));
      }
      save();
      window.App.buddy.say("battleWin");
    } else if (!ran) {
      box.append(make("p", "battle-note", `敵の残りHP：${state.enemyHp}。${state.stage ? "" : `あと${Math.ceil(state.enemyHp / DAMAGE.normal)}問くらい！`}`));
      window.App.buddy.say("battleLose");
    }

    // 間違えた問題(ここで見直してから再戦)
    if (state.missed.length) {
      box.append(make("p", "answer-title", "間違えた問題"));
      const list = make("ul", "answer-list");
      // 同じ問題を2回間違えても1回だけ並べる。押すと解説が開く
      const seen = new Set();
      state.missed.forEach((cur) => {
        const key = `${cur.kind}:${cur.q.id}:${cur.show.answer}`;
        if (seen.has(key)) return;
        seen.add(key);
        const li = make("li", "ng");
        const stem = cur.show.stem.replace(/\s+/g, " ");
        li.append(explainDetails(cur, stem.slice(0, 80) + (stem.length > 80 ? "…" : "")));
        list.append(li);
      });
      box.append(list);
    }

    const row = make("div", "battle-buttons");
    const button = (label, cls, fn) => {
      const b = make("button", cls, label);
      b.type = "button";
      b.addEventListener("click", fn);
      row.append(b);
      return b;
    };
    if (state.stage) {
      const { world, ch, stage } = state.stage;
      const nx = win ? stages.nextOf(world, stage.id) : null;
      const open = nx && stages.status(world, nx.ch, nx.s).open;
      if (open) button(`次へ（${nx.s.label}）`, "primary", () => startStage(world, nx.ch, nx.s));
      button(win ? "もう一回（★をねらう）" : "再戦する", open ? null : "primary", () => startStage(world, ch, stage));
      button("ステージ一覧", null, () => renderWorld(world.key));
      if (win && nx && !open) box.append(make("p", "battle-note", `次の ${nx.s.label}：${stages.status(world, nx.ch, nx.s).why}`));
    } else {
      button(win ? "もう一回" : "再戦する", "primary", startBattle);
      button("設定に戻る", null, renderSetup);
    }
    box.append(row);
    root.replaceChildren(box);
    window.scrollTo({ top: root.getBoundingClientRect().top + window.scrollY - 8, behavior: "smooth" });
  }

  // ===== タブの切り替え =====
  // 別のタブに行ったら時間を止め、戻ってきたら続きから
  function shown() {
    syncFilter();
    if (state.phase === "setup") renderSetup();
    if (state.phase === "fight" && state.pausedLeft !== null && state.picked === null) startTimer(state.pausedLeft);
    state.pausedLeft = null;
  }
  function hidden() {
    if (state.phase === "fight" && state.tick) {
      state.pausedLeft = Math.max(0, state.limitMs - (Date.now() - state.qStartedAt));
      stopTimer();
    }
  }
  // ジャンルを変えたら、設定画面に戻す(出る問題が変わるため)
  filter.onChange(() => {
    if (state.phase !== "fight" && saved.mode === "free") renderSetup();
  });

  renderSetup();
  // peek … 今の状態を見る(動作確認・デバッグ用。画面からは使わない)
  // ===== おすすめバトル用の入口(recommend.js から呼ぶ) =====
  // ステージを id で始める。戦っている途中なら、じゃまをしないで何もしない(false を返す)
  function startStageById(id) {
    if (state.phase === "fight") return false;
    for (const w of stages.worlds) {
      for (const ch of w.chapters) {
        const st = [...ch.stages, ch.boss].find((s) => s.id === id);
        if (!st || !stages.status(w, ch, st).open) continue;
        state.openWorld = w.key; // 終わったあとの「ステージ一覧」で、このワールドに戻れるように
        startStage(w, ch, st);
        return true;
      }
    }
    return false;
  }
  // フリーバトルを、決めた難易度で始める(問題の種類は、いま選んでいるもの)
  function startFree(level) {
    if (state.phase === "fight" || !LEVELS[level] || (level === "oni" && !saved.oniOpen)) return false;
    state.level = level;
    saved.level = level;
    save();
    startBattle();
    return true;
  }

  window.App.battle = {
    startStageById, startFree,
    best: () => saved.best,       // フリーバトルの自己ベスト { "hard:mix": { ms, combo } }
    oniOpen: () => saved.oniOpen,
    fighting: () => state.phase === "fight",
    shown, hidden, LEVELS, peek: () => ({ phase: state.phase, answer: state.cur?.show.answer, kind: state.cur?.kind, enemyHp: state.enemyHp, hp: state.hp, combo: state.combo, queue: state.stage?.queue.length, damaged: state.damaged }) };
})();
