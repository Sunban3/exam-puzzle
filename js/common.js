// どのモードからも使う、共通の道具箱
window.App = window.App || {};

(() => {
  "use strict";

  const NUMBERS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]; // 科目Bは選択肢が10個まである
  // 年度コード → 出典に書く試験名
  const EXAMS = {
    H30S: "平成30年度 春期 基本情報技術者試験 午前",
    H30A: "平成30年度 秋期 基本情報技術者試験 午前",
    SA: "基本情報技術者試験 科目A サンプル問題セット（2022年12月公開）",
    H31S: "平成31年度 春期 基本情報技術者試験 午前",
    R1A: "令和元年度 秋期 基本情報技術者試験 午前",
    R5: "令和5年度 基本情報技術者試験 科目A 公開問題",
    R6: "令和6年度 基本情報技術者試験 科目A 公開問題",
    R7: "令和7年度 基本情報技術者試験 科目A 公開問題",
    R8: "令和8年度 基本情報技術者試験 科目A 公開問題",
    R5B: "令和5年度 基本情報技術者試験 科目B 公開問題",
    R6B: "令和6年度 基本情報技術者試験 科目B 公開問題",
    R7B: "令和7年度 基本情報技術者試験 科目B 公開問題",
    R8B: "令和8年度 基本情報技術者試験 科目B 公開問題",
    SB: "基本情報技術者試験 科目B サンプル問題（2022年4月公開）",
    SBS: "基本情報技術者試験 科目B サンプル問題セット（2022年12月公開）",
  };

  // 文字は必ず textContent で入れる(innerHTML は使わない = XSS対策)
  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function shuffle(array) {
    const a = array.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // 出典の文字列を、データ(年度・問番号・改変内容)から組み立てる
  function sourceText(q, notes = []) {
    const base = `出典：${EXAMS[q.year]} 問${q.no}`;
    const all = [q.note, ...notes].filter(Boolean);
    return all.length ? `${base}(${all.join("、")})` : base;
  }

  // 表・プログラム・図の説明など、問題文の下につく「おまけ」を作る
  // 問題の解説(data/explanations.js)。なければ null
  function explainBox(q) {
    const text = (window.EXPLANATIONS || {})[q.id];
    if (typeof text !== "string" || !text) return null;
    const box = make("div", "original explain");
    box.append(make("p", "original-title", "解説"), make("p", "explain-text", text));
    return box;
  }

  // 画像を1枚出す。src と alt は属性に入れるだけ(HTMLとして読まないので安全)
  // width は表示する幅(px)。画面が狭いときは CSS で縮む
  // zoomable なら、押すと大きく表示する(スマホで細かい図を読むため。横にはみ出した分はスクロール)
  function imageBox(src, alt, width, zoomable = false) {
    const box = make("figure", "q-image");
    const img = make("img");
    img.src = src;
    img.alt = alt;
    img.loading = "lazy";
    img.decoding = "async";
    if (width) img.width = width;
    if (zoomable && width) {
      img.title = "押すと拡大";
      img.addEventListener("click", () => {
        const on = box.classList.toggle("zoom");
        img.style.width = on ? `${Math.round(width * 1.8)}px` : "";
      });
    }
    box.append(img);
    return box;
  }

  function renderExtras(q) {
    const frag = document.createDocumentFragment();

    // 図の画像(IPAの問題冊子から切り出したもの)。src はデータに書いた自分のサイトの画像だけ
    (q.images || []).forEach((im) => frag.append(imageBox(im.src, im.alt, im.w, true)));
    if (q.figure) frag.append(make("pre", "figure", q.figure));
    if (q.code) frag.append(make("pre", "code", q.code));

    (q.tables || []).forEach((t) => {
      const wrap = make("div", "table-wrap");
      const table = make("table");
      if (t.caption) table.append(make("caption", null, t.caption));
      const thead = make("thead");
      const headRow = make("tr");
      t.head.forEach((h) => headRow.append(make("th", null, h)));
      thead.append(headRow);
      const tbody = make("tbody");
      t.rows.forEach((row) => {
        const tr = make("tr");
        row.forEach((cell) => tr.append(make("td", null, cell)));
        tbody.append(tr);
      });
      table.append(thead, tbody);
      wrap.append(table);
      frag.append(wrap);
    });

    return frag;
  }

  // あてはめ用の「用語と説明のペア」を作る
  // terms がなければ選択肢そのものが用語、meanings がなければ選択肢そのものが説明
  function matchItems(q) {
    const { terms, meanings } = q.match;
    return q.choices.map((choice, i) => ({
      term: terms ? terms[i] : choice,
      meaning: meanings ? meanings[i] : choice,
    }));
  }

  function matchNote(q) {
    const { terms, meanings, note } = q.match;
    if (note) return note;
    if (meanings && !terms) return "説明文は独自に作成";
    return "選択肢に用語名を追加";
  }

  // 4択の選択肢ボタンを並べる(4択モードと、あてはめモードの計算問題で使う)
  //   picked … 選んだ番号(まだなら null)。選んだあとは正解・不正解の色をつける
  //   onPick … ボタンが押されたときに呼ぶ関数
  // confirm が true なら、答えるのを2段階にする(選ぶ → 「この答えで決定」)
  // メモを書いている途中に、腕や手が選択肢に当たって答えたことになるのを防ぐ
  function renderChoices(container, q, { picked, onPick, entering, confirm = false }) {
    const answered = picked !== null;
    if (entering) container.pending = null; // 新しい問題では、選んでいた答えを忘れる
    const confirmBox = confirmBoxOf(container);

    // 押されたのが「手が当たっただけ」のタッチなら、なかったことにする(sketch.js)
    let lastPointer = "";
    const isPalm = () => Boolean(window.App.sketch?.isPalm(lastPointer));

    const buttons = q.choices.map((text, i) => {
      const btn = make("button", "choice");
      btn.type = "button";
      btn.style.setProperty("--i", i);
      const label = make("span", "label");
      // 選択肢が図のときは画像を出す(文字は読み上げ用に alt に入れる)
      const pic = q.choiceImages?.[i];
      if (pic) {
        label.classList.add("label-image");
        label.append(imageBox(pic.src, text, pic.w));
      } else {
        label.textContent = text;
      }
      btn.append(make("span", "badge", NUMBERS[i]), label);

      if (answered) {
        btn.disabled = true;
        if (i === q.answer) btn.classList.add("correct");
        else if (i === picked) btn.classList.add("wrong");
        else btn.classList.add("dim");
      }

      btn.addEventListener("pointerdown", (e) => (lastPointer = e.pointerType));
      btn.addEventListener("click", () => {
        if (isPalm()) return;
        if (!confirm) return onPick(i);
        container.pending = i; // 2段階のときは「選んだ」だけ
        paint();
      });
      return btn;
    });
    container.replaceChildren(
      ...buttons.map((btn) => {
        const li = make("li");
        li.append(btn);
        return li;
      })
    );
    container.classList.toggle("enter", Boolean(entering));

    // 選んでいる答えに印をつけて、決定ボタンを出す
    function paint() {
      const pending = confirm && !answered ? container.pending ?? null : null;
      buttons.forEach((btn, i) => {
        btn.classList.toggle("pending", i === pending);
        if (confirm && !answered) btn.setAttribute("aria-pressed", String(i === pending));
      });
      confirmBox.hidden = !(confirm && !answered);
      const go = confirmBox.firstChild;
      go.disabled = pending === null;
      go.textContent = pending === null ? "答えを選んでね" : `${NUMBERS[pending]}番で決定`;
      go.onpointerdown = (e) => (lastPointer = e.pointerType);
      go.onclick = () => {
        if (isPalm() || container.pending === null || container.pending === undefined) return;
        const i = container.pending;
        container.pending = null;
        onPick(i);
      };
    }
    paint();
  }

  // 選択肢のすぐ下に置く「決定」ボタン(なければ作る)
  function confirmBoxOf(container) {
    let box = container.nextElementSibling;
    if (!box || !box.classList.contains("choice-confirm")) {
      box = make("div", "choice-confirm");
      const go = make("button", "primary");
      go.type = "button";
      box.append(go);
      container.after(box);
    }
    return box;
  }

  // ブラウザに保存(使えない環境でもエラーで止まらないように try/catch)
  const storage = {
    get(key) {
      try { return localStorage.getItem(key); } catch { return null; }
    },
    set(key, value) {
      try { localStorage.setItem(key, value); } catch { /* 保存できなくても遊べる */ }
    },
  };

  // 4択のメモ欄の出し方
  //   計算問題 … 最初から開いておく(見出しは「計算メモ」)
  //   それ以外 … 「✎ メモを書く」ボタンで開く(いつも開いていると、選択肢が下に押し出されるため)
  // onToggle … 開け閉めしたときに呼ぶ。メモを開いている間は、答えを「選ぶ → 決定」の2段階にするため
  const PLAIN_MEMO_PLACEHOLDER = "例）ハブは物理層、スイッチはデータリンク層。だから答えは …";
  function memoFold(memoBox, textarea, onToggle) {
    const title = memoBox.querySelector(".memo-title");
    const calcPlaceholder = textarea.placeholder; // HTML に書いてある計算用の例を覚えておく
    const btn = make("button", "memo-open");
    btn.type = "button";
    memoBox.before(btn);
    const state = { calc: false, open: false, off: true };

    function paint() {
      memoBox.hidden = state.off || !state.open;
      btn.hidden = state.off || state.calc; // 計算問題は開きっぱなしなので、ボタンはいらない
      btn.setAttribute("aria-expanded", String(state.open));
      btn.textContent = state.open ? "✎ メモを閉じる" : "✎ メモを書く";
    }
    btn.addEventListener("click", () => {
      state.open = !state.open;
      paint();
      onToggle();
    });
    paint(); // 問題を出すまでは、ボタンもメモ欄も隠しておく

    return {
      // 新しい問題を出すとき(計算なら開く、それ以外は閉じた状態から)
      set(q) {
        Object.assign(state, { calc: Boolean(q.calc), open: Boolean(q.calc), off: false });
        title.textContent = state.calc ? "計算メモ" : "メモ";
        textarea.placeholder = state.calc ? calcPlaceholder : PLAIN_MEMO_PLACEHOLDER;
        textarea.setAttribute("aria-label", title.textContent);
        paint();
      },
      // メモ欄を使わない問題(線でつなぐ問題)
      hide() {
        state.off = true;
        paint();
      },
      isOpen: () => !state.off && state.open,
    };
  }

  Object.assign(window.App, { NUMBERS, make, explainBox, shuffle, sourceText, renderExtras, renderChoices, matchItems, matchNote, storage, memoFold });
})();
