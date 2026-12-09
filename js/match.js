// 用語あてはめモード(問題を表示して、答え合わせをする役)
// あてはめ問題は線でつなぎ、計算問題(5問に1回)は4択で出す
// エンドレスでは、知識問題も4択で出す(どの形で出すかは session.js が決めて playItem で渡す)
(() => {
  "use strict";

  const { NUMBERS, make, explainBox, shuffle, sourceText, renderExtras, renderChoices, matchItems, matchNote, records, filter, memoFold } = window.App;
  const MODE = "match";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const session = () => window.App.sessions[MODE]; // 流れの管理役(app.js で作られる)

  // あてはめ形式の問題(match があるもの)と、計算問題(calc: true)を使う
  const all = (window.QUESTIONS || [])
    .filter((q) => q.match || q.calc)
    .map((q) => (q.match ? { ...q, items: matchItems(q) } : q));
  let questions = all.filter(filter.matches); // ジャンルで絞り込んだ問題

  const el = {
    tag: document.getElementById("m-tag-text"),
    calcBadge: document.getElementById("m-calc-badge"),
    memoBox: document.getElementById("m-memo-box"),
    techHint: document.getElementById("m-tech-hint"),
    memo: document.getElementById("m-memo"),
    hint: document.getElementById("m-hint"),
    choices: document.getElementById("m-choices"),
    record: document.getElementById("m-record"),
    pastNote: document.getElementById("m-past-note"),
    stem: document.getElementById("m-stem"),
    extras: document.getElementById("m-extras"),
    board: document.getElementById("m-board"),
    lines: document.getElementById("m-lines"),
    terms: document.getElementById("m-terms"),
    meanings: document.getElementById("m-meanings"),
    result: document.getElementById("m-result"),
    check: document.getElementById("m-check"),
    next: document.getElementById("m-next"),
    source: document.getElementById("m-source"),
  };

  // メモ欄に「文字／手書き」の切り替えをつける(sketch.js)
  const memoPad = window.App.sketch.attach(el.memoBox, el.memo);
  // メモ欄の開け閉め(4択のときだけ使う)。開け閉めしたら、答え方(1回／2段階)を変えるので描き直す
  const memo = memoFold(el.memoBox, el.memo, () => {
    if (state.kind === "choice" && state.picked === null) render();
  });

  const state = {
    kind: "match",      // "match"(線でつなぐ) か "choice"(4択)
    picked: null,       // 4択のとき、選んだ番号
    q: null,            // いま出している問題
    meaningOrder: [],
    pairs: {},          // { 選択肢の番号: 説明の番号 }
    selectedTerm: null,
    justPaired: null,
    checked: false,
    entering: false,
  };

  const colorOf = (t) => `var(--c${(t % 4) + 1})`;

  function ownerOf(meaningIndex) {
    const found = Object.keys(state.pairs).find((t) => state.pairs[t] === meaningIndex);
    return found === undefined ? null : Number(found);
  }

  // ----- 問題を表示する -----
  // 普通の出題：あてはめデータがあれば線でつなぐ、なければ(計算問題)4択
  function play(i) {
    const q = questions[i];
    show(q, q.match ? "match" : "choice");
  }

  // エンドレス：form("match" か "choice")で出す形を決める
  // 線でつなぐには用語と説明の組(items)がいるので、なければここで作る
  function playItem(q, form) {
    const kind = form === "match" && q.match ? "match" : "choice";
    show(kind === "match" && !q.items ? { ...q, items: matchItems(q) } : q, kind);
  }

  function show(q, kind) {
    Object.assign(state, {
      kind,
      picked: null,
      q,
      meaningOrder: kind === "match" ? shuffle(q.items.map((_, n) => n)) : [],
      pairs: {},
      selectedTerm: null,
      justPaired: null,
      checked: false,
      entering: true,
    });

    el.tag.textContent = q.tag;
    el.calcBadge.hidden = !q.calc;
    if (kind === "choice") memo.set(q); // 4択：計算問題は開いて、それ以外は閉じた状態で出す
    else memo.hide();                   // 線でつなぐ問題：ボードが狭くなるので、メモ欄は出さない
    memoPad.clear();             // 問題ごとに白紙から(文字も手書きも)
    window.App.technique.showHint(el.techHint, q); // 計算問題のテクニックのヒント(あれば)
    el.stem.textContent = q.stem;
    el.extras.replaceChildren(renderExtras(q));
    el.source.textContent = kind === "match" ? sourceText(q, [matchNote(q)]) : sourceText(q);
    el.result.hidden = true;
    el.result.replaceChildren();
    el.next.hidden = true;

    // 問題の種類で、使う部品を切り替える
    const isMatch = kind === "match";
    el.board.hidden = !isMatch;
    el.hint.hidden = !isMatch;
    el.check.hidden = !isMatch;
    el.choices.hidden = isMatch;
    showRecord(q);

    render();
  }

  function showRecord(q) {
    // エンドレスで4択として出したときは、4択の記録を見せる(記録をつける先と同じ)
    el.record.textContent = records.questionText(records.get(session().recordMode(), q.id));
    window.App.notes.showPast(el.pastNote, q); // 前回の自分のメモ(あれば)
  }

  // ----- 画面を作る(状態 → 見た目) -----
  function render() {
    const q = state.q;

    if (state.kind === "choice") {
      // メモ欄を開いている問題は、答えるのを2段階に(書いている途中で選択肢に手が当たっても決まらないように)
      renderChoices(el.choices, q, { picked: state.picked, onPick: answerChoice, entering: state.entering, confirm: memo.isOpen() });
      state.entering = false;
      return;
    }

    el.terms.replaceChildren(...q.items.map((item, t) => termCard(item, t)));
    el.meanings.replaceChildren(...state.meaningOrder.map((m, row) => meaningCard(q, m, row)));
    el.check.disabled = Object.keys(state.pairs).length !== q.items.length;
    el.board.classList.toggle("enter", state.entering);
    el.board.classList.toggle("picking", state.selectedTerm !== null);

    drawLines();
    state.entering = false;
    state.justPaired = null;
  }

  function termCard(item, t) {
    const li = make("li");
    const btn = make("button", "card term");
    btn.type = "button";
    btn.dataset.term = t;
    btn.style.setProperty("--pair", colorOf(t));
    btn.style.setProperty("--i", t);
    btn.append(make("span", "badge", NUMBERS[t]), make("span", "label", item.term));

    if (state.selectedTerm === t) btn.classList.add("selected");
    if (state.pairs[t] !== undefined) btn.classList.add("paired");
    if (state.checked) {
      btn.classList.add(state.pairs[t] === t ? "correct" : "wrong");
      btn.disabled = true;
    }

    btn.addEventListener("click", () => {
      state.selectedTerm = state.selectedTerm === t ? null : t;
      render();
    });
    li.append(btn);
    return li;
  }

  function meaningCard(q, m, row) {
    const li = make("li");
    const btn = make("button", "card meaning");
    btn.type = "button";
    btn.dataset.meaning = m;
    btn.style.setProperty("--i", row);

    const owner = ownerOf(m);
    const badge = make("span", "badge", owner === null ? "?" : NUMBERS[owner]);
    if (owner === null) {
      badge.classList.add("empty");
    } else {
      btn.style.setProperty("--pair", colorOf(owner));
      btn.classList.add("paired");
      if (owner === state.justPaired) btn.classList.add("pop");
    }
    const label = make("span", "label", q.items[m].meaning);
    btn.append(badge, label);

    // 答え合わせのあとは、カードの中に正解を書く(色だけだと、どれが正解か分からないため)
    //   バッジ … 自分がつないだ番号ではなく、正解の番号に変える
    //   1行目 … 合っていれば「✓ 正解の用語」、違っていれば「あなた：① → 正解：② 用語」
    if (state.checked) {
      const ok = owner === m;
      btn.classList.add(ok ? "correct" : "wrong");
      btn.disabled = true;
      badge.textContent = NUMBERS[m];
      btn.style.setProperty("--pair", colorOf(m));
      const verdict = make("span", "verdict");
      const answer = make("span", "verdict-ok", `${ok ? "✓ " : "正解："}${NUMBERS[m]} ${q.items[m].term}`);
      if (ok) verdict.append(answer);
      else verdict.append(make("span", "verdict-mine", `あなた：${NUMBERS[owner]}`), make("span", "verdict-arrow", "→"), answer);
      label.prepend(verdict);
    }

    btn.addEventListener("click", () => {
      if (state.selectedTerm === null) {
        btn.classList.remove("nudge");
        void btn.offsetWidth;
        btn.classList.add("nudge");
        return;
      }
      if (owner !== null) delete state.pairs[owner];
      state.pairs[state.selectedTerm] = m;
      state.justPaired = state.selectedTerm;
      state.selectedTerm = null;
      render();
    });
    li.append(btn);
    return li;
  }

  // ----- 線を引く -----
  function anchor(node, side) {
    const box = el.board.getBoundingClientRect();
    const r = node.getBoundingClientRect();
    return {
      x: (side === "right" ? r.right : r.left) - box.left,
      y: r.top + r.height / 2 - box.top,
    };
  }

  function curve(a, b) {
    const dx = Math.max(24, (b.x - a.x) / 2);
    return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
  }

  function drawLines() {
    const box = el.board.getBoundingClientRect();
    el.lines.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
    el.lines.replaceChildren();

    Object.keys(state.pairs).forEach((key) => {
      const t = Number(key);
      const m = state.pairs[t];
      const from = el.terms.querySelector(`[data-term="${t}"]`);
      const to = el.meanings.querySelector(`[data-meaning="${m}"]`);
      if (!from || !to) return;

      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", curve(anchor(from, "right"), anchor(to, "left")));
      path.setAttribute("pathLength", "1");
      path.classList.add("line");
      path.style.setProperty("--pair", colorOf(t));
      if (t === state.justPaired) path.classList.add("draw");
      if (state.checked) path.classList.add(m === t ? "correct" : "wrong");
      el.lines.append(path);

      // 間違えたところは、自分の線(赤い点線)を薄くして、正しい線(緑)を引き直す
      const right = el.meanings.querySelector(`[data-meaning="${t}"]`);
      if (state.checked && m !== t && right) {
        const fixLine = document.createElementNS(SVG_NS, "path");
        fixLine.setAttribute("d", curve(anchor(from, "right"), anchor(right, "left")));
        fixLine.setAttribute("pathLength", "1");
        fixLine.classList.add("line", "correct", "draw");
        el.lines.append(fixLine);
      }
    });

    if (state.selectedTerm !== null && !state.checked) {
      const rubber = document.createElementNS(SVG_NS, "path");
      rubber.classList.add("rubber");
      rubber.dataset.rubber = "";
      rubber.style.setProperty("--pair", colorOf(state.selectedTerm));
      el.lines.append(rubber);
    }
  }

  el.board.addEventListener("pointermove", (e) => {
    const rubber = el.lines.querySelector("[data-rubber]");
    if (!rubber) return;
    const from = el.terms.querySelector(`[data-term="${state.selectedTerm}"]`);
    if (!from) return;
    const box = el.board.getBoundingClientRect();
    const a = anchor(from, "right");
    const b = { x: e.clientX - box.left, y: e.clientY - box.top };
    if (b.x <= a.x) {
      rubber.removeAttribute("d");
      return;
    }
    rubber.setAttribute("d", curve(a, b));
  });

  window.addEventListener("resize", () => {
    if (state.q && state.kind === "match") drawLines();
  });

  // ----- 答え合わせ -----
  function check() {
    const q = state.q;
    state.checked = true;
    render();

    const correctCount = q.items.filter((_, t) => state.pairs[t] === t).length;
    const allCorrect = correctCount === q.items.length;
    const rec = session().answered(q, allCorrect); // 4つ全部合っていたら「正解」として記録
    showRecord(q);

    const box = el.result;
    box.replaceChildren();
    box.classList.toggle("perfect", allCorrect);
    box.append(make("p", "score", allCorrect ? `全問正解！ ${correctCount} / ${q.items.length}` : `${correctCount} / ${q.items.length} 正解`));

    // 正しい組み合わせを、4つ全部 ✓✗ つきで出す(答えを確かめてから、下のメモを書けるように上に置く)
    const list = make("ul", "answer-list");
    q.items.forEach((item, t) => {
      const ok = state.pairs[t] === t;
      const li = make("li", ok ? "ok" : "ng");
      li.append(make("span", "mark", ok ? "✓" : "✗"), make("strong", null, `${NUMBERS[t]} ${item.term}`), make("span", null, `：${item.meaning}`));
      list.append(li);
    });
    box.append(make("p", "answer-title", "正しい組み合わせ"), list);

    const ans = make("div", "original");
    ans.append(
      make("p", "original-title", "もとの4択問題の答え"),
      make("p", null, q.stem),
      make("p", "original-answer", `${NUMBERS[q.answer]} ${q.items[q.answer].term}`)
    );
    const exp = explainBox(q); // 解説(あれば)
    if (exp) box.append(ans, exp);
    else box.append(ans);
    box.append(session().reviewBox(q, rec)); // 振り返りメモは最後

    box.hidden = false;
    el.check.hidden = true;
    el.next.hidden = false;
    el.next.textContent = session().isLast() ? "結果を見る" : "次の問題";
  }

  // ----- 4択に答える(計算問題と、エンドレスの知識問題) -----
  function answerChoice(i) {
    if (state.picked !== null) return;
    const q = state.q;
    state.picked = i;
    render();

    const ok = i === q.answer;
    const rec = session().answered(q, ok);
    showRecord(q);

    const box = el.result;
    box.replaceChildren();
    box.classList.toggle("perfect", ok);
    box.append(make("p", "score", ok ? "正解！" : `不正解… 正解は ${NUMBERS[q.answer]}`));
    const exp = explainBox(q); // 解説(あれば)
    if (exp) box.append(exp);

    // テクニックを使った解き方
    const tech = window.App.technique.explain(q);
    if (tech) box.append(tech);

    // あてはめデータがある問題は、ほかの選択肢が何の説明なのかも見せる(4択タブと同じ)
    if (q.match) {
      const list = make("div", "original");
      list.append(make("p", "original-title", "選択肢の意味"));
      (q.items || matchItems(q)).forEach((item, n) => {
        const row = make("p", "fix");
        row.append(make("strong", null, `${NUMBERS[n]} ${item.term}`), make("span", null, `：${item.meaning}`));
        list.append(row);
      });
      box.append(list);
    }
    box.append(session().reviewBox(q, rec));
    box.hidden = false;
    el.next.hidden = false;
    el.next.textContent = session().isLast() ? "結果を見る" : "次の問題";
  }

  el.check.addEventListener("click", check);
  el.next.addEventListener("click", () => session().next());

  // ----- 外から使う窓口 -----
  window.App.match = {
    questions: () => questions,
    count: () => questions.filter((q) => q.match).length, // タブに出す数は、あてはめ問題だけ
    calcIsExtra: true, // 計算問題は「5問に1回」がオンのときだけ出す
    play,
    playItem, // エンドレス用(このモードの画面は、4択も線でつなぐのも出せる)
    refresh() { questions = all.filter(filter.matches); },
    // 非表示から表示に切り替わったら、カードの位置が変わるので線を引き直す
    shown() { if (state.kind === "match") drawLines(); },
  };
})();
