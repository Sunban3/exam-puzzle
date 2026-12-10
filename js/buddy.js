// おねぇモード：話を聞いてくれるお姉さん(ステラ姉さん)が、画面の右下にずっといて、しゃべってくれる
// キャラの絵もセリフも設定もオリジナル。オン・オフとおしゃべり度は、端末ごとに覚える
(() => {
  "use strict";

  const { make, storage, records } = window.App;
  const KEY = "exam-puzzle:buddy";             // "onee" か "off"
  const TALK_KEY = "exam-puzzle:buddy-talk";   // おしゃべり度 "lots" / "normal" / "quiet"
  const SEEN_KEY = "exam-puzzle:buddy-seen";   // 最後に会った日(久しぶりかどうか)
  const VOICE_KEY = "exam-puzzle:buddy-voice"; // 声 "on" / "off"
  const NAME = "ステラ姉さん";
  const SVG = "http://www.w3.org/2000/svg";
  const BUBBLE_MS = 9000;                      // 吹き出しを出しておく時間
  const IDLE_MS = [40000, 120000];             // 答えないでいると、話しかける時間(40秒・2分)
  const DAY = 24 * 60 * 60 * 1000;

  // ===== プロフィール(おねぇの設定) =====
  const PROFILE = [
    ["名前", "ステラ（Stella）"],
    ["年齢", "27歳"],
    ["出身", "アメリカ・シアトル（コーヒーの街）"],
    ["仕事", "東京でインフラエンジニア。クラウドとネットワークの担当"],
    ["資格", "基本情報は1回落ちて、2回目で合格。そのあと応用情報も取った"],
    ["好きなもの", "コーヒー（1日3杯）、カラオケ、冗長化された構成"],
    ["苦手なもの", "単一障害点、金曜日の夕方のデプロイ"],
    ["口ぐせ", "「Oh my god」「話して！」"],
    ["ひと言", "間違えた話を聞くのが、いちばん好き。だってそこが伸びるところだもん"],
  ];

  // ===== セリフ =====
  // {rate} は正解率に置き換わる
  const LINES = {
    hello: ["Hi! 今日から一緒にやろうね。なんでも話して♡", "Hey hey! ステラよ。間違えたら全部聞かせてね"],
    voiceTest: ["Hello! 聞こえる？ステラよ。声でも応援するね", "Can you hear me? よかった、これで一緒にしゃべれるね"],
    // サイトを開いたとき(時間帯で変わる)
    greetMorning: ["Good morning! 朝から勉強、えらすぎない？", "おはよ〜！コーヒー飲んだ？私はもう2杯目"],
    greetDay: ["Hi! お昼の勉強タイムね、一緒にやろ", "Hey! 今日もちょっとずつ、いこ"],
    greetEvening: ["お疲れさま！仕事のあとに勉強とか、尊敬しかない", "Evening! 今日はどんな一日だった？"],
    greetLate: ["こんな時間まで!? 無理しないでね。10問だけやって寝よ", "夜ふかしさん発見。…私も起きてるけど♡"],
    welcomeBack: ["久しぶり〜!! 会いたかった！忘れかけたこと、一緒に取り戻そ", "Oh my god, おかえり！続きやろっか"],
    // 問題が出たとき
    question: ["これは落ち着いて読めばいけるやつ", "選択肢、全部読んでから決めよ", "どれどれ…一緒に見よ", "キーワードに注目ね", "うーん、私も考えてる…"],
    questionCalc: ["計算ね！途中式書いてこ", "メモ欄使っていいのよ、遠慮しないで", "ヒントのテクニック、見てもいいんだからね"],
    questionB: ["科目B！トレース表、使お", "まず何を聞かれてるか確認ね", "変数を2〜3個タップして追うのがコツよ"],
    revenge: ["あ、これ前に間違えたやつ！リベンジよ", "見覚えあるでしょ？前回の自分を超えてこ"],
    // 考えている間
    idle1: ["ゆっくりでいいよ。私はずっとここにいる", "迷ったら、消せる選択肢から消してこ"],
    idle2: ["Take your time… わからなくても、選んでから考えるのもアリよ", "Hmm… 本番なら一回飛ばして、あとで戻るのもテクよ"],
    // タブを変えたとき
    view: {
      match: ["用語あてはめね！線でつなぐの、楽しいよね", "あてはめいこ！似た用語、見分けてこ"],
      choice: ["4択いこ！テンポよくね", "4択ね。迷ったら消去法よ"],
      term: ["用語カードね。わかんなくても、めくれば覚えるわよ", "黙々タイム？いいわね、付き合うわ"],
      kamokuB: ["科目B…ここが山場よ。一緒にがんばろ", "科目Bね。トレース表、私も見てるから"],
      battle: ["バトル!? 負けず嫌いの血が騒ぐわね", "敵がいると燃えるタイプでしょ？知ってる♡"],
      analysis: ["自己分析ね、どれどれ…伸びしろ、見せて", "Let me see… 苦手なところ、一緒に見よ"],
    },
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
    battleStart: ["バトル!? 燃えてきた！一緒にぶっ飛ばそ", "Let's go! あなたなら勝てる、私が保証する"],
    battleCombo: ["Oh my god, {rate}コンボ!! 止まらないじゃない", "{rate}コンボ！その調子、そのまま押しきって！", "Wow wow wow, {rate}連続!? 天才すぎ"],
    battleWin: ["勝った〜!! Amazing! 今の、本番でもいけるやつよ", "You did it!! 負けず嫌い、最高の才能ね"],
    battleLose: ["くやしい〜!! でも間違えた問題、今見直せば次は勝てる", "Don't worry、負けた問題が一番伸びるの。リベンジしよ"],
    summaryLow: ["{rate}%…でもね、今日やったこと自体がすごいの。間違えた問題、明日また会おうね", "大丈夫、伸びしろしかないってこと！{rate}%から一緒に上げよ"],
  };


  // セリフの種類ごとの表情
  const FACE = {
    hello: "happy", voiceTest: "happy", greetMorning: "happy", greetDay: "happy", greetEvening: "listen", greetLate: "surprised",
    welcomeBack: "happy", question: "listen", questionCalc: "listen", questionB: "listen", revenge: "happy",
    idle1: "listen", idle2: "listen", view: "happy",
    correct: "happy", streak3: "happy", streak5: "happy", streak10: "happy",
    wrong: "surprised", lucky: "listen", timeOver: "listen", memoText: "happy", memo: "listen",
    summaryHigh: "happy", summaryMid: "listen", summaryLow: "listen",
    battleStart: "happy", battleCombo: "surprised", battleWin: "happy", battleLose: "listen",
  };

  // おしゃべり度：どの重さのセリフまで言うか
  //   high … 答え・メモ・結果へのリアクション(静かでも言う)
  //   mid  … あいさつ・タブを変えたとき・考えている間
  //   low  … 問題が出たとき(よくしゃべるなら毎回、ふつうなら3回に1回くらい)
  const TALK_LEVELS = [
    { key: "lots", label: "よくしゃべる" },
    { key: "normal", label: "ふつう" },
    { key: "quiet", label: "静か（答えたときだけ）" },
  ];
  const talkLevel = () => (TALK_LEVELS.some((t) => t.key === storage.get(TALK_KEY)) ? storage.get(TALK_KEY) : "normal");

  const enabled = () => storage.get(KEY) === "onee";
  const voiceOn = () => storage.get(VOICE_KEY) === "on";

  // ===== 声(ブラウザの読み上げ機能 Web Speech API) =====
  // 英語の部分は英語の声、日本語の部分は日本語の声で読む(日本語の声で英語を読むと、カタカナ読みになるため)
  const synth = window.speechSynthesis || null;
  // 女性っぽい声として知られている名前(端末によって入っている声が違う。なければ、その言語のどれか)
  const PREFERRED = {
    ja: /Kyoko|O-ren|Haruka|Nanami|Ayumi|Mizuki|Google 日本語/i,
    en: /Samantha|Ava|Allison|Susan|Zira|Jenny|Aria|Google US English/i,
  };
  function voiceFor(lang) {
    if (!synth) return null;
    const short = lang.slice(0, 2);
    const voices = synth.getVoices().filter((v) => v.lang.replace("_", "-").toLowerCase().startsWith(short));
    return voices.find((v) => PREFERRED[short].test(v.name)) || voices[0] || null;
  }

  // セリフを、英語のかたまりと日本語のかたまりに分ける
  //   "Oh my god!! 天才じゃん!!" → ["Oh my god!!", "天才じゃん!!"]
  function splitByLanguage(line) {
    const text = line.replace(/[♡〜]/g, " ").replace(/\.{2,}|…/g, "、"); // 読み上げで変な音になる記号を整える
    return (text.match(/[A-Za-z][A-Za-z'’,.!?\s-]*|[^A-Za-z]+/g) || [])
      .map((t) => t.trim())
      .filter((t) => t && !/^[\s、。!！?？,.]+$/.test(t)) // 記号だけのかたまりは読まない
      .map((t) => ({ text: t, lang: /^[A-Za-z]/.test(t) ? "en-US" : "ja-JP" }));
  }

  function stopVoice() {
    try {
      if (synth) synth.cancel();
    } catch {
      /* 止められなくても、続ける */
    }
  }

  function speak(line) {
    if (!synth || !voiceOn()) return;
    // 読み上げは、端末やブラウザの状態によって失敗することがある
    // 声が出なくても、答える・次へ進むなどの処理は絶対に止めないように、ここでエラーを受け止める
    try {
      synth.cancel(); // 前のセリフを読んでいる途中なら止めて、新しい方を読む
      splitByLanguage(line).forEach(({ text, lang }) => {
        const u = new SpeechSynthesisUtterance(text);
        u.lang = lang;
        const v = voiceFor(lang);
        if (v) u.voice = v;
        u.rate = lang === "en-US" ? 1.0 : 1.1;
        u.pitch = 1.2; // 少し高め(明るい感じ)
        synth.speak(u); // 順番に読まれる(前のかたまりが終わってから次)
      });
    } catch {
      /* 声は出せなかったけど、吹き出しの文字は出ているので、そのまま続ける */
    }
  }
  // 声の一覧は、あとから読み込まれることがあるので、そのときに選び直せるようにしておく
  if (synth && "onvoiceschanged" in synth) synth.onvoiceschanged = () => {};

  // 同じセリフが続かないように、前回と違うものを選ぶ
  const lastLine = {};
  function pick(kind, sub) {
    const group = LINES[kind];
    const list = sub ? group && group[sub] : group;
    if (!Array.isArray(list) || !list.length) return "";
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

  // ===== 画面の右下にずっといる「ドック」 =====
  const dock = make("aside", "buddy-dock");
  dock.setAttribute("aria-label", NAME);
  dock.hidden = true;
  const bubble = make("div", "buddy-dock-bubble");
  bubble.setAttribute("role", "status"); // 読み上げソフトにも、セリフが変わったことを伝える
  const nameEl = make("p", "buddy-name", NAME);
  const textEl = make("p", "buddy-text");
  bubble.append(nameEl, textEl);
  const faceBtn = make("button", "buddy-dock-face");
  faceBtn.type = "button";
  faceBtn.setAttribute("aria-label", `${NAME}のプロフィール`);
  dock.append(bubble, faceBtn);
  document.body.append(dock);

  let hideTimer = null;
  let lastSpokeAt = 0;
  let idleTimers = [];

  function setFace(face) {
    faceBtn.replaceChildren(avatar(face));
  }

  // しゃべる。level でおしゃべり度に合わせて、言うかどうかを決める
  function say(kind, ctx = {}, level = "high") {
    if (!enabled()) return false;
    const talk = talkLevel();
    if (level !== "high" && talk === "quiet") return false;
    if (level === "low" && talk === "normal" && Math.random() > 0.35) return false;
    // 軽いセリフは、ほかのセリフを言ったばかりなら言わない(かぶらないように)
    if (level !== "high" && Date.now() - lastSpokeAt < 4000) return false;

    const line = pick(kind, ctx.sub).replace("{rate}", ctx.rate ?? "");
    if (!line) return false;
    lastSpokeAt = Date.now();
    setFace(FACE[kind] || "happy");
    textEl.textContent = line;
    speak(line);
    bubble.hidden = false;
    // 話すたびに、ぴょこっと動く(アニメーションを最初から)
    dock.classList.remove("pop");
    void dock.offsetWidth;
    dock.classList.add("pop");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => (bubble.hidden = true), BUBBLE_MS); // しばらくしたら吹き出しを閉じる(顔は残る)
    return true;
  }
  bubble.addEventListener("click", () => (bubble.hidden = true));

  // ===== いろいろな場面 =====
  function stopIdle() {
    idleTimers.forEach(clearTimeout);
    idleTimers = [];
  }

  // 問題が出たとき。mode は "match" / "choice" / "kamokuB"
  function onQuestion(q, mode) {
    stopIdle();
    if (!enabled() || !q) return;
    const last = records.get(mode, q.id)?.history.at(-1);
    const kind = last && !last.ok ? "revenge" : mode === "kamokuB" ? "questionB" : q.calc ? "questionCalc" : "question";
    // 問題が表示されてから、少しだけ間をおいて話す
    setTimeout(() => say(kind, {}, kind === "revenge" ? "mid" : "low"), 700);
    idleTimers = IDLE_MS.map((ms, i) => setTimeout(() => say(i === 0 ? "idle1" : "idle2", {}, "mid"), ms));
  }

  function onAnswered() {
    stopIdle();
  }

  function onView(view) {
    stopIdle();
    say("view", { sub: view }, "mid");
  }

  // サイトを開いたときのあいさつ(何日かぶりなら「久しぶり」)
  function greet() {
    const today = new Date().toISOString().slice(0, 10);
    const seen = storage.get(SEEN_KEY) || "";
    storage.set(SEEN_KEY, today);
    if (/^\d{4}-\d{2}-\d{2}$/.test(seen) && Date.parse(today) - Date.parse(seen) >= 3 * DAY) return say("welcomeBack", {}, "mid");
    const h = new Date().getHours();
    const kind = h < 5 || h >= 23 ? "greetLate" : h < 11 ? "greetMorning" : h < 17 ? "greetDay" : "greetEvening";
    return say(kind, {}, "mid");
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

  // ===== プロフィール(顔を押すと開く) =====
  const profile = make("dialog", "buddy-profile");
  profile.setAttribute("aria-label", `${NAME}のプロフィール`);
  document.body.append(profile);

  function openProfile() {
    const head = make("div", "buddy-profile-head");
    const big = make("div", "buddy-profile-face");
    big.append(avatar("happy"));
    const close = make("button", "changelog-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "閉じる");
    close.addEventListener("click", () => profile.close());
    head.append(big, make("h2", null, NAME), close);

    const table = make("dl", "buddy-profile-list");
    PROFILE.forEach(([k, v]) => table.append(make("dt", null, k), make("dd", null, v)));

    // おしゃべり度
    const talk = make("div", "buddy-talk-level");
    talk.append(make("p", "buddy-talk-title", "おしゃべり度"));
    const chips = make("div", "chips");
    function drawChips() {
      chips.replaceChildren(
        ...TALK_LEVELS.map((t) => {
          const c = make("button", "chip", t.label);
          c.type = "button";
          c.setAttribute("aria-pressed", String(talkLevel() === t.key));
          c.addEventListener("click", () => {
            storage.set(TALK_KEY, t.key);
            drawChips();
          });
          return c;
        })
      );
    }
    drawChips();
    talk.append(chips);

    // 声のあり・なし
    talk.append(make("p", "buddy-talk-title", "声"));
    const voiceChips = make("div", "chips");
    function drawVoice() {
      voiceChips.replaceChildren(
        ...[
          { key: "off", label: "なし" },
          { key: "on", label: "あり" },
        ].map((o) => {
          const c = make("button", "chip", o.label);
          c.type = "button";
          c.setAttribute("aria-pressed", String((voiceOn() ? "on" : "off") === o.key));
          c.disabled = o.key === "on" && !synth; // 読み上げが使えないブラウザでは選べない
          c.addEventListener("click", () => {
            storage.set(VOICE_KEY, o.key);
            drawVoice();
            // 押した今しゃべる(iPhone・iPad は、画面を触ったときでないと最初の声を出せないため)
            if (o.key === "on") say("voiceTest");
            else stopVoice();
          });
          return c;
        })
      );
    }
    drawVoice();
    talk.append(voiceChips);
    if (!synth) talk.append(make("p", "an-note", "このブラウザは読み上げに対応していないので、声は出せません"));

    profile.replaceChildren(head, table, talk);
    profile.showModal ? profile.showModal() : profile.setAttribute("open", "");
  }
  faceBtn.addEventListener("click", openProfile);
  profile.addEventListener("click", (e) => {
    if (e.target === profile) profile.close();
  });

  // ===== オン・オフ =====
  const toggle = document.getElementById("buddy-toggle");
  function apply() {
    const on = enabled();
    toggle.textContent = `おねぇモード：${on ? "ON" : "OFF"}`;
    toggle.setAttribute("aria-pressed", String(on));
    dock.hidden = !on;
    document.body.classList.toggle("buddy-on", on); // 下に余白をつけて、ドックが中身を隠さないように
    if (on) setFace("happy");
    else {
      stopIdle();
      stopVoice(); // オフにしたら、しゃべっている途中でも止める
    }
  }
  toggle.addEventListener("click", () => {
    storage.set(KEY, enabled() ? "off" : "onee");
    apply();
    if (enabled()) say("hello");
  });
  apply();
  if (enabled()) setTimeout(greet, 600);

  window.App.buddy = { splitByLanguage, enabled, say, onQuestion, onAnswered, onView, stopIdle, answerKind, summaryKind };
})();
