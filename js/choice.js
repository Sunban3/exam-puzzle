// 4択クイズモード(問題を表示して、答え合わせをする役)
(() => {
  "use strict";

  const { NUMBERS, make, explainBox, sourceText, renderExtras, renderChoices, matchItems, records, filter, memoFold } = window.App;
  const MODE = "choice";
  const session = () => window.App.sessions[MODE]; // 流れの管理役(app.js で作られる)

  const all = window.QUESTIONS || [];
  let questions = all.filter(filter.matches); // ジャンルで絞り込んだ問題

  const el = {
    tag: document.getElementById("c-tag-text"),
    calcBadge: document.getElementById("c-calc-badge"),
    memoBox: document.getElementById("c-memo-box"),
    techHint: document.getElementById("c-tech-hint"),
    memo: document.getElementById("c-memo"),
    record: document.getElementById("c-record"),
    pastNote: document.getElementById("c-past-note"),
    stem: document.getElementById("c-stem"),
    extras: document.getElementById("c-extras"),
    choices: document.getElementById("c-choices"),
    result: document.getElementById("c-result"),
    next: document.getElementById("c-next"),
    source: document.getElementById("c-source"),
  };

  // メモ欄に「文字／手書き」の切り替えをつける(sketch.js)
  const memoPad = window.App.sketch.attach(el.memoBox, el.memo);
  // メモ欄の開け閉め(計算以外は「✎ メモを書く」で開く)。開け閉めしたら、答え方(1回／2段階)を変えるので描き直す
  const memo = memoFold(el.memoBox, el.memo, () => {
    if (state.picked === null) render();
  });

  const state = {
    index: 0,
    picked: null,   // 選んだ選択肢の番号(まだなら null)
    entering: false,
  };

  // ----- 問題を表示する -----
  function play(i) {
    const q = questions[i];
    Object.assign(state, { index: i, picked: null, entering: true });

    el.tag.textContent = q.tag;
    el.calcBadge.hidden = !q.calc;
    memo.set(q);                 // メモ欄：計算問題は開いて、それ以外は閉じた状態で出す
    memoPad.clear();             // 問題ごとに白紙から(文字も手書きも)
    window.App.technique.showHint(el.techHint, q); // 計算問題のテクニックのヒント(あれば)
    el.stem.textContent = q.stem;
    el.extras.replaceChildren(renderExtras(q));
    el.source.textContent = sourceText(q);
    el.result.hidden = true;
    el.result.replaceChildren();
    el.next.hidden = true;
    showRecord(q);

    render();
  }

  function showRecord(q) {
    el.record.textContent = records.questionText(records.get(MODE, q.id));
    window.App.notes.showPast(el.pastNote, q); // 前回の自分のメモ(あれば)
  }

  // ----- 画面を作る(状態 → 見た目) -----
  function render() {
    const q = questions[state.index];
    // メモ欄を開いている問題は、答えるのを2段階に(書いている途中で選択肢に手が当たっても決まらないように)
    renderChoices(el.choices, q, { picked: state.picked, onPick: answer, entering: state.entering, confirm: memo.isOpen() });
    state.entering = false;
  }

  // ----- 答える -----
  function answer(i) {
    if (state.picked !== null) return;
    const q = questions[state.index];
    state.picked = i;
    render();

    const ok = i === q.answer;
    const rec = session().answered(q, ok);
    showRecord(q);

    const box = el.result;
    box.replaceChildren();
    box.classList.toggle("perfect", ok);
    box.append(make("p", "score", ok ? "正解！" : `不正解… 正解は ${NUMBERS[q.answer]}`));

    // 解説(あれば)
    const exp = explainBox(q);
    if (exp) box.append(exp);

    // 計算問題なら、テクニックを使った解き方
    const tech = window.App.technique.explain(q);
    if (tech) box.append(tech);

    // あてはめデータがある問題は、ほかの選択肢が何の説明なのかも見せる
    if (q.match) {
      const list = make("div", "original");
      list.append(make("p", "original-title", "選択肢の意味"));
      matchItems(q).forEach((item, n) => {
        const row = make("p", "fix");
        row.append(make("strong", null, `${NUMBERS[n]} ${item.term}`), make("span", null, `：${item.meaning}`));
        list.append(row);
      });
      box.append(list);
    }

    box.append(session().reviewBox(q, rec)); // 振り返りメモは最後(答えを確かめてから書けるように)
    box.hidden = false;
    el.next.hidden = false;
    el.next.textContent = session().isLast() ? "結果を見る" : "次の問題";
  }

  el.next.addEventListener("click", () => session().next());

  // ----- 外から使う窓口 -----
  window.App.choice = {
    questions: () => questions,
    count: () => questions.length,
    play,
    refresh() { questions = all.filter(filter.matches); },
    shown() {},
  };
})();
