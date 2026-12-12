// 用語カード(英単語アプリ「ドパ単」の形)
// 表：用語 → 「わかる」「わからない」を押す → 裏：意味・語源・関連用語・出た過去問 → 「次へ →」
// 「わかる」を押したあとに裏を見て違っていたら、「やっぱりわからなかった」で直せる
(() => {
  "use strict";

  const { make, explainBox, sourceText, matchItems, records, filter, storage, NUMBERS } = window.App;
  const MODE = "term";
  const session = () => window.App.sessions[MODE]; // 流れの管理役(app.js で作られる)
  const DIR_KEY = "exam-puzzle:term-dir";           // 向き："term"(用語 → 意味) か "meaning"(意味 → 用語)
  const INPUT_KEY = "exam-puzzle:term-input";       // 答え方："button"(わかる／わからない) か "type"(打ち込み)
  // 打ち込みはキーボードのある PC だけ(マウスなどで「ホバーできる」端末)。スマホ・タブレットではボタンだけ
  const canType = !window.matchMedia || !window.matchMedia("(hover: none)").matches;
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

    // 用語集(data/glossary.js)：過去問のあてはめに出てこない用語を足す。過去問にある用語は、そちらを優先
    // まちがえやすい用語は、用語集で手で決めたもの。向こうのカードからもこちらへつなぐ(どちらから見ても出るように)
    (window.GLOSSARY || []).forEach((g) => {
      if (!g || typeof g.term !== "string" || typeof g.meaning !== "string" || byTerm.has(g.term)) return;
      byTerm.set(g.term, { id: `term:${g.term}`, term: g.term, tag: g.tag, meanings: [g.meaning], sources: [], related: new Set(g.related || []), glossary: true });
    });
    (window.GLOSSARY || []).forEach((g) => {
      (g.related || []).forEach((r) => byTerm.get(r)?.related.add(g.term));
    });
    return [...byTerm.values()].map((c) => ({ ...c, related: [...c.related], stem: c.term, title: c.term }));
  }
  const all = build();
  const byTerm = new Map(all.map((c) => [c.term, c]));

  // ===== 打ち込みモード =====
  const typing = () => canType && storage.get(INPUT_KEY) === "type";
  const keywordsOf = (card) => (window.TERM_KEYWORDS || {})[card.term] || null;

  // 照らし合わせる前に、書き方の違いをそろえる
  //   全角・半角(NFKC)、大文字・小文字、カタカナ → ひらがな、空白や句読点・かっこは消す
  function normalize(text) {
    return String(text)
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
      .replace(/[\s、。・,，．「」『』（）()【】\[\]:：!！?？"'`]/g, "");
  }

  // 打った文に、キーワードのグループがいくつ入っているか。半分以上(切り上げ)なら「わかる」
  function grade(card, text) {
    const t = normalize(text);
    const groups = keywordsOf(card).map((words) => ({
      word: words[0],
      hit: t !== "" && words.some((w) => {
        const k = normalize(w);
        return k !== "" && t.includes(k);
      }),
    }));
    const hits = groups.filter((g) => g.hit).length;
    const need = Math.ceil(groups.length / 2);
    return { text, groups, hits, need, ok: t !== "" && hits >= need };
  }

  // ジャンルで絞り込んだカード(打ち込みモードでは、キーワードがあるものだけ)
  const pick = () => all.filter((c) => filter.matches(c) && (!typing() || keywordsOf(c)));
  let cards = pick();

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

  // 表に出す用語。「IDS（侵入検知システム）」「ハウジング(運用も依頼)」のように、かっこの中が日本語の説明なら、答えが見えてしまうので外す
  // (裏では、かっこも含めた正式な用語を出す)
  function frontTerm(term) {
    const m = term.match(/^(.+?)\s*[（(]([^）)]*)[）)]\s*$/);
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
    mode: document.getElementById("t-mode"),
    modeNote: document.getElementById("t-mode-note"),
    type: document.getElementById("t-type"),
    input: document.getElementById("t-type-input"),
    keys: document.getElementById("t-keys"),
  };

  const state = {
    card: null,
    judged: null, // まだ押していなければ null。押したら true(わかる) / false(わからない)
    typed: null,  // 打ち込みモードで答え合わせした結果(grade の返り値)
  };

  // 打ち込みは「用語 → 意味」だけ(意味を打つモードなので)
  const direction = () => (!typing() && storage.get(DIR_KEY) === "meaning" ? "meaning" : "term");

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
      b.disabled = typing() && key === "meaning";
      b.addEventListener("click", () => {
        storage.set(DIR_KEY, key);
        renderDir();
      });
      return b;
    }));
  }

  // ----- 答え方の切り替え(設定画面) -----
  function renderMode() {
    if (!canType) {
      el.mode.hidden = true;
      el.modeNote.hidden = true;
      return;
    }
    const now = typing() ? "type" : "button";
    el.mode.replaceChildren(...[
      { key: "button", label: "わかる／わからない" },
      { key: "type", label: "打ち込み（PC向け）" },
    ].map(({ key, label }) => {
      const b = make("button", "chip", label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(key === now));
      b.addEventListener("click", () => {
        storage.set(INPUT_KEY, key);
        renderMode();
        renderDir();
        session().refresh(); // 出せるカードの数が変わるので、設定画面を描き直す
      });
      return b;
    }));
    const inGenre = all.filter((c) => filter.matches(c));
    const ready = inGenre.filter((c) => keywordsOf(c)).length;
    el.modeNote.textContent = typing()
      ? `意味のキーワードを打って Enter で答え合わせ。${ready < inGenre.length ? `キーワードが入っている用語 ${ready}語 から出します` : "キーワードが半分以上入っていれば「わかる」です"}`
      : "";
    el.modeNote.hidden = !typing();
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
    Object.assign(state, { card, judged: null, typed: null });
    const typeMode = typing() && Boolean(keywordsOf(card));
    const reverse = direction() === "meaning";
    el.tag.textContent = card.tag;
    el.record.textContent = records.questionText(records.get(MODE, card.id));
    el.today.textContent = todayText();
    el.frontLabel.textContent = reverse ? "この説明の用語は？" : "この用語の意味は？";
    el.front.textContent = reverse ? card.meanings[0] : frontTerm(card.term);
    el.front.classList.toggle("is-meaning", reverse);
    el.judge.hidden = typeMode;
    el.type.hidden = !typeMode;
    el.input.value = "";
    el.input.disabled = false;
    el.keys.textContent = typeMode
      ? "Enter 答え合わせ ／ もう一度 Enter 次へ ／ Ctrl + Enter「わかってた」に直す"
      : "パソコンでは ← わからない ／ → わかる ／ Enter 次へ";
    el.back.hidden = true;
    el.back.replaceChildren();
    el.next.hidden = true;
    (typeMode ? el.input : el.know).focus({ preventScroll: true });
  }

  // 打ち込みモードの答え合わせ
  function check() {
    if (state.judged !== null) return;
    state.typed = grade(state.card, el.input.value);
    el.input.disabled = true;
    el.type.hidden = true;
    judge(state.typed.ok);
  }

  // 答え合わせで「わからない」になったけれど、本当は分かっていた(言い換えが登録されていなかったなど)
  function markKnown() {
    if (state.judged !== false || !state.typed) return;
    state.judged = true;
    session().revise(true);
    session().cancelAgain(); // 「もう一度」も取り消す
    el.record.textContent = records.questionText(records.get(MODE, state.card.id));
    el.today.textContent = todayText();
    renderBack();
    el.next.textContent = session().isLast() ? "結果を見る" : "次へ →";
    el.next.focus({ preventScroll: true });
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
    focusAfterBack();
  }

  // 裏面を出したあと、どこにカーソルを置くか(打ち直しの欄があればそこ、なければ「次へ」)
  function focusAfterBack() {
    (el.back.querySelector(".term-retype input") || el.next).focus({ preventScroll: true });
  }

  // ===== 打ち直し(わからなかったとき) =====
  // 裏面の意味を見ながら、キーワードを打ち直して覚える。打つたびに ✗ → ✓ が変わり、全部そろうと「覚えた！」
  // 練習なので記録は変えない(「わからない」のまま。少しあとにもう一度出る予約もそのまま)
  function retypeBox(card) {
    const box = make("div", "term-retype");
    box.append(make("p", "term-section", "もう一度打って覚えよう"));
    const input = make("input");
    input.type = "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.setAttribute("aria-label", "意味を打ち直す");
    input.placeholder = "下の意味を見ながら、キーワードを打ってみよう（Enter で次へ）";
    const row = make("p", "term-kw-row");
    const done = make("p", "term-retype-done", "覚えた！ Enter で次へ");

    function paint() {
      const r = grade(card, input.value);
      row.replaceChildren(...r.groups.map((g) => make("span", `term-kw ${g.hit ? "hit" : "miss"}`, `${g.hit ? "✓" : "✗"} ${g.word}`)));
      const all = r.groups.every((g) => g.hit);
      box.classList.toggle("complete", all);
      done.hidden = !all;
    }
    input.addEventListener("input", paint);
    input.addEventListener("keydown", (e) => {
      // 日本語の変換を確定する Enter では進まない(isComposing / keyCode 229 は変換中)
      if (e.key !== "Enter" || e.ctrlKey || e.metaKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      session().next();
    });
    paint();
    box.append(input, row, done);
    return box;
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
    focusAfterBack(); // 打ち直しの欄が出るので、そこへ
  }

  // ===== 裏面 =====
  function renderBack() {
    const c = state.card;
    const reverse = direction() === "meaning";
    const nodes = [];

    // 押した結果
    const verdict = make("div", `term-verdict ${state.judged ? "ok" : "ng"}`);
    verdict.append(make("span", "term-verdict-mark", state.judged ? "✓ わかる" : "✗ わからない"));
    if (!state.judged && state.typed && state.typed.text.trim()) {
      const fix = make("button", "term-undo ok", "わかってた");
      fix.type = "button";
      fix.title = "Ctrl + Enter でも直せます";
      fix.addEventListener("click", markKnown);
      verdict.append(make("span", "term-verdict-note", "少しあとに、もう一度出ます"), fix);
    } else if (state.judged) {
      const undo = make("button", "term-undo", "やっぱりわからなかった");
      undo.type = "button";
      undo.addEventListener("click", takeBack);
      verdict.append(undo);
    } else {
      verdict.append(make("span", "term-verdict-note", "少しあとに、もう一度出ます"));
    }
    nodes.push(verdict);

    // わからなかったときは、打ち直しの欄(キーボードのある PC で、キーワードがある用語だけ)
    if (state.judged === false && canType && keywordsOf(c)) nodes.push(retypeBox(c));

    // 打ち込みモード：打った文と、キーワードが入っていたか(緑 ✓ ／ 赤 ✗)
    if (state.typed) {
      const box = make("div", "term-typed");
      box.append(make("p", "term-section", `あなたの答え（キーワード ${state.typed.hits} / ${state.typed.groups.length}、${state.typed.need}個で合格）`));
      box.append(make("p", "term-typed-text", state.typed.text.trim() || "（空のまま）"));
      const row = make("p", "term-kw-row");
      state.typed.groups.forEach((g) => row.append(make("span", `term-kw ${g.hit ? "hit" : "miss"}`, `${g.hit ? "✓" : "✗"} ${g.word}`)));
      box.append(row);
      nodes.push(box);
    }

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

    // 用語集から足した用語は、まだ過去問データに出てこないので、その旨だけ
    if (!c.sources.length) {
      nodes.push(make("p", "term-glossary-note", "用語集から追加した用語です（このアプリの過去問データには、まだ出てきません）"));
      el.back.replaceChildren(...nodes);
      return;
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

  el.type.addEventListener("submit", (e) => {
    e.preventDefault();
    check();
  });
  el.know.addEventListener("click", () => judge(true));
  el.dontKnow.addEventListener("click", () => judge(false));
  el.next.addEventListener("click", () => session().next());

  // パソコンでは、キーでもめくれるように(← わからない ／ → わかる ／ Enter 次へ)
  document.addEventListener("keydown", (e) => {
    if (document.getElementById("view-term").hidden || document.getElementById("t-play").hidden) return;
    // 打ち込みモード：Ctrl + Enter で「わかってた」に直す(ボタンが押されないように、先に止める)
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && state.judged === false && state.typed) {
      e.preventDefault();
      markKnown();
      return;
    }
    if (e.target.closest?.("input, textarea")) return;
    if (state.typed) return; // 打ち込みモードでは、矢印キーで答えない
    if (state.judged === null && e.key === "ArrowRight") judge(true);
    else if (state.judged === null && e.key === "ArrowLeft") judge(false);
    else if (state.judged !== null && e.key === "Enter" && document.activeElement !== el.next) session().next();
  });

  renderDir();
  renderMode();

  // ----- 外から使う窓口 -----
  window.App.terms = {
    questions: () => cards,
    count: () => cards.length,
    play,
    playItem,
    refresh() {
      cards = pick();
      renderMode(); // ジャンルを変えたら、キーワードのある用語の数も変わる
    },
    shown() {},
    countStep: 10,
    defaultCount: 20,
    unit: "語",
    emptyText: "このジャンルの用語はありません。ジャンルの選び方を変えてみてね。",
    // エンドレスは「用語」1種類だけ(オン・オフの切り替えは出さない)
    endlessTypes: [{ key: "term", label: "用語", form: "term", match: () => true }],
    notesOf, frontTerm, grade, normalize, // テスト用
  };
})();
