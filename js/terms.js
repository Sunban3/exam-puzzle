// 用語カード(英単語アプリ「ドパ単」の形)
// 表：用語 → 「わかる」「わからない」を押す → 裏：意味・語源・関連用語・出た過去問 → 「次へ →」
// 「わかる」を押したあとに裏を見て違っていたら、「やっぱりわからなかった」で直せる
(() => {
  "use strict";

  const { make, explainBox, sourceText, matchItems, records, filter, storage, NUMBERS } = window.App;
  const MODE = "term";
  const session = () => window.App.sessions[MODE]; // 流れの管理役(app.js で作られる)
  const DIR_KEY = "exam-puzzle:term-dir";           // 向き："term"(用語 → 意味) か "meaning"(意味 → 用語)
  const AGAIN_GAP = 3;     // 「わからない」を押した用語を、何枚あとにもう一度出すか
  const RELATED_MAX = 6;   // 関連用語を何個まで出すか
  const SOURCE_MAX = 3;    // 出た過去問を何問まで出すか

  // ===== カードを作る =====
  // あてはめデータ(用語と説明の組)から、用語ごとに1枚。同じ用語がいくつかの問題に出ていたら、1枚にまとめる
  //   { id, term, tag, meanings: [説明…], sources: [{ q, answer }], related: [用語…], stem, title }
  //   stem・title・tag は、結果画面や自己分析で「問題」と同じように扱えるように付けている
  function build() {
    const byTerm = new Map();
    (window.QUESTIONS || []).filter((q) => q.match).forEach((q) => {
      const items = matchItems(q);
      items.forEach((it, i) => {
        const term = it.term.trim();
        if (!term || term === it.meaning) return; // 用語と説明が同じ(説明がない)ものはカードにしない
        let card = byTerm.get(term);
        if (!card) {
          card = { id: `term:${term}`, term, tag: q.tag, meanings: [], sources: [], related: new Set() };
          byTerm.set(term, card);
        }
        if (!card.meanings.includes(it.meaning)) card.meanings.push(it.meaning);
        card.sources.push({ q, answer: i === q.answer });
        items.forEach((o) => {
          if (o.term.trim() !== term) card.related.add(o.term.trim()); // 同じ問題で並んでいた用語 ＝ まちがえやすい用語
        });
      });
    });
    return [...byTerm.values()].map((c) => ({ ...c, related: [...c.related], stem: c.term, title: c.term }));
  }
  const all = build();
  const byTerm = new Map(all.map((c) => [c.term, c]));
  let cards = all.filter(filter.matches); // ジャンルで絞り込んだカード

  // ===== 語源(英語の正式名)を探す =====
  // 用語の中の英字のかたまりごとに、TERM_NOTES を引く(「HTTPS(TLS)」なら HTTPS と TLS)
  // 見つからなければ「/」「-」で分けたり、後ろの数字を取ったりして、もう一度引く(CSMA／CD → CSMA と CD、RAID1 → RAID)
  function notesOf(term) {
    const NOTES = window.TERM_NOTES || {};
    const found = [];
    const seen = new Set();
    const look = (word) => {
      const key = [word, word.toLowerCase()].find((k) => Object.prototype.hasOwnProperty.call(NOTES, k));
      if (!key) return false;
      if (!seen.has(key)) {
        seen.add(key);
        found.push({ key, ...NOTES[key] });
      }
      return true;
    };
    (term.match(/[A-Za-z0-9][A-Za-z0-9\-\/／]*/g) || []).forEach((token) => {
      if (look(token)) return;
      const parts = token.split(/[-\/／]/).filter(Boolean);
      if (parts.length > 1 && parts.map(look).some(Boolean)) return;
      look(token.replace(/\d+$/, ""));
    });
    return found;
  }

  // 表に出す用語。「IDS（侵入検知システム）」のように、かっこの中が日本語の説明なら、答えが見えてしまうので外す
  // (裏では、かっこも含めた正式な用語を出す)
  function frontTerm(term) {
    const m = term.match(/^(.*?[A-Za-z].*?)\s*[（(]([^）)]*)[）)]\s*$/);
    if (m && /[\u3040-\u30ff\u4e00-\u9fff]/.test(m[2])) return m[1];
    return term;
  }

  // ===== 画面の部品 =====
  const el = {
    tag: document.getElementById("t-tag-text"),
    record: document.getElementById("t-record"),
    today: document.getElementById("t-today"),
    front: document.getElementById("t-front"),
    frontLabel: document.getElementById("t-front-label"),
    judge: document.getElementById("t-judge"),
    know: document.getElementById("t-know"),
    dontKnow: document.getElementById("t-dont-know"),
    back: document.getElementById("t-backside"),
    next: document.getElementById("t-next"),
    dir: document.getElementById("t-dir"),
  };

  const state = {
    card: null,
    judged: null, // まだ押していなければ null。押したら true(わかる) / false(わからない)
  };

  const direction = () => (storage.get(DIR_KEY) === "meaning" ? "meaning" : "term");

  // ----- 向きの切り替え(設定画面) -----
  function renderDir() {
    const now = direction();
    el.dir.replaceChildren(...[
      { key: "term", label: "用語 → 意味" },
      { key: "meaning", label: "意味 → 用語" },
    ].map(({ key, label }) => {
      const b = make("button", "chip", label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(key === now));
      b.addEventListener("click", () => {
        storage.set(DIR_KEY, key);
        renderDir();
      });
      return b;
    }));
  }

  // ----- 今日の進み具合(カードの上) -----
  // めくった枚数 ＝ 今日の記録の回数、新しく覚えた ＝ 今日はじめてめくって「わかる」だったもの
  function todayText() {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const t = start.getTime();
    let flips = 0;
    let learned = 0;
    all.forEach((c) => {
      const rec = records.get(MODE, c.id);
      if (!rec) return;
      flips += rec.history.filter((h) => h.at >= t).length;
      if (rec.history[0]?.at >= t && rec.history.at(-1).ok) learned += 1;
    });
    return `今日 ${flips}枚めくった・新しく覚えた ${learned}語`;
  }

  // ===== カードを出す =====
  function play(i) {
    show(cards[i]);
  }
  function playItem(card) {
    show(card);
  }

  function show(card) {
    Object.assign(state, { card, judged: null });
    const reverse = direction() === "meaning";
    el.tag.textContent = card.tag;
    el.record.textContent = records.questionText(records.get(MODE, card.id));
    el.today.textContent = todayText();
    el.frontLabel.textContent = reverse ? "この説明の用語は？" : "この用語の意味は？";
    el.front.textContent = reverse ? card.meanings[0] : frontTerm(card.term);
    el.front.classList.toggle("is-meaning", reverse);
    el.judge.hidden = false;
    el.back.hidden = true;
    el.back.replaceChildren();
    el.next.hidden = true;
    el.know.focus({ preventScroll: true });
  }

  // ===== 「わかる」「わからない」 =====
  function judge(ok) {
    if (state.judged !== null) return;
    state.judged = ok;
    session().answered(state.card, ok);
    if (!ok) session().again(AGAIN_GAP); // わからない用語は、少しあとにもう一度
    el.record.textContent = records.questionText(records.get(MODE, state.card.id));
    el.today.textContent = todayText();
    el.judge.hidden = true;
    renderBack();
    el.back.hidden = false;
    el.next.hidden = false;
    el.next.textContent = session().isLast() ? "結果を見る" : "次へ →";
    el.next.focus({ preventScroll: true });
  }

  // 「わかる」を押したけれど、裏を見たら違っていた
  function takeBack() {
    if (state.judged !== true) return;
    state.judged = false;
    session().revise(false);
    session().again(AGAIN_GAP);
    el.record.textContent = records.questionText(records.get(MODE, state.card.id));
    el.today.textContent = todayText();
    renderBack();
    el.next.textContent = session().isLast() ? "結果を見る" : "次へ →";
  }

  // ===== 裏面 =====
  function renderBack() {
    const c = state.card;
    const reverse = direction() === "meaning";
    const nodes = [];

    // 押した結果
    const verdict = make("div", `term-verdict ${state.judged ? "ok" : "ng"}`);
    verdict.append(make("span", "term-verdict-mark", state.judged ? "✓ わかる" : "✗ わからない"));
    if (state.judged) {
      const undo = make("button", "term-undo", "やっぱりわからなかった");
      undo.type = "button";
      undo.addEventListener("click", takeBack);
      verdict.append(undo);
    } else {
      verdict.append(make("span", "term-verdict-note", "少しあとに、もう一度出ます"));
    }
    nodes.push(verdict);

    // 答え(用語 → 意味なら意味、逆なら用語)
    const answer = make("div", "term-answer");
    if (reverse || frontTerm(c.term) !== c.term) answer.append(make("p", "term-answer-term", c.term)); // かっこを外して出したときは、裏で正式な用語を見せる
    const meanings = reverse ? c.meanings.slice(1) : c.meanings;
    if (meanings.length) {
      answer.append(make("p", "term-section", reverse ? "ほかの問題での説明" : "意味"));
      meanings.forEach((m) => answer.append(make("p", "term-meaning", m)));
    }
    nodes.push(answer);

    // 語源(英語の正式名)
    const notes = notesOf(c.term);
    if (notes.length) {
      const box = make("div", "term-notes");
      box.append(make("p", "term-section", "語源"));
      notes.forEach((n) => {
        const row = make("p", "term-note");
        row.append(make("strong", "term-note-key", n.key), make("span", "term-note-en", n.en));
        if (n.note) row.append(make("span", "term-note-text", n.note));
        box.append(row);
      });
      nodes.push(box);
    }

    // 関連用語(同じ問題で並んでいた用語)。押すと意味が開く
    const related = c.related.map((t) => byTerm.get(t)).filter(Boolean).slice(0, RELATED_MAX);
    if (related.length) {
      const box = make("div", "term-related");
      box.append(make("p", "term-section", "まちがえやすい用語"));
      related.forEach((r) => {
        const d = make("details", "term-rel");
        d.append(make("summary", null, r.term), make("p", "term-rel-meaning", r.meanings[0]));
        box.append(d);
      });
      nodes.push(box);
    }

    // 出た過去問(押すと、問題文・答え・解説が開く)
    const box = make("div", "term-sources");
    box.append(make("p", "term-section", "出た過去問"));
    c.sources.slice(0, SOURCE_MAX).forEach(({ q, answer: isAnswer }) => {
      const d = make("details", "term-src");
      const label = sourceText(q).replace(/^出典：/, "");
      d.append(make("summary", null, `${label}${isAnswer ? "（この用語が正解）" : ""}`));
      d.append(make("p", "term-src-stem", q.stem));
      d.append(make("p", "term-src-answer", `正解：${NUMBERS[q.answer]} ${matchItems(q)[q.answer].term}`));
      const exp = explainBox(q);
      if (exp) d.append(exp);
      box.append(d);
    });
    nodes.push(box);

    el.back.replaceChildren(...nodes);
  }

  el.know.addEventListener("click", () => judge(true));
  el.dontKnow.addEventListener("click", () => judge(false));
  el.next.addEventListener("click", () => session().next());

  // パソコンでは、キーでもめくれるように(← わからない ／ → わかる ／ Enter 次へ)
  document.addEventListener("keydown", (e) => {
    if (document.getElementById("view-term").hidden || document.getElementById("t-play").hidden) return;
    if (e.target.closest?.("input, textarea")) return;
    if (state.judged === null && e.key === "ArrowRight") judge(true);
    else if (state.judged === null && e.key === "ArrowLeft") judge(false);
    else if (state.judged !== null && e.key === "Enter" && document.activeElement !== el.next) session().next();
  });

  renderDir();

  // ----- 外から使う窓口 -----
  window.App.terms = {
    questions: () => cards,
    count: () => cards.length,
    play,
    playItem,
    refresh() { cards = all.filter(filter.matches); },
    shown() {},
    countStep: 10,
    defaultCount: 20,
    unit: "語",
    emptyText: "このジャンルの用語はありません。ジャンルの選び方を変えてみてね。",
    // エンドレスは「用語」1種類だけ(オン・オフの切り替えは出さない)
    endlessTypes: [{ key: "term", label: "用語", form: "term", match: () => true }],
    notesOf, frontTerm, // テスト用
  };
})();
