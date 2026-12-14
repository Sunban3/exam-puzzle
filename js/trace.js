// 科目Bのプログラムを「触れる」ようにする部品
//  ・変数をタップすると、トレース表の列に集まり、同じ変数が同じ色に光る
//  ・行番号をタップすると「いまここ」の印をつけられる
//  ・トレース表は行を足すと前の行の値を引き継ぐ
//  ・if / elseif / while をタップすると、その条件が列になり、マスをタップして「真 → 偽 → 空」を切り替えられる
(() => {
  "use strict";

  const { make } = window.App;

  // 擬似言語のキーワード(変数ではないので、タップの対象にしない)
  const KEYWORDS = new Set([
    "if", "elseif", "else", "endif", "while", "endwhile", "do", "for", "endfor",
    "and", "or", "not", "mod", "return", "to", "from", "increasing", "decreasing",
    "true", "false", "null", "of", "in", "is", "empty",
  ]);
  const colorOf = (n) => `var(--c${(n % 4) + 1})`;
  const COND_KW = new Set(["if", "elseif", "while"]);   // 条件の列にできるキーワード
  const TF = ["", "真", "偽"];                          // 条件のマスはタップでこの順に回る

  // その行の if / elseif / while の条件式を取り出す。「while (data[i] ＜ pivot)」→「data[i] ＜ pivot」
  // キーワードのあとの最初の「(」から、対応する「)」までを数えて切り出す(中のカッコも数える)
  function condOf(line) {
    const m = line.match(/\b(if|elseif|while)\b/);
    if (!m) return null;
    const open = line.indexOf("(", m.index);
    if (open < 0) return null;
    let depth = 0;
    for (let i = open; i < line.length; i++) {
      if (line[i] === "(") depth++;
      else if (line[i] === ")" && --depth === 0) return line.slice(open + 1, i).trim();
    }
    return line.slice(open + 1).trim();
  }
  const MIN_CHARS = 4;  // 入力欄のいちばん狭い幅(文字数)
  const MAX_CHARS = 20; // いちばん広い幅。これより長い値は、欄の中で横にスクロールする

  // assist … true なら、プログラムの変数や if / while をタップして列にできる(補助あり)
  //           false なら、列は自分で名前を打って足す(本番形式)。前のアプリは今までどおり補助あり
  function createTrace({ codeEl, tableEl, assist = true }) {
    const state = {
      vars: [],        // 列の順。変数はその名前、条件は "?3"(3行目の条件)のように ? で始まる
      conds: {},       // 条件の列の見出し { "?3": "i ≦ n" }。自分で足した真偽の列は "?c1" のような名前
      nCustom: 0,      // 自分で足した真偽の列の通し番号
      rows: [],        // 各行の値 [{ 変数名: 値 }]
      currentLine: null,
    };

    // ===== プログラムの表示 =====
    // 1行ずつ、英字で始まる名前(識別子)をボタンにする
    const IDENT = /[A-Za-z_][A-Za-z0-9_]*/g;

    function renderCode(code) {
      state.currentLine = null;
      const lines = code.split("\n");
      codeEl.replaceChildren(
        ...lines.map((line, n) => {
          const row = make("div", "code-line");
          row.dataset.line = n;

          const no = make("button", "line-no", String(n + 1));
          no.type = "button";
          no.title = "ここに「いまここ」の印をつける";
          no.addEventListener("click", () => markLine(n));

          const body = make("span", "line-body");
          const cond = condOf(line), condKey = "?" + (n + 1);
          if (cond) state.conds[condKey] = cond;
          splitLine(line).forEach((part) => {
            if (part.plain) body.append(make("span", part.plain, part.text));
            else appendCode(body, part.text, cond ? condKey : null);
          });

          row.append(no, body);
          return row;
        })
      );
      paintVars();
    }

    // 1行を「プログラム部分」と「文字列・コメント部分」に分ける
    // 文字列 "A" やコメント // ... の中の英字は変数ではないので、タップの対象から外す
    const PLAIN = /"[^"]*"|“[^”]*”|\/\/.*$|\/\*.*?\*\//g;
    function splitLine(line) {
      const parts = [];
      let last = 0;
      for (const m of line.matchAll(PLAIN)) {
        if (m.index > last) parts.push({ text: line.slice(last, m.index) });
        const isComment = m[0].startsWith("/");
        parts.push({ text: m[0], plain: isComment ? "comment" : "str" });
        last = m.index + m[0].length;
      }
      if (last < line.length) parts.push({ text: line.slice(last) });
      return parts;
    }

    // プログラム部分の英字の名前(識別子)をボタンにする
    function appendCode(body, text, condKey) {
      if (!assist) { body.append(document.createTextNode(text)); return; }   // 補助なし:ただの文字として出す
      let last = 0;
      for (const m of text.matchAll(IDENT)) {
        const name = m[0];
        const before = text.slice(last, m.index);
        if (before) body.append(document.createTextNode(before));
        const isCall = text[m.index + name.length] === "("; // 関数の呼び出しは対象外
        if (condKey && COND_KW.has(name)) {
          // if / elseif / while はボタンにして、押すとその行の条件が列になる
          const c = make("button", "kw cond", name);
          c.type = "button";
          c.dataset.var = condKey;
          c.title = "条件「" + state.conds[condKey] + "」をトレース表に入れる";
          c.addEventListener("click", () => toggleVar(condKey));
          body.append(c);
        } else if (KEYWORDS.has(name) || isCall) {
          body.append(make("span", "kw", name));
        } else {
          const v = make("button", "var", name);
          v.type = "button";
          v.dataset.var = name;
          v.addEventListener("click", () => toggleVar(name));
          body.append(v);
        }
        last = m.index + name.length;
      }
      if (last < text.length) body.append(document.createTextNode(text.slice(last)));
    }

    function markLine(n) {
      state.currentLine = state.currentLine === n ? null : n;
      codeEl.querySelectorAll(".code-line").forEach((row) => {
        row.classList.toggle("current", Number(row.dataset.line) === state.currentLine);
      });
    }

    // 集めた変数に色をつける(プログラム中の同じ名前を全部)
    function paintVars() {
      codeEl.querySelectorAll(".var, .cond").forEach((v) => {
        const i = state.vars.indexOf(v.dataset.var);
        v.classList.toggle("picked", i >= 0);
        if (i >= 0) v.style.setProperty("--pair", colorOf(i));
        else v.style.removeProperty("--pair");
      });
    }

    function toggleVar(name) {
      const i = state.vars.indexOf(name);
      if (i >= 0) state.vars.splice(i, 1);
      else state.vars.push(name);
      if (state.rows.length === 0 && state.vars.length) state.rows.push({});
      paintVars();
      renderTable();
    }

    // ===== トレース表 =====
    // 列を自分で足す欄。「＋値の列」は値を打つ列、「＋真偽の列」はタップで真/偽を切り替える列
    function addColumnForm() {
      const box = make("div", "trace-addcol");
      const input = make("input");
      input.type = "text";
      input.placeholder = "列の名前(例: i, sum, i ≦ n)";
      input.setAttribute("aria-label", "トレース表に足す列の名前");
      const addVal = make("button", "trace-addval", "＋値の列");
      const addTf = make("button", "trace-addtf", "＋真偽の列");
      addVal.type = addTf.type = "button";
      const add = (tf) => {
        const name = input.value.trim();
        if (!name) { input.focus(); return; }
        if (tf) {
          const key = "?c" + ++state.nCustom;   // 真偽の列は ? で始まる名前にして、見出しは conds に入れる
          state.conds[key] = name;
          toggleVar(key);
        } else if (!state.vars.includes(name)) toggleVar(name);
        const again = tableEl.querySelector(".trace-addcol input");
        if (again) again.focus();   // 続けて足せるように、入力欄に戻す
      };
      addVal.addEventListener("click", () => add(false));
      addTf.addEventListener("click", () => add(true));
      // Enter は「＋値の列」。click() にすると、外から見張っている解析ゲージにもクリックとして届く
      input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); addVal.click(); } });
      box.append(input, addVal, addTf);
      return box;
    }

    function renderTable() {
      if (state.vars.length === 0) {
        tableEl.replaceChildren(addColumnForm(), make("p", "trace-empty", assist
          ? "列の名前を入れて足すか、プログラムの変数をタップしよう。if・while をタップすると条件(真/偽)の列になるよ"
          : "追いたい変数や条件の名前を入れて、列を足そう(本番と同じく、何を追うかは自分で決める)"));
        return;
      }

      const table = make("table", "trace-table");
      const head = make("tr");
      head.append(make("th", null, "手順"));
      state.vars.forEach((name, i) => {
        const th = make("th");
        th.style.setProperty("--pair", colorOf(i));
        const del = make("button", "trace-del", "×");
        del.type = "button";
        const isCond = name.startsWith("?"), label = isCond ? state.conds[name] : name;
        del.setAttribute("aria-label", `${label}を表から外す`);
        del.addEventListener("click", () => toggleVar(name));
        const span = make("span", "trace-var" + (isCond ? " trace-cond" : ""), isCond && label.length > 18 ? label.slice(0, 18) + "…" : label);
        if (isCond) span.title = label;   // 長い条件は省略して、全文はマウスを乗せると見える
        th.append(span, del);
        head.append(th);
      });
      const thead = make("thead");
      thead.append(head);

      const tbody = make("tbody");
      state.rows.forEach((row, r) => {
        const tr = make("tr");
        tr.append(make("td", "trace-step", String(r + 1)));
        state.vars.forEach((name) => {
          const td = make("td");
          if (name.startsWith("?")) {
            // 条件のマス:タップで 空 → 真 → 偽 → 空
            const tf = make("button", "trace-tf", row[name] || "－");
            tf.type = "button";
            tf.dataset.tf = row[name] || "";
            tf.setAttribute("aria-label", `${r + 1}行目の条件「${state.conds[name]}」`);
            tf.addEventListener("click", () => {
              row[name] = TF[(TF.indexOf(row[name] || "") + 1) % TF.length];
              tf.textContent = row[name] || "－";
              tf.dataset.tf = row[name];
            });
            td.append(tf);
            tr.append(td);
            return;
          }
          const input = make("input");
          input.type = "text";
          input.value = row[name] ?? "";
          input.setAttribute("aria-label", `${r + 1}行目の${name}`);
          fitWidth(input);
          // 入力した値は状態に保存するだけ(表を作り直すと入力中の文字が消えるので、ここでは描き直さない)
          input.addEventListener("input", () => {
            row[name] = input.value;
            fitWidth(input); // 打った文字の長さに合わせて、欄を広げる
          });
          td.append(input);
          tr.append(td);
        });
        tbody.append(tr);
      });
      table.append(thead, tbody);

      const actions = make("div", "trace-actions");
      const add = make("button", "trace-add", "＋1行（前の行の値を引き継ぐ）");
      add.type = "button";
      add.addEventListener("click", () => {
        const last = state.rows[state.rows.length - 1] || {};
        state.rows.push({ ...last }); // 前の行をコピー。変わった値だけ書き換えればいい
        renderTable();
        const inputs = tableEl.querySelectorAll("tbody tr:last-child input");
        if (inputs.length && inputs[0].focus) inputs[0].focus();
      });
      const undo = make("button", "trace-undo", "最後の行を消す");
      undo.type = "button";
      undo.disabled = state.rows.length <= 1;
      undo.addEventListener("click", () => {
        state.rows.pop();
        renderTable();
      });
      actions.append(add, undo);

      const wrap = make("div", "table-wrap");
      wrap.append(table);
      tableEl.replaceChildren(addColumnForm(), wrap, actions);
    }

    // 入力欄の幅を、中の文字の長さに合わせる(8ビットの2進数 00000011 なども全部見えるように)
    // ch は「0 の文字1つ分の幅」。等幅フォントなので、文字数 ＝ 幅になる
    function fitWidth(input) {
      const chars = Math.min(MAX_CHARS, Math.max(MIN_CHARS, input.value.length + 1));
      input.style.width = `calc(${chars}ch + 12px)`; // 12px は左右の余白と枠の分
    }

    // 新しい問題になったら、全部リセット
    function reset(code) {
      state.vars = [];
      state.rows = [];
      state.conds = {};
      state.nCustom = 0;
      renderCode(code || "");
      renderTable();
    }

    return { reset };
  }

  window.App.createTrace = createTrace;
})();
