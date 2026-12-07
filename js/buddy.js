// おねぇモード：話を聞いてくれるお姉さん(ステラ姉さん)が、答えにリアクションしてくれる
// キャラの絵もセリフもオリジナル。設定でオン・オフできる(端末ごとに覚える)
(() => {
  "use strict";

  const { make, storage } = window.App;
  const KEY = "exam-puzzle:buddy"; // "onee" か "off"
  const NAME = "ステラ姉さん";
  const SVG = "http://www.w3.org/2000/svg";

  // ===== セリフ =====
  // {rate} は正解率に置き換わる
  const LINES = {
    hello: ["Hi! 今日から一緒にやろうね。なんでも話して♡", "Hey hey! ステラよ。間違えたら全部聞かせてね"],
    correct: [
      "Oh my god!! 天才じゃん!!",
      "Yes!! それそれ、完璧！",
      "Wow wow wow, 正解〜！迷いなかったね",
      "ちょっと待って、かっこよすぎない？",
      "ほらね、できるって知ってた♡",
      "That's it!! 本番もその調子よ",
    ],
    streak3: ["3問連続！ノッてきたね〜!!", "Three in a row!! 今日キレてる〜"],
    streak5: ["5連続!? Oh my god, 止まらないじゃん!!", "Five!! ちょっと、私の出番ないんだけど!?"],
    streak10: ["10連続…ちょっと待って、本番もう受かってない？", "TEN!? Okay, 今日のMVPはあなたで決まり"],
    wrong: [
      "Wait wait wait... 何があったの？話して！",
      "No way... でも大丈夫、ここで間違えてよかったのよ",
      "Oh no, honey… どこで迷ったか聞かせて？",
      "えっ、そっち選んだの!? 気持ちはわかる。で、なんで？",
      "全然OK！本番じゃなくてよかった〜。何が引っかかった？",
    ],
    lucky: ["正直でえらい！そういうの一番大事よ", "「たまたま」って言えるの、本当に強い人よ", "OK OK、じゃあ明日もう一回会おうね"],
    timeOver: ["時間は気にしないで、まず最後まで解いたのがえらい", "Take your time… でも本番は1問5分が目安ね。一緒に慣れていこ"],
    memoText: ["That makes sense! 言葉にできたら、もう勝ちよ", "Mm-hm, mm-hm… 完璧な分析じゃない？", "ちゃんと振り返れるの、本当に尊敬する"],
    memo: {
      unknown: ["知らなかったなら、今日知れたってことじゃん！Lucky!", "初耳だった？じゃあ今日から友達ね、その用語と"],
      confused: ["似た用語ね〜わかる、あれ双子みたいだもん", "Oh I know, あれ紛らわしすぎるのよ。違いを1行で書いとこ？"],
      calc: ["計算ミス!? Ugh、あれ一番くやしいやつ…", "途中式を書けば絶対いける。あなたならできる"],
      misread: ["問題文がいじわるなのよ、あなたは悪くない", "「適切でないもの」系？あれは罠よ、罠"],
      time: ["時間との勝負ね…でも解こうとしたのがえらいのよ", "急がなくていいの、まず正確に。速さはあとからついてくる"],
      unclear: ["わかる、この問題わかりにくいよね!? 私もそう思う", "Honestly? これは問題のほうが悪い"],
    },
    summaryHigh: ["Oh my god, {rate}%!? もう教えることないんだけど!!", "{rate}%… You're a star. 今日は自分をほめてね"],
    summaryMid: ["{rate}%! いい感じよ。間違えたところだけ一緒に見直そ", "Not bad at all! {rate}%、ここから伸びるやつよ"],
    summaryLow: ["{rate}%…でもね、今日やったこと自体がすごいの。間違えた問題、明日また会おうね", "大丈夫、伸びしろしかないってこと！{rate}%から一緒に上げよ"],
  };

  // セリフの種類ごとの表情
  const FACE = {
    hello: "happy", correct: "happy", streak3: "happy", streak5: "happy", streak10: "happy",
    wrong: "surprised", lucky: "listen", timeOver: "listen", memoText: "happy", memo: "listen",
    summaryHigh: "happy", summaryMid: "listen", summaryLow: "listen",
  };

  const enabled = () => storage.get(KEY) === "onee";

  // 同じセリフが続かないように、前回と違うものを選ぶ
  const lastLine = {};
  function pick(kind, sub) {
    const list = sub ? LINES[kind][sub] : LINES[kind];
    if (!list || !list.length) return "";
    const id = sub ? `${kind}.${sub}` : kind;
    let line = list[Math.floor(Math.random() * list.length)];
    if (list.length > 1 && line === lastLine[id]) line = list[(list.indexOf(line) + 1) % list.length];
    lastLine[id] = line;
    return line;
  }

  // ===== 絵(SVGで描くオリジナルのキャラ) =====
  // 色はふだん CSS(style.css)で決める。ただ、CSS が古いまま・読み込めないときでも絵が崩れないように、
  // 同じ色を SVG の属性にも書いておく(CSS があれば CSS の方が優先される)
  const PAINT = {
    hair: { fill: "#c98a4b" },
    skin: { fill: "#f6d6bf" },
    top: { fill: "#e86f8e" },
    cheek: { fill: "#f29bb0", opacity: 0.6 },
    hoop: { fill: "none", stroke: "#e4b23c", "stroke-width": 1.8 },
    line: { fill: "none", stroke: "#4a2c22", "stroke-width": 2.4, "stroke-linecap": "round" },
    thin: { "stroke-width": 1.8 },
    eye: { fill: "#4a2c22" },
    mouth: { fill: "#b9415e" },
  };

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG, tag);
    (attrs.class || "").split(" ").forEach((c) => {
      Object.entries(PAINT[c] || {}).forEach(([k, v]) => node.setAttribute(k, v));
    });
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
    return node;
  }

  // 表情ごとの、目・まゆ・口
  const PARTS = {
    happy: {
      eyes: [["path", { d: "M37 47 q5 -6 10 0", class: "line" }], ["path", { d: "M53 47 q5 -6 10 0", class: "line" }]],
      brows: [["path", { d: "M35 38 q6 -4 12 -1", class: "line thin" }], ["path", { d: "M53 37 q6 -3 12 1", class: "line thin" }]],
      mouth: [["path", { d: "M40 58 q10 12 20 0 z", class: "mouth" }]],
    },
    surprised: {
      eyes: [["circle", { cx: 42, cy: 47, r: 3.6, class: "eye" }], ["circle", { cx: 58, cy: 47, r: 3.6, class: "eye" }]],
      brows: [["path", { d: "M35 35 q6 -6 12 -3", class: "line thin" }], ["path", { d: "M53 32 q6 -3 12 3", class: "line thin" }]],
      mouth: [["ellipse", { cx: 50, cy: 61, rx: 4.5, ry: 5.5, class: "mouth" }]],
    },
    listen: {
      eyes: [["path", { d: "M37 48 q5 3 10 0", class: "line" }], ["path", { d: "M53 48 q5 3 10 0", class: "line" }]],
      brows: [["path", { d: "M35 39 q6 -2 12 0", class: "line thin" }], ["path", { d: "M53 39 q6 -2 12 0", class: "line thin" }]],
      mouth: [["path", { d: "M43 60 q7 5 14 0", class: "line" }]],
    },
  };

  function avatar(face) {
    // width・height も書いておく(CSS がなくても、画面いっぱいの大きさにならないように)
    const svg = svgEl("svg", { viewBox: "0 0 100 100", width: 58, height: 58, class: "buddy-face", "aria-hidden": "true" });
    // 後ろ髪(ふわっと長いウェーブ)
    svg.append(svgEl("path", { d: "M18 52 C10 24 30 8 50 8 C72 8 90 24 82 52 C88 70 84 88 74 96 L26 96 C16 88 12 70 18 52 Z", class: "hair" }));
    // 顔・首・肩
    svg.append(svgEl("rect", { x: 43, y: 70, width: 14, height: 12, rx: 4, class: "skin" }));
    svg.append(svgEl("path", { d: "M22 100 C24 84 36 80 50 80 C64 80 76 84 78 100 Z", class: "top" }));
    svg.append(svgEl("ellipse", { cx: 50, cy: 50, rx: 24, ry: 26, class: "skin" }));
    // 前髪(横に流す)
    svg.append(svgEl("path", { d: "M26 44 C26 24 40 18 54 20 C66 22 76 30 75 44 C68 34 58 30 46 34 C38 36 31 40 26 44 Z", class: "hair" }));
    // ほっぺ・フープピアス
    svg.append(svgEl("ellipse", { cx: 36, cy: 56, rx: 4, ry: 2.4, class: "cheek" }));
    svg.append(svgEl("ellipse", { cx: 64, cy: 56, rx: 4, ry: 2.4, class: "cheek" }));
    svg.append(svgEl("circle", { cx: 25.5, cy: 60, r: 4.5, class: "hoop" }));
    svg.append(svgEl("circle", { cx: 74.5, cy: 60, r: 4.5, class: "hoop" }));
    // 表情
    const p = PARTS[face] || PARTS.happy;
    [...p.brows, ...p.eyes, ...p.mouth].forEach(([tag, attrs]) => svg.append(svgEl(tag, attrs)));
    return svg;
  }

  // ===== 吹き出し =====
  // 返り値 { el, say(kind, ctx) }。おねぇモードがオフなら null
  function bubble(kind, ctx = {}) {
    if (!enabled()) return null;
    const el = make("div", "buddy");
    el.setAttribute("role", "status"); // 読み上げソフトにも、セリフが変わったことを伝える
    const face = make("div", "buddy-avatar");
    const talk = make("div", "buddy-talk");
    const name = make("p", "buddy-name", NAME);
    const text = make("p", "buddy-text");
    talk.append(name, text);
    el.append(face, talk);

    function say(k, c = {}) {
      const line = pick(k, c.sub).replace("{rate}", c.rate ?? "");
      if (!line) return;
      face.replaceChildren(avatar(FACE[k] || "happy"));
      text.textContent = line;
      // 話すたびに、ぴょこっと動く(アニメーションを最初から)
      el.classList.remove("pop");
      void el.offsetWidth;
      el.classList.add("pop");
    }
    say(kind, ctx);
    return { el, say };
  }

  // 結果の種類から、セリフの種類を決める
  function answerKind({ ok, over, streak }) {
    if (over) return "timeOver";
    if (!ok) return "wrong";
    if (streak >= 10 && streak % 5 === 0) return "streak10";
    if (streak === 5) return "streak5";
    if (streak === 3) return "streak3";
    return "correct";
  }

  function summaryKind(rate) {
    return rate >= 80 ? "summaryHigh" : rate >= 50 ? "summaryMid" : "summaryLow";
  }

  // ===== オン・オフのボタン(タイトルの横) =====
  const toggle = document.getElementById("buddy-toggle");
  const toast = document.getElementById("buddy-toast");
  function paintToggle() {
    toggle.textContent = `おねぇモード：${enabled() ? "ON" : "OFF"}`;
    toggle.setAttribute("aria-pressed", String(enabled()));
  }
  toggle.addEventListener("click", () => {
    storage.set(KEY, enabled() ? "off" : "onee");
    paintToggle();
    // オンにしたら、あいさつを少しだけ出す
    if (enabled()) {
      const b = bubble("hello");
      toast.replaceChildren(b.el);
      toast.hidden = false;
      clearTimeout(toast.timer);
      toast.timer = setTimeout(() => (toast.hidden = true), 3500);
    } else {
      toast.hidden = true;
    }
  });
  toast.addEventListener("click", () => (toast.hidden = true));
  paintToggle();

  window.App.buddy = { enabled, bubble, answerKind, summaryKind };
})();
