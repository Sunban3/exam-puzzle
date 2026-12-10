// 1回分の学習(セッション)の流れ
// 設定画面(何問やるか) → 問題を解く → 結果画面
// 問題の表示そのものは、各モード(player)に任せる
(() => {
  "use strict";

  const { make, storage, records, notes, buddy, shuffle, filter } = window.App;
  const STEP = 5;
  const DEFAULT_COUNT = 15;
  const CALC_EVERY = 5; // 計算問題を何問ごとに入れるか
  const ENDLESS_CHUNK = 10; // エンドレスで、一度に選ぶ問題の数(出し終わったら選び直す)

  // エンドレスに入れる問題の種類(それぞれオン・オフできる。全部まぜて1つのエンドレスにする)
  //   form … どの形で出すか。"choice" は4択、"match" は線でつなぐ
  //          記録も、出した形のモードにつける(4択で解いたら4択の記録、つないだらあてはめの記録)
  const ENDLESS_TYPES = [
    { key: "knowledge", label: "知識", form: "choice", match: (q) => !q.calc },
    { key: "match", label: "あてはめ", form: "match", match: (q) => Boolean(q.match) },
    { key: "calc", label: "計算", form: "choice", match: (q) => Boolean(q.calc) },
  ];
  const ENDLESS_KEY = "exam-puzzle:endless-types"; // 4択タブと用語あてはめタブで共通

  // オン・オフの設定を読む(まだ保存していないときは、全部オン)
  function loadEndlessTypes() {
    const saved = String(storage.get(ENDLESS_KEY) || "").split(",");
    const on = ENDLESS_TYPES.filter((t) => saved.includes(t.key)).map((t) => t.key);
    return new Set(storage.get(ENDLESS_KEY) == null ? ENDLESS_TYPES.map((t) => t.key) : on);
  }

  // エンドレスで出せる問題(ジャンルの絞り込みだけを使う。どの形で出すかは種類で決める)
  function endlessPool() {
    return (window.QUESTIONS || []).filter(filter.matches);
  }

  // player に必要なもの:
  //   questions() … いまの絞り込みで出せる問題の配列
  //   play(i)     … i 番目の問題を表示する
  //   refresh()   … ジャンルが変わったときに問題を選び直す
  //   shown()     … 画面に表示されたとき
  //   calcIsExtra … true なら、計算問題は「5問に1回」のときだけ出す(オフなら出さない)
  //   emptyText   … 問題が1つもないときに設定画面に出す文(なければ、ジャンルの案内)
  //   countStep   … ＋−ボタンで何問ずつ増減するか(なければ5)
  //   defaultCount… 最初の問題数(なければ15)
  //   unit        … 数える単位(なければ「問」。用語カードは「語」)
  //   endlessTypes… エンドレスの種類を自分で決めるとき(用語カード)。なければ ENDLESS_TYPES を使う
  function createSession({ mode, prefix, player }) {
    const $ = (name) => document.getElementById(`${prefix}-${name}`);
    const el = {
      stats: $("stats"),
      progress: $("progress"),
      setup: $("setup"),
      setupInfo: $("setup-info"),
      count: $("count"),
      minus: $("minus"),
      plus: $("plus"),
      start: $("start"),
      calcRow: $("calc-row"),
      calc: $("calc"),
      play: $("play"),
      summary: $("summary"),
      summaryBody: $("summary-body"),
      again: $("again"),
      back: $("back"),
      // エンドレス(置き場所があるモードだけ。なければ null のまま)
      endlessKinds: $("endless-kinds"),
      endlessBar: $("endless-bar"),
      endlessNow: $("endless-now"),
      end: $("end"),
    };

    // 何問ずつ増減するか・最初は何問か(モードごとに変えられる)
    const step = player.countStep || STEP;
    const unit = player.unit || "問";
    // エンドレスの種類と、出せる問題(用語カードは自分のカードだけ。ほかは科目Aの問題全部から)
    const endlessTypes = () => player.endlessTypes || ENDLESS_TYPES;
    const poolForEndless = () => (player.endlessTypes ? player.questions() : endlessPool());
    const endlessOn = () => (player.endlessTypes ? new Set(player.endlessTypes.map((t) => t.key)) : loadEndlessTypes());
    const defaultCount = player.defaultCount || DEFAULT_COUNT;
    const COUNT_KEY = `exam-puzzle:count:${mode}`;
    const CALC_KEY = `exam-puzzle:calc:${mode}`;
    const state = {
      target: loadTarget(), // 何問やるか
      calcOn: storage.get(CALC_KEY) !== "off", // 計算問題を5問ごとに入れるか(最初はオン)
      queue: [],            // 出題する問題の番号の列
      pos: 0,               // いま何問目か(0から)
      results: [],          // { q, ok, seconds?, over? } の列(seconds はかかった秒数)
      endless: null,        // エンドレス中なら { types, label }(types はオンにした種類の Set)
      // エンドレス中の queue は、番号ではなく { q, type } の列(type は ENDLESS_TYPES の1つ)
    };

    function loadTarget() {
      const n = Number(storage.get(COUNT_KEY));
      return Number.isInteger(n) && n > 0 ? n : defaultCount;
    }

    // 出せる問題の中に計算問題があるか(なければ設定を出さない)
    function hasCalc() {
      return player.questions().some((q) => q.calc);
    }

    // いまの設定で出せる問題の数
    function available() {
      const qs = player.questions();
      if (player.calcIsExtra && !(state.calcOn && hasCalc())) return qs.filter((q) => !q.calc).length;
      return qs.length;
    }

    // 選べる範囲: 最小は5問(問題がそれより少なければ全部)、最大は全問
    function limits() {
      const total = available();
      return { min: Math.min(step, total), max: total };
    }

    function clampTarget() {
      const { min, max } = limits();
      state.target = Math.max(min, Math.min(max, state.target));
    }

    function statsText() {
      const qs = player.questions();
      const ids = qs.map((q) => q.id);
      return `${records.queueText(records.queue(mode, qs))}　${records.summaryText(records.summary(mode, ids))}`;
    }

    function showOnly(name) {
      el.setup.hidden = name !== "setup";
      el.play.hidden = name !== "play";
      el.summary.hidden = name !== "summary";
      if (name !== "play") buddy.stopIdle(); // 問題を解いていない間は、「考えてる？」と話しかけない
      window.dispatchEvent(new Event("exam-puzzle:screen")); // 「いまのおすすめ」を出すか決め直す(app.js)
    }

    // ===== 設定画面 =====
    function showSetup() {
      showOnly("setup");
      el.progress.textContent = "";
      el.stats.textContent = statsText();

      const total = available();
      if (total === 0) {
        el.count.textContent = `0${unit}`;
        el.setupInfo.textContent = player.emptyText || "このジャンルの問題はありません。ジャンルの選び方を変えてみてね。";
        [el.minus, el.plus, el.start].forEach((b) => (b.disabled = true));
        return;
      }

      clampTarget();
      const { min, max } = limits();
      el.count.textContent = state.target >= max ? `${state.target}${unit}（全部）` : `${state.target}${unit}`;
      el.minus.disabled = state.target <= min;
      el.plus.disabled = state.target >= max;
      el.start.disabled = false;

      const qu = records.queue(mode, player.questions());
      const ready = qu.due + qu.fresh;
      const quota = records.newQuota(state.target, qu.fresh);
      el.setupInfo.textContent = ready >= state.target
        ? `復習 ${qu.due}${unit}・新しい${unit === "問" ? "問題" : "用語"} ${qu.fresh}${unit} の中から出題します` +
          (quota && qu.due > state.target - quota ? `（新しい${unit === "問" ? "問題" : "用語"}を${quota}${unit}は必ず入れます）` : "")
        : `復習と新しい${unit === "問" ? "問題" : "用語"}は ${ready}${unit}。足りない分は、次の復習が近いものから出します`;

      el.calcRow.hidden = !hasCalc();
      el.calc.checked = state.calcOn;
      renderEndlessKinds();
    }

    // エンドレスの設定：種類ごとのオン・オフ(出せる問題の数つき)と、はじめるボタン
    // 線でつなぐ画面は「用語あてはめ」タブにしかないので、エンドレスはいつもそこで解く
    // (4択タブで押したときは、用語あてはめタブに移ってから始める)
    function renderEndlessKinds() {
      if (!el.endlessKinds) return;
      if (player.endlessTypes) return renderSimpleEndless(); // 種類が1つだけなら、はじめるボタンだけ
      const pool = endlessPool();
      const on = loadEndlessTypes();
      const chips = make("div", "endless-types");
      ENDLESS_TYPES.forEach((t) => {
        const n = pool.filter(t.match).length;
        const btn = make("button", "endless-kind");
        btn.type = "button";
        btn.disabled = n === 0;
        btn.setAttribute("aria-pressed", String(on.has(t.key) && n > 0));
        btn.append(
          make("span", "endless-kind-state", on.has(t.key) && n > 0 ? "ON" : "OFF"),
          make("span", "endless-kind-name", t.label),
          make("span", "endless-kind-count", `${n}問`)
        );
        btn.addEventListener("click", () => {
          const next = loadEndlessTypes();
          if (next.has(t.key)) next.delete(t.key);
          else next.add(t.key);
          storage.set(ENDLESS_KEY, [...next].join(",")); // 全部オフも保存できる(はじめるボタンが押せなくなるだけ)
          renderEndlessKinds();
        });
        chips.append(btn);
      });

      const usable = ENDLESS_TYPES.filter((t) => on.has(t.key) && pool.some(t.match));
      const startBtn = make("button", "primary endless-start", usable.length ? `エンドレスをはじめる（${endlessLabel(usable)}）` : "どれか1つをオンにしてね");
      startBtn.type = "button";
      startBtn.disabled = !usable.length;
      startBtn.addEventListener("click", () => {
        if (player.playItem) startEndless();
        else window.App.openEndless(); // 4択タブ → 用語あてはめタブで始める
      });
      const nodes = [chips, startBtn];
      if (!player.playItem) nodes.push(make("p", "endless-note", "はじめると「用語あてはめ」タブに移ります（線でつなぐ問題も出せるように）"));
      el.endlessKinds.replaceChildren(...nodes);
    }

    // 種類が1つだけのエンドレス(用語カード)：オン・オフはなしで、はじめるボタンだけ
    function renderSimpleEndless() {
      const n = player.questions().length;
      const btn = make("button", "primary endless-start", `エンドレスではじめる（${n}${unit}）`);
      btn.type = "button";
      btn.disabled = n === 0;
      btn.addEventListener("click", startEndless);
      el.endlessKinds.replaceChildren(btn);
    }

    function endlessLabel(types) {
      if (player.endlessTypes) return types.map((t) => t.label).join("・");
      return types.length === ENDLESS_TYPES.length ? "全部" : types.map((t) => t.label).join("・");
    }

    function changeTarget(diff) {
      state.target += diff;
      clampTarget();
      // step の倍数にそろえる(全部を選んだときは除く)
      const { max } = limits();
      if (state.target < max) state.target = Math.max(limits().min, Math.round(state.target / step) * step);
      storage.set(COUNT_KEY, String(state.target));
      showSetup();
    }

    // ===== 解く =====
    function start() {
      if (state.endless) return startEndless(); // 結果画面の「もう一度」は、エンドレスで
      setEndless(null);
      const calcEvery = state.calcOn && hasCalc() ? CALC_EVERY : 0;
      const skipCalc = Boolean(player.calcIsExtra) && !calcEvery;
      state.queue = records.plan(mode, player.questions(), state.target, { calcEvery, skipCalc });
      state.pos = 0;
      state.results = [];
      state.retries = new Map(); // 「もう一度」の回数
      if (!state.queue.length) return;
      showOnly("play");
      playCurrent();
    }

    // 選んだ問題だけで始める(いまのおすすめ用)
    // pick … 出したい問題か(q → true/false)。その中から、普通のときと同じ選び方で n問
    function beginPicked(pick, n) {
      setEndless(null);
      const all = player.questions();
      const pool = [];
      all.forEach((q, i) => {
        if (pick(q)) pool.push(i);
      });
      state.queue = records.plan(mode, pool.map((i) => all[i]), Math.min(n, pool.length)).map((k) => pool[k]);
      state.pos = 0;
      state.results = [];
      state.retries = new Map(); // 「もう一度」の回数
      if (!state.queue.length) return showSetup();
      showOnly("play");
      playCurrent();
    }

    // ===== エンドレス =====
    function setEndless(value) {
      state.endless = value;
      if (el.endlessBar) el.endlessBar.hidden = !value;
    }

    // いまの設定(オンの種類)でエンドレスを始める
    function startEndless() {
      const pool = poolForEndless();
      const on = endlessOn();
      const types = endlessTypes().filter((t) => on.has(t.key) && pool.some(t.match));
      if (!types.length) return;
      setEndless({ types, label: endlessLabel(types) });
      state.queue = [];
      state.pos = 0;
      state.results = [];
      state.retries = new Map(); // 「もう一度」の回数
      refillEndless();
      if (!state.queue.length) return setEndless(null);
      showOnly("play");
      playCurrent();
    }

    // 次の10問を選ぶ。種類ごとに、普通のときと同じ選び方(復習の時期が来たもの → 新しい問題 → …)で
    // 同じくらいの数ずつ選んで、まぜる。記録は種類の形(4択／あてはめ)ごとに見る
    // 答えるたびに記録が変わるので、選び直すと、間違えた問題はまた出てくる(正解した問題は後回しになる)
    function refillEndless() {
      const pool = poolForEndless();
      const types = state.endless.types;
      const per = Math.ceil(ENDLESS_CHUNK / types.length); // 3種類なら 4問ずつ選んで、10問にする
      const lists = types.map((type) => {
        const qs = pool.filter(type.match);
        return records.plan(type.form, qs, Math.min(per, qs.length)).map((k) => ({ q: qs[k], type }));
      });

      // 種類を交互に取っていく。同じ問題が「知識」と「あてはめ」の両方で選ばれたら、1つだけにする
      const seen = new Set();
      const picked = [];
      for (let r = 0; picked.length < ENDLESS_CHUNK && lists.some((l) => r < l.length); r++) {
        lists.forEach((l) => {
          const item = l[r];
          if (!item || seen.has(item.q.id) || picked.length >= ENDLESS_CHUNK) return;
          seen.add(item.q.id);
          picked.push(item);
        });
      }

      // 直前に間違えた問題は、10問の後ろに回らないように前の方へ寄せる(すぐ解き直せるように)
      const wrongLast = (item) => records.get(item.type.form, item.q.id)?.history.at(-1)?.ok === false;
      const mixed = shuffle(picked);
      const ordered = [...mixed.filter(wrongLast), ...mixed.filter((item) => !wrongLast(item))];

      // ただし、さっき出した問題がいきなり続けて出ないように、少し後ろ(3問目)へずらす
      const recent = state.queue.slice(Math.max(0, state.pos - 2), state.pos).map((item) => item.q.id); // 直前の2問
      recent.forEach((id) => {
        const at = ordered.findIndex((item) => item.q.id === id);
        if (at >= 0 && at < 2 && ordered.length > 2) ordered.splice(2, 0, ...ordered.splice(at, 1));
      });
      state.queue = ordered;
      state.pos = 0;
    }

    // いまの問題の記録をつけるモード(エンドレスでは、出した形で決まる)
    function recordMode() {
      return state.endless ? state.queue[state.pos].type.form : mode;
    }

    function endEndless() {
      if (el.endlessBar) el.endlessBar.hidden = true;
      if (state.results.length) return showSummary(); // 種類は覚えておく(「もう一度」で同じ種類を始めるため)
      setEndless(null); // 1問も答えていなければ、設定画面に戻る
      showSetup();
    }

    function playCurrent() {
      el.progress.textContent = state.endless
        ? `エンドレス（${state.endless.label}） ${state.results.length + 1}${unit}目`
        : `${state.pos + 1} / ${state.queue.length}${unit}目`;
      if (el.endlessNow) el.endlessNow.textContent = el.progress.textContent;
      let q;
      if (state.endless) {
        const item = state.queue[state.pos];
        q = item.q;
        player.playItem(q, item.type.form); // 4択か、線でつなぐか
      } else {
        q = player.questions()[state.queue[state.pos]];
        player.play(state.queue[state.pos]);
      }
      buddy.onQuestion(q, recordMode()); // おねぇモード：問題が出たよ
    }

    // 各モードが「答えた」ときに呼ぶ。記録を返すので、モード側で次の復習を表示できる
    // extra には、タイマーがあるモードなら { seconds, over } を入れる
    function answered(q, ok, extra = {}) {
      state.results.push({ q, ok, ...extra });
      el.stats.textContent = statsText();
      return records.add(recordMode(), q.id, ok);
    }

    // いまの問題を、少しあとにもう一度出す(用語カードの「わからない」)
    // 同じ回の中では、1つの問題につき3回まで(わからないを押し続けても終わるように)
    function again(gap = 3) {
      const item = state.queue[state.pos];
      const key = state.endless ? item.q.id : item;
      state.retries = state.retries || new Map();
      const n = state.retries.get(key) || 0;
      if (n >= 3) return;
      state.retries.set(key, n + 1);
      state.queue.splice(Math.min(state.pos + 1 + gap, state.queue.length), 0, item);
    }

    // again で入れた「もう一度」を取り消す(用語カードの「わかってた」)
    function cancelAgain() {
      const item = state.queue[state.pos];
      const same = (x) => (state.endless ? x.q.id === item.q.id : x === item);
      const at = state.queue.findIndex((x, i) => i > state.pos && same(x));
      if (at < 0) return;
      state.queue.splice(at, 1);
      const key = state.endless ? item.q.id : item;
      if (state.retries?.get(key)) state.retries.set(key, state.retries.get(key) - 1);
    }

    // 最後に答えた結果を直す(用語カードの「やっぱりわからなかった」)
    function revise(ok) {
      const result = state.results[state.results.length - 1];
      if (!result) return null;
      result.ok = ok;
      el.stats.textContent = statsText();
      return records.revise(recordMode(), result.q.id, ok);
    }

    // 答えたあとに出す「次の復習」と「振り返りメモ」の欄
    // 正解したときだけ「自信あり／たまたま」を選べる。何も押さなければ「自信あり」
    // 振り返りメモは、間違えたときは最初から開いておく
    function reviewBox(q, rec) {
      const box = make("div", "review-box");
      const text = make("p", "next-review", records.nextText(rec));
      const result = state.results[state.results.length - 1];

      // おねぇモード：答えにリアクションする(右下のステラ姉さんがしゃべる。オフなら何もしない)
      buddy.onAnswered();
      if (result) buddy.say(buddy.answerKind({ ...result, streak: streakNow() }));
      box.append(text);

      // 振り返りメモを書くと、聞いてくれる(メモは打ち終わって少ししてから反応する)
      let typing = null;
      const onChange = (c) => {
        if (c.type === "reason" && c.on) buddy.say("memo", { sub: c.key });
        if (c.type === "text") {
          clearTimeout(typing);
          if (c.text.trim()) typing = setTimeout(() => buddy.say("memoText"), 1200);
        }
      };
      const note = notes.editor(q, { open: !result?.ok, onChange });
      if (!result || !result.ok) {
        box.append(note);
        return box;
      }

      const row = make("div", "sure-row");
      row.append(make("span", "sure-label", "この正解、自信ある？"));
      const buttons = [
        { unsure: false, label: "自信あり" },
        { unsure: true, label: "たまたま" },
      ].map(({ unsure, label }) => {
        const btn = make("button", "chip", label);
        btn.type = "button";
        btn.addEventListener("click", () => {
          const updated = records.setUnsure(recordMode(), q.id, unsure);
          result.unsure = unsure;                       // 結果画面の一覧用
          text.textContent = records.nextText(updated); // 次の復習の日をその場で書き換える
          if (unsure) note.open = true;                 // たまたまなら、理由を書きやすいように開く
          buddy.say(unsure ? "lucky" : "correct");
          paint();
        });
        return { btn, unsure };
      });
      // 押されている方のボタンを、色つきにする
      function paint() {
        buttons.forEach(({ btn, unsure }) => btn.setAttribute("aria-pressed", String(Boolean(result.unsure) === unsure)));
      }
      paint();
      row.append(...buttons.map((b) => b.btn));
      box.append(row, note);
      return box;
    }

    // いま何問連続で正解しているか(この回の中で)
    function streakNow() {
      let n = 0;
      for (let i = state.results.length - 1; i >= 0 && state.results[i].ok; i--) n++;
      return n;
    }

    function isLast() {
      if (state.endless) return false; // エンドレスに最後はない
      return state.pos >= state.queue.length - 1;
    }

    function next() {
      state.pos += 1;
      if (state.endless) {
        if (state.pos >= state.queue.length) refillEndless();
        return playCurrent();
      }
      if (state.pos >= state.queue.length) showSummary();
      else playCurrent();
    }

    // ===== 結果画面 =====
    function showSummary() {
      showOnly("summary");
      if (el.endlessBar) el.endlessBar.hidden = true;
      el.again.textContent = state.endless ? "もう一度（エンドレス）" : "同じ問題数でもう一度";
      el.progress.textContent = "";
      el.stats.textContent = statsText();

      const total = state.results.length;
      const correct = state.results.filter((r) => r.ok).length;
      const rate = total ? Math.round((correct / total) * 100) : 0;

      // ジャンルごとに集計
      const byTag = new Map();
      state.results.forEach(({ q, ok }) => {
        const t = byTag.get(q.tag) || { tag: q.tag, total: 0, correct: 0 };
        t.total += 1;
        if (ok) t.correct += 1;
        byTag.set(q.tag, t);
      });
      // 正解率が低い順(同じなら問題数が多い順)
      const tags = [...byTag.values()]
        .map((t) => ({ ...t, rate: t.correct / t.total }))
        .sort((a, b) => a.rate - b.rate || b.total - a.total);

      const nodes = [];

      // おねぇモード：今日の結果にひと言
      buddy.say(buddy.summaryKind(rate), { rate });

      // 全体の正解率
      const head = make("div", "summary-head");
      head.style.setProperty("--rate", `${rate}%`);
      head.append(
        make("p", "summary-label", "今日の正解率"),
        make("p", "summary-rate", `${rate}%`),
        make("p", "summary-count", `${total}問中 ${correct}問 正解`)
      );
      nodes.push(head);

      // かかった時間(タイマーがあるモードだけ)
      const timed = state.results.filter((r) => typeof r.seconds === "number");
      if (timed.length) nodes.push(timeSection(timed));

      // 苦手ジャンル(いちばん正解率が低いもの。同じ率なら全部)
      const lowest = tags.length ? tags[0].rate : 1;
      const weak = tags.filter((t) => t.rate === lowest);
      if (lowest < 1) {
        const names = weak.map((t) => `${t.tag.split("：").pop()}（${t.correct}/${t.total}）`);
        nodes.push(make("p", "summary-weak", `今日の苦手ジャンル：${names.join("・")}`));
      } else if (total) {
        nodes.push(make("p", "summary-perfect", "全ジャンル全問正解！"));
      }

      // ジャンル別の成績
      const table = make("div", "genre-list");
      table.append(make("p", "summary-section", "ジャンル別の成績"));
      tags.forEach((t) => {
        const row = make("div", "genre-row");
        row.style.setProperty("--rate", `${Math.round(t.rate * 100)}%`);
        if (t.rate < 0.6) row.classList.add("low");
        row.append(
          make("span", "genre-name", t.tag.split("：").pop()),
          make("span", "genre-bar"),
          make("span", "genre-score", `${t.correct}/${t.total}`)
        );
        table.append(row);
      });
      nodes.push(table);

      // 間違えた問題・たまたま正解した問題
      const wrong = state.results.filter((r) => !r.ok);
      if (wrong.length) {
        nodes.push(questionList(`間違えた問題（${wrong.length}問）`, wrong, "間違えた問題は、次の学習のときに優先して出ます"));
      }
      const lucky = state.results.filter((r) => r.ok && r.unsure);
      if (lucky.length) {
        nodes.push(questionList(`たまたま正解した問題（${lucky.length}問）`, lucky, "明日また出ます。今のうちに解説を読み直しておこう"));
      }

      el.summaryBody.replaceChildren(...nodes);
    }

    // 結果画面の問題一覧(ジャンル名と、問題の最初の60文字)
    function questionList(title, results, note) {
      const list = make("div", "wrong-list");
      list.append(make("p", "summary-section", title));
      results.forEach(({ q }) => {
        const item = make("p", "wrong-item");
        const stem = q.title || q.stem.split("\n")[0]; // 科目Bは長文なので、短い名前を使う
        item.append(
          make("span", "wrong-tag", q.tag.split("：").pop()),
          make("span", null, stem.length > 60 ? `${stem.slice(0, 60)}…` : stem)
        );
        list.append(item);
      });
      list.append(make("p", "wrong-note", note));
      return list;
    }

    // 秒数を「4分12秒」の形にする
    function formatTime(sec) {
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      return m ? `${m}分${s}秒` : `${s}秒`;
    }

    function timeSection(timed) {
      const box = make("div", "time-list");
      const avg = Math.round(timed.reduce((sum, r) => sum + r.seconds, 0) / timed.length);
      const overCount = timed.filter((r) => r.over).length;
      box.append(
        make("p", "summary-section", "かかった時間"),
        make("p", overCount ? "time-total over" : "time-total",
          `1問平均 ${formatTime(avg)}　時間オーバー ${overCount}問`)
      );
      timed.forEach(({ q, ok, seconds, over }, i) => {
        const row = make("p", "time-row");
        if (over) row.classList.add("over");
        row.append(
          make("span", "time-no", `${i + 1}問目`),
          make("span", ok ? "time-mark ok" : "time-mark ng", ok ? "○" : "×"),
          make("span", "time-name", q.title || q.stem.split("\n")[0].slice(0, 30)),
          make("span", "time-sec", formatTime(seconds) + (over ? "（オーバー）" : ""))
        );
        box.append(row);
      });
      return box;
    }

    el.calc.addEventListener("change", () => {
      state.calcOn = el.calc.checked;
      storage.set(CALC_KEY, state.calcOn ? "on" : "off");
      showSetup(); // 出せる問題数が変わることがあるので、表示を更新
    });
    el.minus.addEventListener("click", () => changeTarget(-step));
    el.plus.addEventListener("click", () => changeTarget(step));
    // 設定画面の「はじめる」は、いつも普通の出題(エンドレスの種類が残っていても使わない)
    el.start.addEventListener("click", () => {
      setEndless(null);
      start();
    });
    el.again.addEventListener("click", start);
    el.back.addEventListener("click", () => {
      setEndless(null); // 設定画面に戻ったら、エンドレスは終わり
      showSetup();
    });
    if (el.end) el.end.addEventListener("click", endEndless);

    return {
      answered,
      reviewBox,
      next,
      isLast,
      // ジャンルが変わったら、問題を選び直して設定画面へ
      refresh() {
        player.refresh();
        setEndless(null);
        showSetup();
      },
      shown() {
        if (!el.play.hidden) player.shown();
        if (!el.setup.hidden) renderEndlessKinds(); // もう一方のタブでオン・オフを変えていたら、合わせる
      },
      showSetup,
      startEndless,
      recordMode,
      again,
      cancelAgain,
      revise,
      // いまのおすすめ用
      questions: () => player.questions(),
      queueNow: () => records.queue(mode, player.questions()), // 今日の復習・新しい問題の数
      begin() { // 設定画面の「はじめる」と同じ
        setEndless(null);
        start();
      },
      beginPicked,
    };
  }

  window.App.createSession = createSession;
})();
