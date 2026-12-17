// ドパ基本情報 のゲーム本体
// 問題データは data/fe-*.js(window.QUESTIONS・window.KAMOKU_B)と data/explanations.js(window.EXPLANATIONS)をそのまま使う
// 流れ: タイトル → start(モード) → next(出題) → answer(回答) → … → end(結果)
(function () {
  "use strict";

  // ===================================================================
  // 1. データの準備
  // ===================================================================
  const $ = (s) => document.querySelector(s);
  const B = document.body;
  const QA = (window.QUESTIONS || []).filter((q) => q.choices && q.choices.length);  // 科目A
  const QB = window.KAMOKU_B || [];                                                 // 科目B
  // 科目Bかどうかは「科目Bのデータに入っているか」で見分ける(セキュリティの問題はプログラムがないので、q.code では見分けられない)
  const QB_SET = new Set(QB), isB = (q) => QB_SET.has(q);
  const EX = window.EXPLANATIONS || {};

  const T = window.DopaTerms || { cards: [] };   // 用語カード(js/dopa-terms.js)
  const canType = !window.matchMedia || !window.matchMedia("(hover: none)").matches;   // キーボードのある端末か(打ち込みはPC向け)

  // 分野は tag の「：」の後ろ(例: "テクノロジ：セキュリティ" → "セキュリティ")
  const field = (q) => (q.tag || "").split("：")[1] || "その他";
  const FIELDS = [...new Set(QA.map(field))];

  // 年度の表示名
  const YEAR = { R5: "令和5年度", R6: "令和6年度", R7: "令和7年度", R8: "令和8年度", R1A: "令和元年度秋期", R01A: "令和元年度秋期", H31S: "平成31年度春期", H30A: "平成30年度秋期", H30S: "平成30年度春期", SA: "サンプル問題", SB: "科目Bサンプル問題", SBS: "科目Bサンプル問題セット" };
  // 問題の出どころの表示。用語カードは「用語「○○」」
  const qLabel = (q) => (q.kind === "term" ? "用語「" + T.frontTerm(q.card.term) + "」" : yearLabel(q) + " 問" + q.no);
  const yearLabel = (q) => {
    const y = String(q.year || "");
    if (YEAR[y]) return YEAR[y];
    const m = y.match(/^R(\d)B$/);          // 科目Bの公開問題(R5B など)
    return m ? "令和" + m[1] + "年度 科目B" : y;
  };

  // ===================================================================
  // 2. 保存データ(この端末のブラウザに保存)
  // ===================================================================
  // rec   … 問題ごとの記録 { c:正解数, w:不正解数, s:連続正解の段, last:最後に解いた日, due:次に復習する日 }
  // fld   … 分野ごとの「最後に正解した日」(サビの判定に使う)
  // days  … 遊んだ日の一覧(連続日数に使う)
  const KEY = "dopa-fe:v1";
  // notes … 間違えた問題の振り返り { 問題id: { r:理由, t:メモ, at:日付 } }
  // spins … スロットを回せる回数 / tenjo … 天井までのカウント / rush … ドパラッシュの残り回数 / ticket … 出た役(まだ遊んでいない)
  let S = { rec: {}, fld: {}, quest: null, bgm: false, best: 0, days: [], n: 10, wins: 0, notes: {}, flags: {}, spins: 3, tenjo: 0, rush: 0, ticket: null, spinDay: "", shuf: true, tmode: "", assist: false };   // assist = トレース補助(タップで変数を拾う)。最初は本番形式のOFF
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) { /* 保存が使えなくても遊べる */ }
  if (!S.v2) { S.n = "r"; S.v2 = true; }   // 問題数は「ランダム」を最初の設定にする(前に5/10/20を選んでいた人もいったんランダムへ)
  let applying = false;   // クラウドから合わせた記録を書き込んでいる最中(それ自体は「変更」として送り返さない)
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* 何もしない */ }
    if (!applying && window.DopaSync) window.DopaSync.changed();   // 少し待ってからクラウドにも送る(js/dopa-sync.js)
  };
  let st = {};   // 今のプレイの状態

  // ===================================================================
  // 3. 日付まわり(端末の日付で数える)
  // ===================================================================
  const ds = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const today = () => ds(new Date());
  const parse = (s) => { const [a, b, c] = s.split("-").map(Number); return new Date(a, b - 1, c); };
  const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ds(d); };
  const daysAgo = (s) => (s ? Math.round((parse(today()) - parse(s)) / 864e5) : null);
  const isRust = (f) => { const d = daysAgo(S.fld[f]); return d !== null && d >= 21; };
  const streak = () => {   // 今日(まだなら昨日)からさかのぼって、続けて遊んだ日数
    const set = new Set(S.days);
    let d = set.has(today()) ? today() : addDays(today(), -1), n = 0;
    while (set.has(d)) { n++; d = addDays(d, -1); }
    return n;
  };

  // ===================================================================
  // 4. 復習の間隔(間違えた問題は今日、正解すると 1→3→7→14→30日後)
  // ===================================================================
  const STEP = [1, 3, 7, 14, 30];
  const mark = (q, ok) => {
    const r = S.rec[q.id] || (S.rec[q.id] = { c: 0, w: 0, s: 0 });
    r.last = today();
    if (ok) { r.c++; r.due = addDays(today(), STEP[Math.min(r.s, STEP.length - 1)]); r.s++; }
    else { r.w++; r.s = 0; r.due = today(); }
    if (!S.days.includes(today())) { S.days.push(today()); S.days = S.days.slice(-400); }
  };

  // ===================================================================
  // 5. 数字の表示・サウンド・パーティクル
  // ===================================================================
  const U = [[1e16, "京"], [1e12, "兆"], [1e8, "億"], [1e4, "万"]];
  const fmt = (n) => { for (const [v, u] of U) if (n >= v) return (n / v).toFixed(n / v < 10 ? 2 : 1) + u; return Math.floor(n).toLocaleString(); };

  // 音はファイルを使わず、Web Audio で波形から作る
  let ac = null;
  const tone = (f, t, d, type = "square", v = 0.08) => {
    if (!ac) return;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(v, ac.currentTime + t);
    g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + t + d);
    o.connect(g).connect(ac.destination);
    o.start(ac.currentTime + t); o.stop(ac.currentTime + t + d + 0.02);
  };
  const sOk = (c) => { const b = 440 * 2 ** (Math.min(c, 24) / 12); [0, 4, 7, 12].forEach((s, i) => tone(b * 2 ** (s / 12), i * 0.05, 0.18, c >= 5 ? "sawtooth" : "square")); };
  const sNg = () => { tone(180, 0, 0.25, "sawtooth", 0.1); tone(120, 0.12, 0.3, "sawtooth", 0.1); };
  const sFan = () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, i * 0.09, 0.35, "square", 0.07));
  const sBonus = () => [1047, 1319, 1568, 2093, 1568, 2093].forEach((f, i) => tone(f, i * 0.06, 0.25, "triangle", 0.09));
  const sHit = () => { tone(90, 0, 0.2, "sawtooth", 0.15); tone(1400, 0, 0.08, "square", 0.06); tone(700, 0.05, 0.15, "square", 0.05); };

  // BGM(設定でONのときだけ)。8分音符ごとに自分を呼び直す小さなシーケンサー
  let bgmT = null, beat = 0;
  const bgm = () => {
    if (!ac || !st.playing || !S.bgm) return;
    const s = stage(), boss = st.m === "boss", step = 60 / ((boss ? 140 : 108) + s * 8) / 2;
    const root = (boss ? [110, 104, 98, 92] : [110, 110, 131, 98])[(beat >> 3) % 4];
    tone(root * (beat % 2 ? 2 : 1), 0, step * 0.9, "triangle", 0.06);
    if (s >= 1 && beat % 2 === 1) tone(6000, 0, 0.03, "square", 0.012);
    if ((s >= 2 || boss) && beat % 4 === 0) tone(60, 0, 0.12, "sine", 0.2);
    if (s >= 4) tone(root * 8 * 2 ** ([0, 4, 7, 12][beat % 4] / 12), 0, step * 0.5, "square", 0.015);
    beat++; bgmT = setTimeout(bgm, step * 1000);
  };

  // 紙吹雪(canvas)。毎フレーム位置を動かし、寿命 l が尽きたら消す
  const cv = $("#fx"), cx = cv.getContext("2d");
  let P = [];
  const fit = () => { cv.width = innerWidth * devicePixelRatio; cv.height = innerHeight * devicePixelRatio; cx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0); };
  fit(); addEventListener("resize", fit);
  const COLS = ["#22e6ff", "#ff2e88", "#ffd23f", "#3dffa2", "#ffffff"];
  const burst = (n, x, y) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 7;
      P.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 3, l: 60 + Math.random() * 40, c: COLS[i % COLS.length], r: 2 + Math.random() * 4 });
    }
  };
  const loop = () => {
    cx.clearRect(0, 0, innerWidth, innerHeight);
    P = P.filter((p) => p.l > 0);
    for (const p of P) { p.x += p.vx; p.y += p.vy; p.vy += 0.18; p.l--; cx.globalAlpha = Math.min(1, p.l / 40); cx.fillStyle = p.c; cx.fillRect(p.x, p.y, p.r, p.r); }
    cx.globalAlpha = 1;
    // ドパの数字は、毎フレーム「本当の値との差の12%」ずつ追いかけてパラパラ増やす
    if (st.playing && st.shown < st.dopa) { st.shown += Math.max(1, (st.dopa - st.shown) * 0.12); if (st.dopa - st.shown < 1) st.shown = st.dopa; $("#dopa").textContent = fmt(st.shown); }
    requestAnimationFrame(loop);
  };
  loop();

  // ポップアップは順番待ちにして1つずつ出す(重なると読めないため)
  let pq = [], pbusy = false;
  const popup = (t, c) => { pq.push([t, c]); if (!pbusy) runPop(); };
  const runPop = () => {
    const x = pq.shift(); if (!x) { pbusy = false; return; }
    pbusy = true; const p = $("#pop"); p.textContent = x[0]; p.style.color = x[1];
    p.classList.remove("go"); void p.offsetWidth; p.classList.add("go");   // offsetWidth を読むとアニメーションを最初からやり直せる
    setTimeout(runPop, 560);
  };
  let tt = null;
  const toast = (t) => { const e = $("#toast"); e.textContent = t; e.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => e.classList.remove("on"), 2200); };
  const flash = (red) => { const f = $("#flash"); f.classList.toggle("red", !!red); f.classList.remove("go"); void f.offsetWidth; f.classList.add("go"); };
  // ===== 選択肢シャッフルの札 =====
  const shuffled = () => !(st.cur && st.cur.kind === "term") && st.order && st.order.some((v, pos) => v !== pos);   // 実際に並びが変わったか(用語は解説に番号がないので札はいらない)
  // 答えたあと、各選択肢の右下に「解説の番号 3」の札を出す(解説は問題冊子の番号で書いてあるため)
  const tagOrig = (q) => {
    if (!shuffled()) return;
    $("#opts").querySelectorAll(".op").forEach((b) => b.append(el("span", "orig", "解説の番号 " + (+b.dataset.i + 1))));
  };

  // ===== あとで調べる印 =====
  // flags … { 問題id: { on:印がついているか, at:最後に押した日時 } }。外したときも消さずに on:false で残す
  //         (クラウド同期で「外した」ことも新しい方として伝えるため)
  const flagged = (q) => !!(S.flags[q.id] && S.flags[q.id].on);
  const setFlag = (q, on) => { S.flags[q.id] = { on, at: new Date().toISOString() }; save(); };
  const renderFlag = () => {
    const b = $("#flag"), on = !!(st.cur && flagged(st.cur));
    b.setAttribute("aria-pressed", String(on));
    b.textContent = on ? "🔖 印あり" : "🔖 あとで調べる";
  };
  const toggleFlag = () => {
    const q = st.cur; if (!q || $("#play").hidden) return;
    const on = !flagged(q); setFlag(q, on); renderFlag();
    toast(on ? "🔖 あとで調べるに入れました(自己分析で見られます)" : "印を外しました");
    tone(on ? 1200 : 600, 0, 0.08, "triangle", 0.07);
  };
  // ===== 問題をコピー(AIに貼って聞くため) =====
  // 選択肢は画面のシャッフル後の並びではなく、問題冊子の順(1〜)に並べ直す。AIとの会話で番号がずれないように
  // 答える前は問題と選択肢だけ。答えたあとは「正解・自分の答え・解説」も足す
  const copyText = (q) => {
    const L = [], term = q.kind === "term", B = isB(q);
    L.push(term ? "基本情報技術者試験の用語「" + T.frontTerm(q.card.term) + "」(" + field(q) + ")"
      : "基本情報技術者試験 " + yearLabel(q) + (B || /科目/.test(yearLabel(q)) ? "" : " 科目A") + " 問" + q.no + "(" + (q.tag || "") + ")");
    L.push("", "【問題】");
    if (q.title) L.push(q.title);
    L.push(q.stem);
    if (q.figure) L.push("", q.figure);
    for (const t of q.tables || []) {   // 表は「 | 」区切りの文字にする
      L.push("");
      if (t.caption) L.push(t.caption);
      if (t.head) L.push(t.head.join(" | "));
      (t.rows || []).forEach((r) => L.push(r.join(" | ")));
    }
    for (const im of q.images || []) L.push("(図あり" + (im.alt ? ":" + im.alt : "") + ")");   // 画像はコピーできないので印だけ
    if (q.code) L.push("", "【プログラム】", q.code);
    if (q.typing) L.push("", "【答え方】この用語の意味を自分の言葉で説明する");
    else {
      L.push("", "【選択肢】");
      q.choices.forEach((c, i) => L.push((i + 1) + ". " + (q.choiceImages && q.choiceImages[i] ? "(図)" + (c || "") : c)));
    }
    const done = st.cur === q && st.lock;   // 答えたあと
    if (done) {
      L.push("");
      if (q.typing) {
        L.push("【正しい意味】" + q.card.meanings.join(" ／ "));
        if (st.typed) L.push("【自分の答え】" + (st.typed.giveUp ? "(わからない)" : st.typed.text));
      } else {
        L.push("【正解】" + (q.answer + 1) + ". " + q.choices[q.answer]);
        if (st.pick != null) L.push("【自分の答え】" + (st.pick < 0 ? "(時間切れ)" : (st.pick + 1) + ". " + q.choices[st.pick]));
      }
      const why = EX[q.id] || q.point;
      if (why) L.push("", "【アプリの解説】", why);
    }
    return L.join("\n");
  };
  const copyQ = async () => {
    const q = st.cur; if (!q || $("#play").hidden) return;
    const text = copyText(q);
    try { await navigator.clipboard.writeText(text); }
    catch (e) {   // 古いブラウザや file:// で clipboard が使えないときの予備
      const ta = el("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0"; document.body.append(ta); ta.select();
      try { document.execCommand("copy"); } catch (_) { /* だめなら何もしない */ } ta.remove();
    }
    toast(st.lock ? "📋 問題・正解・解説をコピーしました。AIに貼って聞いてみよう" : "📋 問題と選択肢をコピーしました(答えは入っていません)");
    tone(1000, 0, 0.06, "triangle", 0.06);
  };
  const stopTimer = () => { clearInterval(st.timerId); st.timerId = null; };
  const shake = () => { const w = $("#wrap"); w.classList.remove("shake"); void w.offsetWidth; w.classList.add("shake"); };

  // ===================================================================
  // 6. デイリークエスト(日付から毎日3つ選ぶ)
  // ===================================================================
  const QP = [
    { t: "10問正解する", goal: 10, ev: "ok" },
    { t: "5コンボを出す", goal: 5, ev: "combo", max: true },
    { t: "一発正解を5問", goal: 5, ev: "first" },
    { t: "セキュリティで2問正解", goal: 2, ev: "ok:セキュリティ" },
    { t: "データベースで2問正解", goal: 2, ev: "ok:データベース" },
    { t: "ネットワークで2問正解", goal: 2, ev: "ok:ネットワーク" },
    { t: "ボスに2回ダメージを与える", goal: 2, ev: "boss" },
    { t: "復習の問題を3問正解", goal: 3, ev: "review" },
    { t: "サビた分野を1問みがく", goal: 1, ev: "rust" },
    { t: "間違えた理由を2回つける", goal: 2, ev: "reflect" },
    { t: "用語を自分の言葉で3つ説明する", goal: 3, ev: "explain" },
    { t: "用語モードで5問正解", goal: 5, ev: "ok:term" },
  ];

  // 間違えた理由と、多かったときのアドバイス(前のアプリの自己分析と同じ分け方)
  const REASONS = [
    { k: "unknown", t: "知らなかった", a: "知らない用語が多いみたい。前のアプリの「用語カード」「用語あてはめ」で、用語と意味をセットで覚えよう。" },
    { k: "confused", t: "似た用語と混同", a: "似た用語の取り違えが多いみたい。間違えた2つを並べて、違いを1行でメモしておくと効く。" },
    { k: "calc", t: "計算ミス", a: "計算ミスが多いみたい。途中式を紙に書いて、単位をそろえてから計算しよう。" },
    { k: "misread", t: "読み違い", a: "読み違いが多いみたい。「適切なもの／適切でないもの」や条件の数字を、指でなぞるつもりで読もう。" },
    { k: "time", t: "時間が足りない", a: "時間が足りないことが多いみたい。科目Bは追う変数を絞って、選択肢を当てはめて消す練習をしよう。" },
    { k: "unclear", t: "解説がわかりにくい", a: "「わかりにくい」問題がたまっている。解説を読み直して、自分の言葉でメモし直そう。" },
  ];
  const RMAP = Object.fromEntries(REASONS.map((r) => [r.k, r]));
  const initQuest = () => {
    const t = today();
    if (S.quest && S.quest.date === t) return;
    let h = 0; for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) >>> 0;   // 日付の文字から数を作る → 同じ日なら同じクエスト
    const pool = QP.map((_, i) => i), pick = [];
    while (pick.length < 3) { h = (h * 1103515245 + 12345) >>> 0; pick.push(pool.splice(h % pool.length, 1)[0]); }
    S.quest = { date: t, list: pick.map((k) => ({ k, p: 0, d: false })), all: false };
    save();
  };
  const questEv = (ev, v = 1) => {
    initQuest();
    for (const q of S.quest.list) {
      const d = QP[q.k];
      if (q.d || d.ev !== ev) continue;
      q.p = d.max ? Math.max(q.p, v) : q.p + v;
      if (q.p >= d.goal) { q.p = d.goal; q.d = true; st.dopa += 50000; popup("クエスト達成!", "#3dffa2"); toast("✔ " + d.t + "  +5万ドパ"); sFan(); }
    }
    if (!S.quest.all && S.quest.list.every((q) => q.d)) {
      S.quest.all = true; st.dopa += 500000; popup("デイリー全クリア!!", "#ffd23f");
      setTimeout(() => { flash(); burst(150, innerWidth / 2, innerHeight * 0.3); }, 400);
    }
    save();
  };

  // ===================================================================
  // 7. タイトル画面
  // ===================================================================
  // きょうの配分:今日解いた問題(rec.last が今日)を数える。記録はクラウド同期で合わさるので、ほかの端末で解いた分も入る
  const MIX_B = 3, MIX_GOAL = 0.4;   // 科目Bは1問を3問分。目安は科目B 4割
  const renderMix = () => {
    const t = today(), na = QA.filter((q) => S.rec[q.id] && S.rec[q.id].last === t).length, nb = QB.filter((q) => S.rec[q.id] && S.rec[q.id].last === t).length;
    const wa = na, wb = nb * MIX_B, all = wa + wb, pb = all ? wb / all : 0;
    let tip = "まだ今日は解いていません。科目A(ノーマル)から始めよう";
    if (all) tip = pb < MIX_GOAL - 0.15 ? "科目Bが少なめ。ボス戦でトレース表を書こう" : pb > MIX_GOAL + 0.15 ? "科目Bがんばってる! 科目Aも少しやろう" : "いい配分です!";
    $("#mix").innerHTML = `<div class="mixbar"><i class="a" style="width:${all ? 100 - pb * 100 : 0}%"></i><i class="b" style="width:${pb * 100}%"></i><b style="left:${100 - MIX_GOAL * 100}%"></b></div>
      <div class="mixtxt"><span>科目A ${na}問</span><span>${tip}</span><span>科目B ${nb}問</span></div>`;
  };
  const renderTitle = () => {
    initQuest();
    renderSlot();
    $("#streak").textContent = streak() + "日";
    // 解いた問題:科目Aと科目Bを2行で(1回でも答えた問題の数)
    const seenOf = (src) => src.filter((q) => S.rec[q.id]).length;
    $("#seen").innerHTML = "<span>A</span> " + seenOf(QA) + "<i>/" + QA.length + "</i><br><span>B</span> " + seenOf(QB) + "<i>/" + QB.length + "</i>";
    $("#best").textContent = S.best ? fmt(S.best) : "0";
    const due = QA.filter((q) => S.rec[q.id] && S.rec[q.id].due <= today()).length;
    $("#normal-desc").textContent = "科目A " + QA.length + "問。ミスしてもドパは減らない。" + (due ? "復習の時期の問題が" + due + "問あります。" : "復習の時期が来た問題とサビた分野から優先して出る。");
    $("#qdate").textContent = S.quest.date;
    renderMix();
    $("#quests").innerHTML = S.quest.list.map((q) => { const d = QP[q.k]; return `<div class="qr${q.d ? " done" : ""}" style="--w:${(q.p / d.goal) * 100}%"><div><span>${q.d ? "✔ " : ""}${d.t}</span><span>${q.p}/${d.goal}</span></div><i></i></div>`; }).join("");
    $("#chips").innerHTML = FIELDS.map((f) => {
      const d = daysAgo(S.fld[f]);
      const cls = d === null ? "" : d >= 21 ? "rust" : "shine";
      const sub = d === null ? "未挑戦" : d >= 21 ? "サビ " + d + "日" : d === 0 ? "きょう解いた" : d + "日前";
      return `<div class="chip ${cls}"><span></span><small>${sub}</small></div>`;
    }).join("");
    $("#chips").querySelectorAll(".chip span").forEach((s, i) => (s.textContent = FIELDS[i]));
    document.querySelectorAll("[data-n]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.n === String(S.n))));
    const nw = Object.keys(S.rec).filter((id) => S.rec[id].w > 0).length;
    const nf = Object.values(S.flags).filter((f) => f.on).length;
    $("#anaHint").textContent = [nf ? "🔖 " + nf + "問" : "", nw ? "苦手 " + nw + "問" : "", "正解率・間違えた理由"].filter(Boolean).join("・");
    $("#bgmBtn").textContent = "BGM:" + (S.bgm ? "ON" : "OFF");
    $("#shufBtn").textContent = "選択肢シャッフル:" + (S.shuf ? "ON" : "OFF");
    $("#assistBtn").textContent = "トレース補助:" + (S.assist ? "ON" : "OFF(本番形式)");
    $("#assistBtn").setAttribute("aria-pressed", String(!!S.assist));
    $("#tmodeBtn").hidden = !canType;   // キーボードのない端末は4択だけ
    $("#tmodeBtn").textContent = "用語の答え方:" + (termTyping() ? "打ち込み" : "4択");
    $("#term-desc").textContent = "用語" + T.cards.length + "語。" + (termTyping() ? "意味を打ち込む(ログイン中はAIが判定、自分の言葉ならボーナス)。" : "4択で意味を選ぶ(はずれは似た用語の意味)。");
    $("#shufBtn").setAttribute("aria-pressed", String(S.shuf));
    $("#bgmBtn").setAttribute("aria-pressed", String(S.bgm));
  };

  const show = (id) => {
    for (const s of ["#title", "#play", "#result", "#analysis"]) $(s).hidden = s !== id;
    $("#hud").hidden = $("#meter").hidden = $("#memoBtn").hidden = id !== "#play";
    if (id !== "#play") closeMemo();
    if (id === "#title") { pq = []; renderTitle(); }   // タイトルに戻ったら、出し残しのポップアップは捨てる
    scrollTo(0, 0);
  };
  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

  // ===================================================================
  // 8. 出題する問題を選ぶ
  // ===================================================================
  // ① 復習の時期が来た問題(連続正解の段が低い=苦手なものから)を最大6割
  // ② まだ解いていない問題(サビた分野を先に)
  // ③ 足りなければ、それ以外からランダム
  const pick = (src, n) => {
    const t = today(), rec = (q) => S.rec[q.id];
    const due = shuffle(src.filter((q) => rec(q) && rec(q).due <= t)).sort((a, b) => rec(a).s - rec(b).s).slice(0, Math.ceil(n * 0.6));
    const fresh = shuffle(src.filter((q) => !rec(q))).sort((a, b) => isRust(field(b)) - isRust(field(a)));
    const out = [...due];
    for (const q of fresh) { if (out.length >= n) break; out.push(q); }
    for (const q of shuffle(src.filter((q) => !out.includes(q)))) { if (out.length >= n) break; out.push(q); }
    return shuffle(out);
  };

  // 科目Aは大分類を「テクノロジ7 : ストラテジ2 : マネジメント1」に寄せて選ぶ(動画の優先順)
  // 1問ずつ、この重みでくじを引いて大分類を決め、そのあと大分類ごとに pick(ランダムなら shuffle)で選ぶ
  const MIX_A = { テクノロジ: 7, ストラテジ: 2, マネジメント: 1 };
  const major = (q) => (q.tag || "").split("：")[0];
  const pickMix = (src, n, random) => {
    const groups = {}; src.forEach((q) => (groups[major(q)] = groups[major(q)] || []).push(q));
    const keys = Object.keys(groups).filter((k) => MIX_A[k]);
    if (!keys.length) return random ? shuffle(src.slice()).slice(0, n) : pick(src, n);   // 大分類がない(しぼり込み後など)ときは今までどおり
    const want = {}; keys.forEach((k) => (want[k] = 0));
    const sum = keys.reduce((a, k) => a + MIX_A[k], 0);
    for (let i = 0; i < n; i++) {   // 重みつきくじを n 回
      let r = Math.random() * sum;
      for (const k of keys) { r -= MIX_A[k]; if (r < 0) { want[k]++; break; } }
    }
    let out = [];
    keys.forEach((k) => { const g = groups[k], m = Math.min(want[k], g.length); out.push(...(random ? shuffle(g.slice()).slice(0, m) : pick(g, m))); });
    if (out.length < n) { const rest = src.filter((q) => !out.includes(q)); out.push(...(random ? shuffle(rest).slice(0, n - out.length) : pick(rest, n - out.length))); }   // 足りない分はほかから
    return shuffle(out);
  };

  // ===================================================================
  // 9. 開始
  // ===================================================================
  const BOSS_HP = 5;   // 普通の正解は1ダメージ、トレース表を2行以上書いてから正解すると2ダメージ
  const BOSSES = ["バグキング", "デッドロック大帝", "メモリリーク将軍", "無限ループ魔王", "ヌルポ伯爵"];
  // m … "normal" / "survival" / "boss" / "drill"(自己分析の苦手問題で特訓)。drill のときは list に問題を渡す
  // mod … スロットで出た { rule:ルール, mult:倍率 }。自由に選んだときは「ふつう・×1」
  // solo … 自己分析から1問だけ解くとき true。間違えても最後にもう一度出さず、終わったら自己分析に戻る
  const start = (m, given, mod, solo) => {
    mod = mod || { rule: "none", mult: 1 };
    if (!ac) try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* 音なしで続ける */ }
    const boss = m === "boss";
    const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));   // a以上b以下の整数をランダムに
    const count = m === "survival" ? rnd(10, 30) : S.n === "r" ? rnd(5, 15) : S.n;
    // ルールで出題の範囲をしぼる
    let srcA = QA, srcB = QB;
    if (mod.rule === "calc") srcA = QA.filter((q) => q.calc);
    if (mod.rule === "weak" && m !== "term") {
      const weak = (src) => src.filter((q) => S.rec[q.id] && S.rec[q.id].w > 0);
      if (weak(QA).length >= 3) srcA = weak(QA); else if (!boss) toast("苦手の記録がまだ少ないので、全体から出します");
      if (weak(QB).length >= 1) srcB = weak(QB);
    }
    // 用語モード:カードを選んでから、4択か打ち込みの「問題の形」にする
    const typed = m === "term" && termTyping();
    let srcT = T.cards;
    if (typed && !(window.DopaSync && window.DopaSync.isLoggedIn())) srcT = srcT.filter((c) => T.keywordsOf(c));   // ログインしていないとAIが使えないので、キーワードで判定できる用語だけ
    if (m === "term" && mod.rule === "weak") { const w = srcT.filter((c) => S.rec[c.id] && S.rec[c.id].w > 0); if (w.length >= 3) srcT = w; else toast("苦手の記録がまだ少ないので、全体から出します"); }
    const list = given ? shuffle(given.slice())
      : m === "term" ? pick(srcT, count).map((c) => (typed ? T.toTyped(c) : T.toChoice(c)))
      : boss ? pick(srcB, BOSS_HP)
      : m === "survival" ? pickMix(srcA, count, true)   // サバイバルは出る問題もランダム(比率だけ寄せる)
      : pickMix(srcA, count);
    // ボス戦に問題を渡したとき(印の問題で特訓など)、HPを削りきれるように足りない分を足す
    if (given && boss && list.length < BOSS_HP) list.push(...pick(QB.filter((q) => !list.includes(q)), BOSS_HP - list.length));
    const lives = mod.rule === "life1" ? 1 : m === "survival" ? 5 : 3;
    st = { m, given, queue: list.slice(), retry: new Set(), miss: [], dopa: 0, shown: 0, combo: 0, max: 0, ok: 0, first: 0, lv: 1, n: 0,
      total: list.length, lock: false, playing: true, bhp: BOSS_HP, life: lives, maxLife: lives, reflected: new Set(),
      rule: mod.rule, mult: mod.mult, lifeMode: boss || m === "survival" || mod.rule === "life1", solo: !!solo };
    $("#bossp").hidden = !boss;
    $("#bsvg").classList.remove("dead", "hit");
    $("#bsvg").style.filter = "hue-rotate(" + (S.wins * 70) % 360 + "deg)";   // 倒すたびにボスの色が変わる
    $("#bname").textContent = BOSSES[S.wins % BOSSES.length];
    B.className = boss ? "bossbg" : "s0";
    show("#play"); next();
    clearTimeout(bgmT); beat = 0; bgm();
    if (boss) { popup("BOSS BATTLE", "#ff2e88"); tone(80, 0, 0.6, "sawtooth", 0.12); }
    else if (!given && (m === "survival" || S.n === "r")) { popup("今回は" + list.length + "問!", "#22e6ff"); sFan(); }
    if (typed) aiPeek();
    if (mod.mult > 1) popup("×" + mod.mult + " スタート!", "#ffd23f");
  };
  const TRACE_READY = 2;   // トレース表がこの行数以上なら「解析OK」
  const stage = () => Math.min(5, Math.floor((st.ok || 0) / 2));   // 演出の段階は「正解数」で決まる → ミスしても下がらない
  const cls = () => "s" + stage() + (st.combo >= 5 ? " fever" : "") + (st.m === "boss" ? " bossbg" : "");

  // ===================================================================
  // 10. 出題(問題文・図・表・プログラム・選択肢を組み立てる)
  // ===================================================================
  let lastMouse = [-99, -99], hoverFrom = [-99, -99];   // 選択肢の水色の枠用:最後のマウスの位置と、問題が出たときの位置
  const el = (tag, cl, text) => { const e = document.createElement(tag); if (cl) e.className = cl; if (text != null) e.textContent = text; return e; };
  const next = () => {
    if (!st.queue.length) return end();
    const q = (st.cur = st.queue.shift());
    clearMemo(); stopTimer();
    st.typed = null; st.judging = false;
    st.lock = false; st.wasRust = isRust(field(q));
    st.wasDue = !!(S.rec[q.id] && S.rec[q.id].due <= today());
    if (!st.retry.has(q)) st.n++;
    const mode = { boss: "ボス戦", normal: "ノーマル", survival: "サバイバル", drill: "特訓", term: q.typing ? "用語・打ち込み" : "用語・4択" }[st.m];
    renderFlag();
    $("#qno").textContent = [st.retry.has(q) ? "解き直し" : "第" + st.n + "問", qLabel(q), field(q) + (st.wasRust ? "(サビ中)" : ""), st.wasDue ? "復習" : "", mode].filter(Boolean).join(" ・ ");

    const body = $("#qbody"); body.innerHTML = "";
    if (q.title) body.append(el("div", "qtitle", q.title));
    body.append(el("div", "stem", q.stem));
    if (q.figure) body.append(el("pre", "fig", q.figure));
    for (const t of q.tables || []) {
      const w = el("div", "tblwrap"), tb = el("table");
      if (t.caption) tb.append(el("caption", "", t.caption));
      if (t.head) { const tr = el("tr"); t.head.forEach((h) => tr.append(el("th", "", h))); tb.append(tr); }
      (t.rows || []).forEach((r) => { const tr = el("tr"); r.forEach((c) => tr.append(el("td", "", c))); tb.append(tr); });
      w.append(tb); body.append(w);
    }
    for (const im of q.images || []) { const i = el("img", "qimg"); i.src = im.src; i.alt = im.alt || ""; if (im.w) i.style.width = im.w + "px"; body.append(i); }
    st.traceRows = 0;
    if (q.code && window.App && window.App.createTrace) {
      // 科目Bのプログラムは、前のアプリの js/trace.js で「触れる」形にする
      // (変数をタップ → トレース表の列に入る、行番号をタップ → 「いまここ」の印)
      const box = el("div", "tracebox"), codeEl = el("div", "tcode"), tableEl = el("div", "ttable");
      const gauge = el("div", "tgauge"); gauge.innerHTML = "<span>解析ゲージ</span><i><b></b></i><em>0行</em>";
      box.append(el("div", "tlabel", S.assist ? "プログラム ・ 変数や if・while をタップするとトレース表に入る ・ 行番号で「いまここ」" : "プログラム ・ 行番号で「いまここ」 ・ トレース表の列は自分で足す(本番形式)"), codeEl,
        el("div", "tlabel", "トレース表"), gauge, tableEl);
      body.append(box);
      window.App.createTrace({ codeEl, tableEl, assist: !!S.assist }).reset(q.code);
    } else if (q.code) body.append(el("pre", "code", q.code));

    // 選択肢は毎回シャッフルする(位置で答えを覚えないように)。st.order[表示の位置] = 問題冊子での番号(0始まり)
    // ボタンの data-i には冊子の番号を入れておくので、正誤判定や解説はそのまま冊子の番号で扱える
    st.order = q.choices.map((_, i) => i);
    if (S.shuf) shuffle(st.order);
    const box = $("#opts"); box.innerHTML = "";
    box.classList.remove("hoverok"); hoverFrom = lastMouse;   // 新しい問題では、マウスを動かすまで枠を出さない
    $("#flag").hidden = q.kind === "term";   // 用語カードは自己分析の一覧に入らないので、印は出さない
    if (q.typing) { renderTyped(q); st.order = [0]; }
    else st.order.forEach((i, pos) => {
      const c = q.choices[i];
      const b = el("button", "op"); b.dataset.i = i;
      b.append(el("span", "n", String(pos + 1)));
      const t = el("span");
      if (q.choiceImages && q.choiceImages[i]) { const im = el("img"); im.src = q.choiceImages[i].src || q.choiceImages[i]; im.alt = c; t.append(im); } else t.textContent = c;
      b.append(t); box.append(b);
    });
    $("#ex").hidden = true; $("#ex").innerHTML = ""; st.wait = false; hud();   // 中身も消す(前の問題のなぞり欄が残ると、キー操作がそっちに取られる)
    // ルール「制限時間」:科目Aは1問30秒、科目Bは3分。0になったら時間切れ(不正解)
    $("#timer").hidden = st.rule !== "time";
    if (st.rule === "time") {
      const lim = (isB(q) ? 180 : q.typing ? 60 : 30) * 1000, t0 = Date.now();
      st.timerId = setInterval(() => {
        const left = 1 - (Date.now() - t0) / lim;
        $("#timer i").style.width = Math.max(0, left * 100) + "%";
        if (left <= 0) { stopTimer(); answer(-1); }
      }, 100);
    }
    $("#play").scrollIntoView({ block: "start" });
  };

  // ===================================================================
  // 10.5 用語の打ち込み(AI判定)
  // ===================================================================
  // 答え方は設定(S.tmode)で選ぶ。キーボードのない端末では、いつも4択
  const termTyping = () => canType && (S.tmode ? S.tmode === "type" : true);
  let aiLeft = null;   // 今日あと何回AIに判定してもらえるか(サーバーの返事の left)

  // AI判定を呼ぶ(サーバーは前のアプリと同じ supabase/functions/judge-term)
  const callJudge = async (body) => {
    const sync = window.DopaSync;
    if (!sync || !sync.isLoggedIn() || navigator.onLine === false) return null;
    const s = await sync.token().catch(() => null);
    if (!s) return null;
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      const res = await fetch(sync.url + "/functions/v1/judge-term", {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + s.access, apikey: sync.key },
        body: JSON.stringify(body),
      });
      const j = await res.json().catch(() => null);
      if (j && typeof j.left === "number") aiLeft = j.left;
      return res.ok ? j : { error: (j && j.error) || String(res.status) };
    } catch (e) { return { error: "network" }; } finally { clearTimeout(timer); }
  };
  const aiPeek = async () => { if (aiLeft === null) { await callJudge({ peek: true }); paintLeft(); } };
  const paintLeft = () => { const h = $("#qbody .thint"); if (h && aiLeft !== null && !h.classList.contains("judging")) h.textContent = "🤖 AIが意味で判定します(自分の言葉でOK) ・ 今日のこり " + aiLeft + "回"; };

  // 打ち込みの欄を出す(4択のボタンの代わり)。#qbody の中に置く
  const renderTyped = (q) => {
    const body = $("#qbody"), f = el("form", "tform"), inp = el("input"), go = el("button", "", "判定!");
    inp.type = "text"; inp.autocomplete = "off"; inp.placeholder = "意味を自分の言葉で(Enterで判定)";
    go.type = "submit";
    const idk = el("button", "idk", "わからない"); idk.type = "button";   // あきらめて見本をなぞる
    const ai = window.DopaSync && window.DopaSync.isLoggedIn();
    const hint = el("div", "thint", ai ? "🤖 AIが意味で判定します(自分の言葉でOK)" : "ログインしていないので、キーワードで判定します(タイトルの「☁ クラウド同期」からログインするとAI判定)");
    f.append(inp, go, idk); body.append(f, hint);
    if (ai) paintLeft();
    f.onsubmit = (e) => { e.preventDefault(); submitTyped(q, inp, go); };
    idk.onclick = () => { idk.disabled = true; submitTyped(q, inp, go, true); };
    setTimeout(() => inp.focus({ preventScroll: true }), 50);
  };

  // 判定:AIが使えればAI、だめならキーワード。待っている間はドラムロール
  // giveUp = 「わからない」を押した。AIには見本だけ作ってもらい、判定はいつも ✗
  const submitTyped = async (q, inp, go, giveUp) => {
    const text = giveUp ? "" : inp.value;
    if (st.lock || st.judging || (!giveUp && !text.trim())) return;
    st.judging = true; inp.disabled = go.disabled = true; stopTimer();
    const kw = giveUp ? null : T.grade(q.card, text);
    let ai = null;
    if (window.DopaSync && window.DopaSync.isLoggedIn()) {
      const h = $("#qbody .thint"); if (h) { h.textContent = "🤖 判定中…"; h.classList.add("judging"); }
      let k = 0; const drum = setInterval(() => tone(140 + (k++ % 8) * 30, 0, 0.06, "square", 0.05), 110);   // ドラムロール
      ai = await callJudge({ term: q.card.term, meaning: q.card.meanings.join(" ／ "), keywords: (T.keywordsOf(q.card) || []).map((w) => w[0]), answer: giveUp ? "わからない" : text });
      clearInterval(drum);
      if (h) h.classList.remove("judging");
      if (st.cur !== q || !st.playing) return;   // 待っている間にやめていたら何もしない
    }
    const aiOk = !!(ai && !ai.error && ["ok", "partial", "ng"].includes(ai.verdict));
    const verdict = giveUp ? "ng" : aiOk ? ai.verdict : kw ? (kw.ok ? "ok" : "ng") : "ng";
    // 自分の言葉ボーナス:AIは◯なのに、キーワードは合格ラインに届いていない(暗記した言葉ではなく、自分の言い方で説明できた)
    st.typed = { text, giveUp: !!giveUp, verdict, ai: aiOk ? ai : null, aiError: ai && !aiOk ? ai.error : null, kw, own: aiOk && verdict === "ok" && !!kw && !kw.ok };
    st.judging = false;
    answer(verdict === "ok" ? q.answer : -2);
  };

  // 解説の上に出す「AIの判定」と「自分の答え」
  const typedBox = (t) => {
    const box = el("div", "tjudge " + t.verdict);
    if (t.ai) {
      if (t.ai.missing && t.ai.missing.length) { const row = el("div", "tchips"); t.ai.missing.forEach((m) => row.append(el("span", "tchip miss", "足りない:" + m))); box.append(row); }
    } else if (t.aiError) box.append(el("p", "tcomment", t.aiError === "limit" ? "🤖 今日のAI判定の上限に達したので、キーワードで判定しました" : "🤖 AIにつながらなかったので、キーワードで判定しました"));
    if (t.own) box.append(el("p", "tcomment good", "キーワードに頼らず、自分の言葉で説明できました!"));
    const mine = el("div", "tmine"); mine.append(el("small", "", "あなたの答え"), el("div", "", t.giveUp ? "(わからない)" : t.text)); box.append(mine);
    if (t.kw) { const row = el("div", "tchips"); t.kw.groups.forEach((g) => row.append(el("span", "tchip " + (g.hit ? "hit" : "miss"), (g.hit ? "✓ " : "✗ ") + g.word))); box.append(row); }
    if (aiLeft !== null && t.ai) box.append(el("small", "tleft", "今日のAI判定 のこり " + aiLeft + "回"));
    return box;
  };

  // なぞって覚える。△✗のとき、AIの短い見本(なければデータの意味を短く切ったもの)を自分で打つ
  // 途中の色つけやミス表示はなし。見本と同じになった瞬間に「できた!」で次へ
  const norm = (s) => String(s).normalize("NFKC").toLowerCase().replace(/[\s。．.、，,]/g, "");
  const modelOf = (q, t) => {
    const m = t && t.ai && t.ai.model && t.ai.model.trim();
    if (m) return m;
    // AIがないときは意味の最初の1文。60字より長ければ、60字までの最後の「、」で切る
    const s = (q.card.meanings[0] || "").split(/[。]/)[0];
    if (s.length <= 60) return s;
    const k = s.lastIndexOf("、", 60);
    return k > 15 ? s.slice(0, k) : s.slice(0, 60);
  };
  const traceBox = (q) => {
    const model = modelOf(q, st.typed), box = el("div", "trace");
    // 見本の文字の上に、打った文字を重ねて書いていく。入力欄そのものは透明にして、見た目は .tmodel で描く
    const area = el("div", "tmodel"), inp = el("input");
    inp.type = "text"; inp.autocomplete = "off"; inp.spellcheck = false; inp.className = "tghost"; inp.setAttribute("aria-label", "見本をなぞって打つ");
    area.append(inp);
    box.append(el("small", "", "✍ 見本の上からなぞって覚えよう(同じになったら完成)"), area);
    const paint = () => {
      area.querySelectorAll("span").forEach((s) => s.remove());
      const v = inp.value;
      area.append(el("span", "tin", v), el("span", "tcaret"), el("span", "trest", model.slice(v.length)));
    };
    paint();
    // 本物の入力欄は見えないので、カーソルはいつも最後に固定する(途中に入ると、BackSpaceで途中の字が消える)
    const toEnd = () => { if (!inp.isComposing) { const n = inp.value.length; inp.setSelectionRange(n, n); } };
    inp.addEventListener("compositionstart", () => (inp.isComposing = true));
    inp.addEventListener("compositionend", () => (inp.isComposing = false));
    ["focus", "select", "keyup", "mouseup"].forEach((ev) => inp.addEventListener(ev, () => setTimeout(toEnd, 0)));
    inp.addEventListener("keydown", (e) => { if (/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(e.key) && !e.isComposing) e.preventDefault(); });   // 矢印でカーソルを動かさない
    area.onclick = () => { inp.focus(); toEnd(); };
    const check = () => {
      if (inp.disabled || norm(inp.value) !== norm(model)) return;
      inp.disabled = true; box.classList.add("done");
      box.append(el("b", "tdone", "できた!"));
      st.dopa += 20000 * st.mult; hud(); save();
      const r = inp.getBoundingClientRect(); burst(60, r.left + r.width / 2, r.top); sFan(); popup("できた! +2万ドパ", "#3dffa2");
      setTimeout(go, 900);
    };
    inp.addEventListener("input", (e) => { paint(); if (!e.isComposing) check(); });
    inp.addEventListener("compositionend", () => setTimeout(check, 0));   // 日本語入力は変換を確定したときに確かめる
    setTimeout(() => inp.focus({ preventScroll: true }), 80);
    return box;
  };

  // ===================================================================
  // 11. 回答
  // ===================================================================
  const answer = (i) => {
    const q = st.cur;
    if (st.lock || !q || i >= q.choices.length) return;   // i が -1 のときは時間切れ、-2 は打ち込みで不正解
    st.lock = true; stopTimer(); st.pick = i >= 0 ? i : i === -1 ? -1 : null;   // コピー用に「自分の答え」を覚えておく(冊子の番号)
    const btnOf = (k) => $("#opts").querySelector('[data-i="' + k + '"]');   // 冊子の番号からボタンを探す
    const boss = st.m === "boss", ok = i === q.answer;
    tagOrig(q);
    const r = (btnOf(i) || $("#opts")).getBoundingClientRect(), x = r.left + r.width / 2, y = Math.min(r.top + r.height / 2, innerHeight - 40);
    mark(q, ok);

    if (ok) {
      const bo = btnOf(i); if (bo) bo.classList.add("ok");
      st.combo++; st.max = Math.max(st.max, st.combo); st.ok++;
      const first = !st.retry.has(q); if (first) st.first++;
      const bonus = Math.random() < (st.rule === "bonus" ? 0.4 : 0.2);   // 20%で当たり(ルール「ボーナス×2」なら40%)
      st.dopa += (100 * 1.6 ** st.combo * (bonus ? 5 : 1) * (boss ? 20 : 1) + st.ok * 500) * st.mult;   // コンボで指数的に増え、スロットの倍率がかかる
      const s = stage(); B.className = cls();
      sOk(st.combo); burst(30 + s * 30, x, y); if (s >= 2) shake();
      if (boss) {
        const analyzed = st.traceRows >= TRACE_READY;
        st.bhp -= analyzed ? 2 : 1; sHit();
        if (analyzed) { st.dopa += 200000; popup("解析済み! 2ダメージ", "#3dffa2"); setTimeout(sHit, 120); }
        const b = $("#bsvg"); b.classList.remove("hit"); void b.getBoundingClientRect(); b.classList.add("hit");
        const d = $("#dmg"); d.textContent = analyzed ? "−2 解析HIT!" : (st.combo >= 2 ? "CRITICAL " : "") + "HIT!"; d.classList.remove("go"); void d.offsetWidth; d.classList.add("go");
        const br = b.getBoundingClientRect(); burst(60, br.left + 55, br.top + 55);
        questEv("boss");
      }
      if (st.wasRust) { popup("サビ落とし!", "#f0a060"); st.dopa += 30000; questEv("rust"); }
      // 打ち込みで、キーワードはあまり入っていないのにAIが◯ = 丸暗記ではなく自分の言葉で説明できた
      if (q.typing) {
        questEv("explain");
        if (st.typed && st.typed.own) { st.dopa += (100 * 1.6 ** st.combo + st.ok * 500) * 2 * st.mult; popup("自分の言葉ボーナス ×3!!", "#ffd23f"); sBonus(); flash(); }
      }
      if (bonus) { sBonus(); flash(); for (let k = 0; k < 3; k++) setTimeout(() => burst(70, Math.random() * innerWidth, innerHeight * 0.35), k * 120); popup("ボーナス×5!!", "#ffd23f"); }
      else popup(st.combo >= 8 ? "ドパ確!!" : st.combo >= 5 ? "FEVER!" : st.combo >= 3 ? "GREAT!" : "NICE!", ["#22e6ff", "#3dffa2", "#ff2e88", "#ffd23f"][Math.min(3, s)]);
      if (st.ok % 3 === 0) { st.lv++; setTimeout(() => { popup("LV " + st.lv + " UP!", "#3dffa2"); sFan(); burst(100, innerWidth / 2, innerHeight * 0.4); }, 300); }
      S.fld[field(q)] = today();
      if (q.kind === "term") questEv("ok:term");
      questEv("ok"); questEv("ok:" + field(q)); if (first) questEv("first"); questEv("combo", st.combo); if (st.wasDue) questEv("review");
      save(); hud();
      if (boss && st.bhp <= 0) {
        st.won = true; S.wins++; save();
        setTimeout(() => { $("#bsvg").classList.add("dead"); flash(); sFan(); for (let k = 0; k < 8; k++) setTimeout(() => burst(90, Math.random() * innerWidth, Math.random() * innerHeight * 0.6), k * 150); popup("ボス撃破!!", "#ffd23f"); }, 500);
      }
      // 科目Bは正解しても「解き方のポイント」を読んでから進む。科目Aはテンポ重視で自動で次へ
      if (boss || q.typing || st.solo) showEx(q, true, st.won);   // 1問だけ解くときも、正解したら解説を読んでから戻る   // 打ち込みは正解でもAIのひとことと意味を見てから進む
      else setTimeout(next, (s >= 3 ? 900 : 650) + (st.ok % 3 === 0 ? 500 : 0));
    } else {
      if (i >= 0) btnOf(i).classList.add("ng");
      else if (i === -1) popup("時間切れ!", "#ff5a5a");
      else popup(st.typed && st.typed.giveUp ? "覚えよう!" : st.typed && st.typed.verdict === "partial" ? "おしい!" : "ちがう!", st.typed && st.typed.giveUp ? "#ffd23f" : "#ff5a5a");
      const ba = btnOf(q.answer); if (ba) ba.classList.add("ok");
      if (st.rule === "keep") toast("コンボ保護! コンボはそのまま");   // ルール「コンボ保護」はミスしてもコンボが切れない
      else st.combo = 0;
      if (!st.miss.includes(q)) st.miss.push(q);
      B.className = cls(); sNg();
      const lifeMode = st.lifeMode;
      if (lifeMode) { st.life--; flash(true); shake(); popup(st.life > 0 ? (boss ? "ダメージを受けた!" : "ミス! のこり♥" + st.life) : "力尽きた…", "#ff5a5a"); }
      if (st.m !== "survival" && !st.solo) { st.retry.add(q); st.queue.push(q); }   // ノーマル・ボスは、間違えた問題を最後にもう一度出す
      save(); hud();
      showEx(q, false, lifeMode && st.life <= 0);
    }
  };

  // 解説の欄。科目Aは explanations.js、科目Bは問題データの point を出す
  const showEx = (q, ok, over) => {
    const ex = $("#ex"); ex.hidden = false; ex.innerHTML = "";
    const head = el("div");
    if (q.typing) {
      const v = (st.typed && st.typed.verdict) || (ok ? "ok" : "ng");
      head.append(el("b", ok ? "good" : "", st.typed && st.typed.giveUp ? "🤔 わからない → 見本で覚えよう" : { ok: "◯ 合っています!", partial: "△ おしい!", ng: "✗ ちがいます" }[v]));
    } else if (ok) head.append(el("b", "good", "正解!"));
    else if (q.kind === "term") { head.append(el("b", "", "おしい!")); head.append(" 正解は「" + q.choices[q.answer] + "」"); }
    else { head.append(el("b", "", "おしい!")); head.append(" 正解は " + (st.order.indexOf(q.answer) + 1) + "「" + q.choices[q.answer] + "」"); }
    ex.append(head);
    const why = EX[q.id] || q.point;
    if (q.typing && st.typed) {
      // 打ち込みはすっきり:AIのひとこと → (△✗なら)なぞる → 残りは「くわしく」にしまう
      const c = !st.typed.giveUp && st.typed.ai && st.typed.ai.comment;   // わからないのときは、AIのひとことは出さない
      if (c) ex.append(el("p", "tcomment", "🤖 " + c));
      if (!ok) ex.append(traceBox(q));
      const more = el("details", "tmore"); more.append(el("summary", "", "くわしく(意味・語源・自分の答え)"));
      more.append(typedBox(st.typed));
      // 「くわしく」を開け閉めしても、なぞっている途中なら入力欄に戻す(戻さないとキーが M=メモ・Enter=次へ に取られる)
      more.addEventListener("toggle", () => { const g = ex.querySelector(".trace:not(.done) .tghost"); if (g) g.focus({ preventScroll: true }); });
      if (why) more.append(el("div", "why", why));
      if (!ok) more.append(reasonBox(q));
      ex.append(more);
    } else {
      if (why) ex.append(el("div", "why", (q.code && !EX[q.id] ? "解き方のポイント：" : "") + why));
      if (shuffled()) ex.append(el("div", "orig-note", "※ 選択肢はシャッフルしています。解説の番号は問題冊子の番号で、各選択肢の右下の札と対応しています"));
      if (!ok) ex.append(reasonBox(q));
    }
    const btn = el("button", "", q.typing && !ok ? "とばす" : over || st.won ? "結果を見る(Enter)" : "次へ(Enter)"); btn.id = "next";
    if (q.typing && !ok) btn.classList.add("skip");
    btn.onclick = go; ex.append(btn);
    st.wait = true; st.over = over || st.won;
    ex.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };
  // 「なぜ間違えた?」の欄。理由はワンタップ、メモは任意。理由をつけると振り返りボーナス
  const reasonBox = (q) => {
    const box = el("div", "reasons"), note = S.notes[q.id] || {};
    box.append(el("p", "", "なぜ間違えた?(タップで記録)"));
    const row = el("div", "rbtns");
    REASONS.forEach((r) => {
      const b = el("button", "", r.t); b.type = "button";
      b.setAttribute("aria-pressed", String(note.r === r.k));
      b.onclick = () => {
        const n = (S.notes[q.id] = S.notes[q.id] || {});
        const firstTime = !st.reflected.has(q.id);   // ボーナスは1問につき1プレイ1回まで
        n.r = r.k; n.at = today();
        row.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        if (firstTime) { st.reflected.add(q.id); st.dopa += 10000; toast("振り返りボーナス +1万ドパ"); tone(880, 0, 0.12, "triangle", 0.08); questEv("reflect"); }
        save();
      };
      row.append(b);
    });
    box.append(row);
    const ta = el("textarea"); ta.placeholder = "メモ(任意)：たとえば「ハブとスイッチを逆に覚えてた」";
    ta.value = note.t || "";
    ta.oninput = () => { const n = (S.notes[q.id] = S.notes[q.id] || {}); n.t = ta.value; n.at = today(); save(); };
    box.append(ta);
    return box;
  };

  const go = () => { if (!st.wait) return; st.wait = false; st.over ? end() : next(); };

  const hud = () => {
    $("#combo").textContent = st.combo; $("#lv").textContent = "LV " + st.lv;
    $("#multLbl").textContent = st.mult > 1 ? "×" + st.mult : "";
    $("#left").textContent = st.m === "boss" ? "HP " + Math.max(0, st.bhp) : st.queue.length + (st.wait ? 0 : 1);
    $("#meter i").style.width = Math.min(100, (st.combo / 15) * 100) + "%";
    $("#bhp i").style.width = (Math.max(0, st.bhp) / BOSS_HP) * 100 + "%";
    const hearts = "♥".repeat(Math.max(0, st.life)) + "♡".repeat(st.maxLife - Math.max(0, st.life));
    $("#hearts").textContent = hearts;
    $("#slife").hidden = st.m !== "survival"; $("#slife").textContent = hearts;
  };

  // ===================================================================
  // 12. 結果
  // ===================================================================
  const end = () => {
    st.playing = false; st.wait = false; clearTimeout(bgmT); stopTimer();
    if (st.solo) {   // 1問だけ解いたときは、結果画面を出さずに自己分析の同じタブへ戻る
      B.className = "s0"; show("#analysis"); renderAnalysis();
      toast(st.ok ? "⭕ 正解! 自己分析に戻りました" : "❌ まちがい… 復習に入れました");
      return;
    }
    if (st.n >= 3 || st.m === "boss") { S.spins++; save(); setTimeout(() => toast("🎰 スピン +1回(のこり" + S.spins + "回)"), 700); }   // 遊ぶ → 回す → 遊ぶ のループ
    B.className = "s0"; show("#result");
    const boss = st.m === "boss", answered = st.n || 1;
    $("#rt").textContent = boss ? (st.won ? "ボス撃破!!" : "ボスに負けた…") : st.m === "survival" ? (st.life > 0 ? "サバイバル突破!" : st.ok + "問正解で力尽きた…") : st.first === st.total ? "全問一発正解!" : "クリア!";
    $("#r1").textContent = fmt(st.dopa); $("#r2").textContent = st.max;
    $("#r3").textContent = Math.round((st.first / answered) * 100) + "%";
    $("#r4").textContent = st.ok + " / " + st.total;
    const wk = $("#wk"); wk.innerHTML = "";
    if (st.miss.length) {
      wk.append(el("div", "", "間違えた問題(次から優先して復習に出ます)")); wk.firstChild.style.fontWeight = "700";
      const ul = el("ul"); ul.id = "weak";
      st.miss.forEach((q) => ul.append(el("li", "", qLabel(q) + "(" + field(q) + ")" + (q.title ? " " + q.title : ""))));
      wk.append(ul);
    }
    if (st.dopa > (S.best || 0)) { S.best = st.dopa; save(); }
    if (st.won || st.first === st.total || st.ok >= 10 || (st.m === "survival" && st.life > 0)) { sFan(); for (let k = 0; k < 6; k++) setTimeout(() => burst(80, Math.random() * innerWidth, innerHeight * 0.3), k * 180); }
  };

  // ===================================================================
  // 12.5 ドパスロット
  // ===================================================================
  // リールは左から「モード」「ルール」「倍率」。[値, 表示名, 出やすさ(重み)]
  const MODES = [["normal", "ノーマル", 45], ["survival", "サバイバル", 20], ["boss", "ボス戦", 20], ["term", "用語", 15]];
  const RULES = [["none", "ふつう", 30], ["life1", "ライフ1", 10], ["calc", "計算だけ", 12], ["weak", "苦手だけ", 15], ["keep", "コンボ保護", 12], ["bonus", "ボーナス×2", 12], ["time", "制限時間", 9]];
  const MULTS = [[1, 40], [2, 30], [3, 18], [5, 9], [10, 3]];
  const RUSH_MULTS = [[5, 50], [10, 35], [20, 15]];   // ドパラッシュ中は倍率が高いものだけ
  const TENJO = 30, RUSH_P = 1 / 12, RUSH_N = 3;      // 天井30回、ラッシュ突入は1/12、ラッシュは3回続く
  // 名前つきの役(上から順に当てはまるか調べる)
  const YAKU = [
    [(t) => t.mult >= 20, "ドパ神降臨"],
    [(t) => t.m === "boss" && t.rule === "life1", "背水の陣"],
    [(t) => t.m === "survival" && t.rule === "keep", "不屈の魂"],
    [(t) => t.rule === "weak" && t.mult >= 5, "弱点特攻"],
    [(t) => t.rule === "calc" && t.mult >= 3, "計算マスター"],
    [(t) => t.rule === "time" && t.mult >= 3, "タイムアタック"],
    [(t) => t.mult >= 10, "激アツ"],
    [(t) => t.mult >= 5, "アツい"],
  ];
  // 重みつきのくじ引き:重みの合計の中から乱数を引いて、どこに落ちたかで決める
  const wpick = (list, w) => { let r = Math.random() * list.reduce((a, x) => a + w(x), 0); for (const x of list) { r -= w(x); if (r < 0) return x; } return list[list.length - 1]; };
  const modeName = (k) => MODES.find((x) => x[0] === k)[1];
  const ruleName = (k) => RULES.find((x) => x[0] === k)[1];
  const yakuName = (t) => (YAKU.find(([f]) => f(t)) || [0, ""])[1];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const roll = () => {
    const inRush = S.rush > 0;
    const enter = !inRush && (S.tenjo + 1 >= TENJO || Math.random() < RUSH_P);   // 天井に届いたら必ず突入
    const m = wpick(MODES, (x) => x[2])[0];
    const rule = wpick(RULES.filter((r) => !((m === "boss" || m === "term") && r[0] === "calc")), (x) => x[2])[0];   // 科目Bと用語に計算問題の印はないので外す
    const mult = enter ? 10 : wpick(inRush ? RUSH_MULTS : MULTS, (x) => x[1])[0];
    return { m, rule, mult, enter };
  };

  let spinning = false;
  const reels = () => [0, 1, 2].map((i) => $("#reel" + i));
  const showTicket = (t) => {
    const rs = reels();
    rs[0].firstChild.textContent = modeName(t.m); rs[1].firstChild.textContent = ruleName(t.rule); rs[2].firstChild.textContent = "×" + t.mult;
    rs[2].className = "reel" + (t.mult >= 5 ? " hot m" + Math.min(t.mult, 20) : "");
    const name = yakuName(t);
    $("#yaku").textContent = (name ? "「" + name + "」 " : "") + modeName(t.m) + " × " + ruleName(t.rule) + " × " + t.mult + "倍";
  };
  const renderSlot = () => {
    $("#spins").textContent = "のこり " + S.spins + " 回";
    $("#spin").disabled = spinning || S.spins <= 0;
    $("#tenjo").textContent = S.rush > 0 ? "ドパラッシュ中! あと" + S.rush + "回" : "天井まで あと" + (TENJO - S.tenjo) + "回";
    B.classList.toggle("rush", S.rush > 0);
    $("#ticket").hidden = !S.ticket || spinning;
    if (S.ticket && !spinning) showTicket(S.ticket);
    else if (!spinning) $("#yaku").textContent = S.spins > 0 ? "" : "遊ぶとスピンが1回もらえる(毎日+1回も)";
  };

  const spin = async () => {
    if (spinning || S.spins <= 0) return;
    if (!ac) try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { /* 音なし */ }
    const t = roll();
    spinning = true; S.spins--; S.ticket = null;
    if (S.rush > 0) S.rush--;
    if (t.enter) S.rush = RUSH_N;
    S.tenjo = t.enter || t.mult >= 10 ? 0 : S.tenjo + 1;   // 激アツが出たら天井はリセット
    save();
    // 回している間は、天井やラッシュの表示を変えない(結果が先にバレないように)
    $("#spins").textContent = "のこり " + S.spins + " 回"; $("#spin").disabled = true; $("#ticket").hidden = true; $("#yaku").textContent = "";
    const rs = reels(), hot = t.mult >= 5;
    const faces = [MODES.map((x) => x[1]), RULES.map((x) => x[1]), (t.enter || S.rush > 0 ? RUSH_MULTS : MULTS).map((x) => "×" + x[0])];
    const final = [modeName(t.m), ruleName(t.rule), "×" + t.mult];
    rs.forEach((r) => (r.className = "reel spin"));
    // 回っている間は、絵柄を高速で入れ替えるだけ(本当の結果は最初に決めてある)
    const iv = setInterval(() => {
      rs.forEach((r, i) => { if (r.classList.contains("spin")) r.firstChild.textContent = faces[i][(Math.random() * faces[i].length) | 0]; });
      tone(300 + Math.random() * 200, 0, 0.03, "square", 0.02);
    }, 70);
    const stopReel = (i) => {
      rs[i].className = "reel stop" + (i === 2 && hot ? " hot m" + Math.min(t.mult, 20) : "");
      rs[i].firstChild.textContent = final[i]; tone(500 + i * 150, 0, 0.08, "square", 0.06);
    };
    await wait(700); stopReel(0);
    await wait(400); stopReel(1);
    if (hot) {   // リーチ演出:最後のリールだけ長く回し、心臓の音を鳴らす
      rs[2].classList.add("reach"); popup(t.enter ? "!?!?" : "リーチ!", "#ff2e88");
      for (let k = 0; k < 8; k++) setTimeout(() => tone(110, 0, 0.09, "sine", 0.18), k * 250);
      await wait(2000);
    } else await wait(400);
    clearInterval(iv); stopReel(2);
    if (hot) { flash(); burst(120, innerWidth / 2, innerHeight * 0.3); sFan(); }
    if (t.enter) {
      popup("7 7 7", "#ffd23f"); popup("ドパラッシュ突入!!", "#ff2e88"); sBonus();
      for (let k = 0; k < 6; k++) setTimeout(() => burst(90, Math.random() * innerWidth, innerHeight * 0.4), k * 160);
    }
    S.ticket = { m: t.m, rule: t.rule, mult: t.mult }; save();
    spinning = false; renderSlot();
  };
  const playTicket = () => { const t = S.ticket; if (!t) return; S.ticket = null; save(); start(t.m, null, t); };

  // 毎日はじめて開いたときに、スピンを1回プレゼント
  if (S.spinDay !== today()) { if (S.spinDay) S.spins++; S.spinDay = today(); save(); }

  // ===================================================================
  // 13. 手書きメモ
  // ===================================================================
  // 画面全体(ページの高さぶん)を半透明のキャンバスでおおう。問題を透かして見ながら書ける
  // キャンバスがページの上に乗っているので、メモを閉じるまで後ろのボタンは押せない
  // ページと一緒にスクロールするので、書いた線は問題文の位置からずれない
  const memo = { open: false, pen: false, tool: "pen", draw: false, x: 0, y: 0, scroll: null, sy: 0 };   // scroll = いまスクロールに使っている指の id
  const mv = $("#memo"), mc = $("#mcv"), mx = mc.getContext("2d");
  const DPR = Math.min(2, devicePixelRatio || 1);   // 高解像度の画面でも重くなりすぎないよう2倍まで
  const sizeMemo = () => {
    const w = document.documentElement.clientWidth, h = document.documentElement.scrollHeight;
    if (mc.width === Math.round(w * DPR) && mc.height === Math.round(h * DPR)) return;
    const old = document.createElement("canvas"); old.width = mc.width; old.height = mc.height;
    if (mc.width && mc.height) old.getContext("2d").drawImage(mc, 0, 0);   // 大きさを変える前の絵を写しておく
    mc.width = Math.round(w * DPR); mc.height = Math.round(h * DPR);
    mc.style.width = w + "px"; mc.style.height = h + "px"; mv.style.height = h + "px";
    if (old.width && old.height) mx.drawImage(old, 0, 0);
  };
  const openMemo = () => {
    if (memo.open || $("#play").hidden) return;
    memo.open = true; mv.hidden = false; $("#mbar").hidden = false; $("#memoBtn").hidden = true;
    sizeMemo();
  };
  const closeMemo = () => {
    memo.open = false; memo.draw = false; mv.hidden = true; $("#mbar").hidden = true;
    $("#memoBtn").hidden = $("#play").hidden;
  };
  const clearMemo = () => mx.clearRect(0, 0, mc.width, mc.height);
  const setTool = (t) => { memo.tool = t; document.querySelectorAll("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === t))); };

  // ペンを1回でも使ったら、指はスクロール用にする(書いている手のひらが当たっても線にならない)
  // 前は touch-action を "pan-x pan-y" に変えてブラウザにスクロールさせていたが、iPad では Apple Pencil にも効いてしまい、
  // 書こうとすると画面が上下に動いた。なので touch-action はずっと none のまま、指のスクロールは自分で動かす
  const capture = (id) => { try { mc.setPointerCapture(id); } catch (_) { /* もう離れた指などはつかめなくても書ける */ } };
  mc.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "pen") memo.pen = true;
    if (e.pointerType === "touch" && memo.pen) { memo.scroll = e.pointerId; memo.sy = e.clientY; capture(e.pointerId); return; }
    memo.draw = true; memo.x = e.offsetX; memo.y = e.offsetY;
    capture(e.pointerId);
    line(e.offsetX + 0.01, e.offsetY);   // 点だけ打ったときも見えるように
  });
  mc.addEventListener("pointermove", (e) => {
    if (e.pointerId === memo.scroll) { scrollBy(0, memo.sy - e.clientY); memo.sy = e.clientY; return; }   // 指で動かした分だけページを動かす
    if (memo.draw) line(e.offsetX, e.offsetY);
  });
  // 念のため:Apple Pencil の触れ方(touchType "stylus")では、ブラウザのスクロールを止める
  const noPenScroll = (e) => { if ([...e.touches].some((t) => t.touchType === "stylus")) e.preventDefault(); };
  mc.addEventListener("touchstart", noPenScroll, { passive: false });
  mc.addEventListener("touchmove", noPenScroll, { passive: false });
  const stop = (e) => { memo.draw = false; if (e && e.pointerId === memo.scroll) memo.scroll = null; };
  mc.addEventListener("pointerup", stop); mc.addEventListener("pointercancel", stop);
  const line = (x, y) => {
    const er = memo.tool === "eraser";
    mx.globalCompositeOperation = er ? "destination-out" : "source-over";   // 消しゴムは「描いた所を透明にする」描き方
    mx.strokeStyle = "#ffe66d"; mx.lineWidth = (er ? 28 : 3) * DPR; mx.lineCap = mx.lineJoin = "round";
    mx.beginPath(); mx.moveTo(memo.x * DPR, memo.y * DPR); mx.lineTo(x * DPR, y * DPR); mx.stroke();
    memo.x = x; memo.y = y;
  };
  $("#memoBtn").onclick = openMemo;
  $("#mclose").onclick = closeMemo;
  $("#mclear").onclick = clearMemo;
  document.querySelectorAll("[data-tool]").forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
  addEventListener("resize", () => { if (memo.open) sizeMemo(); });

  // ===================================================================
  // 14. 自己分析
  // ===================================================================
  const MIN = 5, STRONG = 0.8, WEAK = 0.6;   // 判定には5回以上の解答が必要。80%以上で得意、60%未満で苦手
  const pct = (c, a) => (a ? Math.round((c / a) * 100) : 0);
  const ALL = QA.concat(QB);
  const BY_ID = new Map(ALL.map((q) => [q.id, q]));
  const shortQ = (q) => { const t = q.title || q.stem.split("\n")[0]; return t.length > 50 ? t.slice(0, 50) + "…" : t; };

  // 自己分析はタブで切り替える。最後に見たタブはこの端末に覚えておく(同期はしない)
  const ANA_TABS = [["field", "分野・解いた数"], ["term", "用語"], ["weak", "苦手"], ["flag", "🔖 あとで"], ["memo", "理由・メモ"]];
  let anaTab = "field";
  try { anaTab = localStorage.getItem("dopa-fe:anaTab") || "field"; } catch (e) { /* 使えなければ最初のタブ */ }
  // 苦手・あとで調べるの1問を押したときに開く欄:「この問題を解く」「答えと解説を見る」
  const peekOf = (q) => {   // 解かずに読む:問題文・表・プログラム・選択肢(冊子の順)・正解・解説
    const box = el("div", "peek");
    if (q.title) box.append(el("b", "", q.title));
    box.append(el("div", "stem", q.stem));
    if (q.figure) box.append(el("pre", "fig", q.figure));
    for (const t of q.tables || []) {
      const w = el("div", "tblwrap"), tb = el("table");
      if (t.head) { const tr = el("tr"); t.head.forEach((h) => tr.append(el("th", "", h))); tb.append(tr); }
      (t.rows || []).forEach((r) => { const tr = el("tr"); r.forEach((c) => tr.append(el("td", "", c))); tb.append(tr); });
      w.append(tb); box.append(w);
    }
    for (const im of q.images || []) { const i = el("img", "qimg"); i.src = im.src; i.alt = im.alt || ""; box.append(i); }
    if (q.code) box.append(el("pre", "code", q.code));
    const ol = el("ol", "peekc");
    q.choices.forEach((c, i) => ol.append(el("li", i === q.answer ? "ans" : "", (q.choiceImages && q.choiceImages[i] ? "(図)" : "") + c)));
    box.append(ol, el("div", "peeka", "正解:" + (q.answer + 1)));
    const why = EX[q.id] || q.point;
    if (why) box.append(el("div", "why", why));
    return box;
  };
  const openRow = (li, q) => {
    li.classList.add("openable");
    const acts = el("div", "qacts"); acts.hidden = true;
    const solve = el("button", "", isB(q) ? "この問題を解く(トレース表つき)" : "この問題を解く");
    const look = el("button", "sub", "答えと解説を見る");
    let peek = null;
    solve.onclick = (e) => { e.stopPropagation(); start("drill", [q], null, true); };
    look.onclick = (e) => {
      e.stopPropagation();
      if (peek) { peek.remove(); peek = null; look.textContent = "答えと解説を見る"; return; }
      peek = peekOf(q); acts.append(peek); look.textContent = "答えと解説を閉じる";
    };
    acts.append(solve, look);
    li.append(acts);
    li.addEventListener("click", (e) => { if (e.target.closest("button, .peek")) return; acts.hidden = !acts.hidden; li.classList.toggle("open", !acts.hidden); });
  };

  // 用語の覚えた状況:「何回続けて正解しているか」(rec.s)で4段階に分ける。間違えると s は0に戻る
  const TERM_LV = [
    ["shaky", "🤔 あやしい", "最後に答えたとき間違えた", true],
    ["good", "✅ 覚えてそう", "1〜2回続けて正解", true],
    ["perfect", "🏆 完璧", "3回以上続けて正解", false],
    ["new", "⬜ まだ", "用語モードで一度も出ていない", false],
  ];   // [キー, 名前, 説明, 最初から開いておくか]
  const termLv = (c) => { const r = S.rec[c.id]; return !r ? "new" : r.s >= 3 ? "perfect" : r.s >= 1 ? "good" : "shaky"; };
  const renderTermTab = (body) => {
    const groups = { shaky: [], good: [], perfect: [], new: [] };
    T.cards.forEach((c) => groups[termLv(c)].push(c));
    // 上に4つの数と、割合のバー
    const sum = el("div", "tsum"), bar = el("div", "tlvbar");
    ["perfect", "good", "shaky", "new"].forEach((k) => {
      const lv = TERM_LV.find((x) => x[0] === k), n = groups[k].length;
      const d = el("div", "t-" + k); d.append(el("small", "", lv[1]), el("b", "", String(n))); sum.append(d);
      const i = el("i", "t-" + k); i.style.width = (n / T.cards.length) * 100 + "%"; bar.append(i);
    });
    body.append(sum, bar);
    // あやしい用語だけで用語モード(多すぎると大変なので20語まで)
    const shaky = groups.shaky.filter((c) => !(termTyping() && !(window.DopaSync && window.DopaSync.isLoggedIn())) || T.keywordsOf(c));
    const go = el("button", "drill", shaky.length ? "🤔 あやしい用語" + Math.min(20, shaky.length) + "語で用語モード" : "あやしい用語はありません");
    go.disabled = !shaky.length;
    go.onclick = () => start("term", shuffle(shaky.slice()).slice(0, 20).map((c) => (termTyping() ? T.toTyped(c) : T.toChoice(c))));
    body.append(go);
    // 段階ごとの一覧(あやしい → 覚えてそう → 完璧 → まだ)。押すと意味・語源などが開く
    TERM_LV.forEach(([k, name, desc, open]) => {
      const list = groups[k];
      if (k !== "new") list.sort((a, b) => (S.rec[b.id].w - S.rec[a.id].w) || a.term.localeCompare(b.term, "ja"));
      const d = el("details", "tgroup t-" + k); d.open = open && list.length > 0;
      d.append(el("summary", "", name + " " + list.length + "語 ・ " + desc));
      const ul = el("ul", "wlist tlist");
      // 「まだ」は数が多いので、開いたときに初めて中身を作る(最初の表示を軽くするため)
      const fill = () => {
        if (ul.childElementCount) return;
        list.forEach((c) => {
          const r = S.rec[c.id], li = el("li", "openable");
          li.append(el("b", "", T.frontTerm(c.term)));
          li.append(el("small", "", (r ? "正解 " + r.c + " / " + (r.c + r.w) + "回 ・ " : "") + field(c)));
          const more = el("div", "tmeaning"); more.hidden = true;
          li.onclick = () => {
            if (!more.childElementCount) more.append(el("div", "why", T.explainText(c)));   // 意味・語源・まちがえやすい用語
            more.hidden = !more.hidden; li.classList.toggle("open", !more.hidden);
          };
          li.append(more); ul.append(li);
        });
      };
      if (d.open) fill();
      d.addEventListener("toggle", () => { if (d.open) fill(); });
      d.append(ul); body.append(d);
    });
  };

  const renderAnalysis = () => {
    const root = $("#anaBody"); root.innerHTML = "";
    let body = root;   // いま書き込む場所。下でタブの中身(P.field など)に切りかえていく
    const done = ALL.filter((q) => S.rec[q.id]);
    if (!Object.keys(S.rec).length) { body.append(el("p", "note", "まだ記録がありません。ノーマルかボス戦を1回遊ぶと、ここに分析が出ます。")); return; }

    // --- 全体 ---
    let c = 0, w = 0; done.forEach((q) => { c += S.rec[q.id].c; w += S.rec[q.id].w; });
    const due = done.filter((q) => S.rec[q.id].due <= today()).length;
    const sum = el("div", "stats");
    [["解答数", c + w], ["正解率", pct(c, c + w) + "%"], ["解いた問題", done.length + " / " + ALL.length], ["復習待ち", due + "問"]].forEach(([k, v]) => {
      const d = el("div"); d.append(el("small", "", k), el("b", "", String(v))); sum.append(d);
    });
    root.append(sum);

    // --- タブ ---
    const nWeak = done.filter((q) => S.rec[q.id].w > 0).length, nFlag = ALL.filter(flagged).length;
    const tabs = el("div", "anatabs"), P = {};
    ANA_TABS.forEach(([k, t]) => {
      const b = el("button", "", t + (k === "weak" && nWeak ? " " + nWeak : k === "flag" && nFlag ? " " + nFlag : ""));
      b.setAttribute("aria-pressed", String(k === anaTab));
      b.onclick = () => { anaTab = k; try { localStorage.setItem("dopa-fe:anaTab", k); } catch (e) { /* 覚えられなくてもOK */ } renderAnalysis(); };
      tabs.append(b);
      P[k] = el("div", "anapane"); P[k].hidden = k !== anaTab;
    });
    root.append(tabs, ...Object.values(P));

    // --- 分野ごと:解いた数と正解率 ---
    // 科目Aは全分野(まだ解いていない分野も)、科目Bは「アルゴリズム」「情報セキュリティ」に分けて出す
    body = P.field;
    const groupOf = (q) => (isB(q) ? "科目B " + field(q) : field(q));
    const per = new Map();
    ALL.forEach((q) => {
      const g = groupOf(q), a = per.get(g) || { f: g, label: field(q), b: isB(q), c: 0, n: 0, seen: 0, total: 0 };
      a.total++;
      const r = S.rec[q.id];
      if (r) { a.seen++; a.c += r.c; a.n += r.c + r.w; }
      per.set(g, a);
    });
    const listOf = (b) => [...per.values()].filter((r) => r.b === b)
      .sort((x, y) => (!x.n - !y.n) || (x.n && y.n ? x.c / x.n - y.c / y.n : 0));   // 解いた分野は苦手な順、まだの分野は最後
    const fieldBars = (rows) => {
      const bars = el("div", "bars");
      rows.forEach((r) => {
        const rate = r.n ? r.c / r.n : 0, judged = r.n >= MIN;
        const kind = judged && rate >= STRONG ? "strong" : judged && rate < WEAK ? "weak" : "";
        const b = el("div", "bar fbar " + kind), lb = el("div", "lb", r.label);   // 見出しで科目A/Bがわかるので、名前は分野だけ
        if (kind) lb.append(el("span", "tag " + (kind === "weak" ? "w" : "s"), kind === "weak" ? "苦手" : "得意"));
        const tr = el("div", "tr"), i = el("i"); i.style.width = pct(r.c, r.n) + "%"; tr.append(i);
        const sv = el("div", "sv" + (r.seen === r.total ? " full" : ""), r.seen + " / " + r.total + "問");
        b.append(lb, tr, el("div", "v", r.n ? pct(r.c, r.n) + "%" : "未挑戦"), sv);
        bars.append(b);
      });
      return bars;
    };
    const head = (t) => { const h = el("div", "fhead"); h.append(el("h3", "", t), el("span", "", "正解率 ・ 解いた問題")); return h; };
    const sumOf = (b) => { const r = listOf(b); return r.reduce((a, x) => a + x.seen, 0) + " / " + r.reduce((a, x) => a + x.total, 0) + "問"; };
    body.append(el("p", "note", "「解いた」は1回でも答えた問題の数(何回解いても1問)。" + MIN + "回以上答えた分野だけ、得意(80%以上)・苦手(60%未満)を判定します"));
    body.append(head("科目A(" + sumOf(false) + ")"), fieldBars(listOf(false)));
    body.append(head("科目B(" + sumOf(true) + ")"), fieldBars(listOf(true)));

    // --- 用語の覚えた状況 ---
    body = P.term;
    renderTermTab(body);

    body = P.memo;

    // --- 間違えた理由 ---
    const notes = Object.entries(S.notes).filter(([id, n]) => BY_ID.has(id) && n.r);
    body.append(el("h3", "", "間違えた理由"));
    if (!notes.length) body.append(el("p", "note", "間違えたときに「なぜ間違えた?」をタップすると、ここに内訳が出ます。"));
    else {
      const cnt = {}; notes.forEach(([, n]) => (cnt[n.r] = (cnt[n.r] || 0) + 1));
      const rb = el("div", "bars"), top = Object.entries(cnt).sort((a, b) => b[1] - a[1]);
      top.forEach(([k, n]) => {
        const b = el("div", "bar"), tr = el("div", "tr"), i = el("i");
        i.style.width = pct(n, notes.length) + "%"; i.style.background = "var(--gold)"; tr.append(i);
        b.append(el("div", "lb", RMAP[k].t), tr, el("div", "v", n + "回")); rb.append(b);
      });
      body.append(rb, el("div", "advice", RMAP[top[0][0]].a));
    }

    // --- 苦手な問題トップ10(正解率が低い順、同じなら間違えた回数が多い順) ---
    body = P.weak;
    const weakQ = done.filter((q) => S.rec[q.id].w > 0)
      .sort((a, b) => { const ra = S.rec[a.id], rb2 = S.rec[b.id]; return ra.c / (ra.c + ra.w) - rb2.c / (rb2.c + rb2.w) || rb2.w - ra.w; })
      .slice(0, 10);
    body.append(el("h3", "", "苦手な問題トップ10"));
    if (!weakQ.length) body.append(el("p", "note", "まだ間違えた問題はありません。"));
    else {
      const ul = el("ul", "wlist");
      weakQ.forEach((q) => {
        const r = S.rec[q.id], li = el("li", "", shortQ(q));
        li.append(el("small", "", yearLabel(q) + " 問" + q.no + " ・ " + field(q) + " ・ 正解率 " + pct(r.c, r.c + r.w) + "%(" + r.c + "/" + (r.c + r.w) + ")"));
        openRow(li, q);
        ul.append(li);
      });
      const drill = el("button", "drill", "この" + weakQ.length + "問で特訓する");
      const onlyA = weakQ.filter((q) => !isB(q));   // 科目Bは長いのでボス戦で。特訓は科目Aだけにする
      drill.textContent = onlyA.length ? "科目Aの" + onlyA.length + "問で特訓する" : "科目Bの苦手はボス戦で出ます";
      drill.disabled = !onlyA.length;
      drill.onclick = () => start("drill", onlyA);
      body.append(ul, drill);
    }

    // --- あとで調べる(新しく印をつけた順) ---
    body = P.flag;
    const fl = ALL.filter(flagged).sort((a, b) => (S.flags[a.id].at < S.flags[b.id].at ? 1 : -1));
    body.append(el("h3", "", "🔖 あとで調べる(" + fl.length + "問)"));
    if (!fl.length) body.append(el("p", "note", "プレイ中に「🔖 あとで調べる」(Bキー)を押すと、ここにたまります。"));
    else {
      const ul = el("ul", "wlist");
      fl.forEach((q) => {
        const li = el("li", "flagrow"), txt = el("div", "", shortQ(q));
        txt.append(el("small", "", yearLabel(q) + " 問" + q.no + " ・ " + field(q)));
        const done = el("button", "", "調べた!");
        done.onclick = () => { setFlag(q, false); toast("✔ 調べた!印を外しました"); tone(1000, 0, 0.1, "triangle", 0.07); renderAnalysis(); };
        li.append(txt, done); openRow(li, q); ul.append(li);
      });
      body.append(ul);
      const fa = fl.filter((q) => !isB(q)), fb = fl.filter(isB);
      if (fa.length) { const b = el("button", "drill", "印の科目A " + fa.length + "問で特訓する"); b.onclick = () => start("drill", fa); body.append(b); }
      if (fb.length) { const b = el("button", "drill sub", "印の科目B " + fb.length + "問でボス戦"); b.onclick = () => start("boss", fb.slice(0, BOSS_HP)); body.append(b); }
    }

    // --- 振り返りメモ(新しい順) ---
    body = P.memo;
    const memos = Object.entries(S.notes).filter(([id, n]) => BY_ID.has(id) && n.t && n.t.trim()).sort((a, b) => (a[1].at < b[1].at ? 1 : -1)).slice(0, 30);
    body.append(el("h3", "", "振り返りメモ"));
    if (!memos.length) body.append(el("p", "note", "間違えたときのメモ欄に書くと、ここで見返せます。"));
    else {
      const ul = el("ul", "wlist memo-list");
      memos.forEach(([id, n]) => {
        const q = BY_ID.get(id), li = el("li");
        if (n.r) li.append(el("span", "rs", RMAP[n.r].t));
        li.append(n.t);
        li.append(el("small", "", n.at + " ・ " + yearLabel(q) + " 問" + q.no + " ・ " + shortQ(q)));
        ul.append(li);
      });
      body.append(ul);
    }
  };

  // ===================================================================
  // 15. 操作
  // ===================================================================
  document.querySelectorAll(".mode").forEach((b) => (b.onclick = () => start(b.dataset.m)));
  document.querySelectorAll("[data-n]").forEach((b) => (b.onclick = () => { S.n = b.dataset.n === "r" ? "r" : +b.dataset.n; save(); renderTitle(); }));
  // マウスの位置を覚えておき、問題が出たときの位置から少し動いたら、選択肢の水色の枠を出してよい
  addEventListener("mousemove", (e) => {
    lastMouse = [e.clientX, e.clientY];
    const o = $("#opts");
    if (!o.classList.contains("hoverok") && Math.hypot(e.clientX - hoverFrom[0], e.clientY - hoverFrom[1]) > 4) o.classList.add("hoverok");
  });
  $("#opts").addEventListener("click", (e) => { const b = e.target.closest(".op"); if (b) answer(+b.dataset.i); });
  // トレース表の行が増えたら、解析ゲージをためる(trace.js は書き換えずに、クリックを外から見張る)
  $("#qbody").addEventListener("click", (e) => {
    if (!e.target.closest(".trace-add, .trace-undo, .var, .cond, .trace-del, .trace-addval, .trace-addtf")) return;
    setTimeout(() => {   // trace.js が表を描き直したあとに数える
      const rows = document.querySelectorAll("#qbody .trace-table tbody tr").length;
      const up = rows > st.traceRows;
      st.traceRows = rows;
      const g = $("#qbody .tgauge"); if (!g) return;
      g.querySelector("b").style.width = Math.min(100, (rows / TRACE_READY) * 100) + "%";
      g.querySelector("em").textContent = rows >= TRACE_READY ? "解析OK!" : rows + "行";
      g.classList.toggle("ready", rows >= TRACE_READY);
      if (up && e.target.closest(".trace-add")) {
        tone(660 + rows * 60, 0, 0.1, "triangle", 0.07);
        const r = e.target.getBoundingClientRect(); burst(rows >= TRACE_READY ? 40 : 12, r.left + r.width / 2, r.top);
        if (rows === TRACE_READY) toast("解析OK! この問題を正解すると2ダメージ");
      }
    }, 0);
  });
  $("#again").onclick = () => start(st.m, st.given);
  $("#home").onclick = () => show("#title");
  $("#quit").onclick = () => end();
  $("#spin").onclick = spin;
  $("#flag").onclick = toggleFlag;
  $("#copyQ").onclick = copyQ;
  $("#ticket").onclick = playTicket;
  $("#anaOpen").onclick = () => { show("#analysis"); renderAnalysis(); };
  $("#anaBack").onclick = () => show("#title");
  $("#bgmBtn").onclick = () => { S.bgm = !S.bgm; save(); renderTitle(); };
  $("#shufBtn").onclick = () => { S.shuf = !S.shuf; save(); renderTitle(); };
  $("#assistBtn").onclick = () => { S.assist = !S.assist; save(); renderTitle(); toast(S.assist ? "トレース補助ON:変数や if・while をタップで列にできます" : "トレース補助OFF:列は自分で足す本番形式です"); };
  $("#tmodeBtn").onclick = () => { S.tmode = termTyping() ? "choice" : "type"; save(); renderTitle(); };
  addEventListener("keydown", (e) => {
    if ($("#play").hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (memo.open) { if (e.key === "m" || e.key === "M" || e.key === "Escape") closeMemo(); return; }   // メモ中は答えない
    // なぞっている途中で入力欄からフォーカスが外れていたら、キーは全部なぞりの欄へ戻す(M=メモ や Enter=次へ にしない)
    const ghost = !$("#ex").hidden && st.cur && st.cur.typing && $("#ex .trace:not(.done) .tghost");   // いま表示中のなぞり欄だけ
    if (ghost && !/^(TEXTAREA|INPUT|SELECT)$/.test(e.target.tagName)) { ghost.focus({ preventScroll: true }); return; }
    if ((e.key === "m" || e.key === "M") && !/^(TEXTAREA|INPUT)$/.test(e.target.tagName)) { openMemo(); return; }
    if (/^(TEXTAREA|INPUT)$/.test(e.target.tagName)) return;   // メモを書いている間はキー操作で答えない
    if (e.key === "b" || e.key === "B") { toggleFlag(); return; }
    if (e.key === "c" || e.key === "C") { copyQ(); return; }   // C = 問題をコピー   // B = ブックマーク(あとで調べる)
    if (st.wait && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); go(); return; }
    if (/^[0-9]$/.test(e.key)) {   // 1〜9、0は10番目(科目Bの10択用)。押した番号は「表示の位置」なので冊子の番号に直す
      const pos = e.key === "0" ? 9 : +e.key - 1;
      if (st.order && pos < st.order.length && !(st.cur && st.cur.typing)) answer(st.order[pos]);
    }
  });
  // クラウド同期をつなぐ。get で今の記録を渡し、set で合わせた記録を受け取って画面も描き直す
  if (window.DopaSync) {
    window.DopaSync.init({
      get: () => JSON.parse(JSON.stringify(S)),
      set: (merged) => {
        S = merged; applying = true; save(); applying = false;
        if (!$("#title").hidden) renderTitle();
        if (!$("#analysis").hidden) renderAnalysis();
      },
    });
    window.DopaSync.mount($("#syncBody"), $("#syncSum"));
  }
  renderTitle();
})();
