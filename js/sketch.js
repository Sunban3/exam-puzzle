// 手書きメモ(iPad の Apple Pencil・マウス・指で書ける)
// メモ欄に「文字／手書き」の切り替えをつける。どちらを使うかは端末ごとに覚えておく
(() => {
  "use strict";

  const { make, storage } = window.App;
  const MODE_KEY = "exam-puzzle:memo-mode"; // "text" か "draw"
  const HEIGHTS = [240, 480];               // 手書きの欄の高さ(ふつう・広げた)
  const COLORS = { ink: "--text", red: "--ng" }; // 色はCSSの変数から取る(ダークモードでも見える色になる)

  let mode = storage.get(MODE_KEY) === "draw" ? "draw" : "text"; // 保存値を疑う
  const pads = []; // 作った手書き欄(切り替えを全部の欄にそろえるため)
  let drawing = 0; // いま書いている線の数(書いている間は、ページの文字を選択させない)

  // 書いている間に文字の選択が始まりそうになったら止める
  document.addEventListener("selectstart", (e) => {
    if (drawing) e.preventDefault();
  });

  // ===== 腕や手のひらのタッチを見分ける(ページ全体で使う) =====
  // ペンで書いている最中と、ペンを最後に使ってから少しの間は、指(touch)のタッチを「手が当たっただけ」とみなす
  const PALM_MS = 1500;
  let lastPenAt = 0;
  const markPen = (e) => {
    if (e.pointerType === "pen") lastPenAt = Date.now();
  };
  // capture(true) で、どの要素の上でペンを使っても気づけるようにする
  document.addEventListener("pointerdown", markPen, true);
  document.addEventListener("pointermove", markPen, true);

  function isPalm(pointerType) {
    return pointerType === "touch" && (drawing > 0 || Date.now() - lastPenAt < PALM_MS);
  }

  // memoBox … メモ欄の入れ物、textarea … 文字のメモ
  // onInk … 線を1本書き終わったとき・消したときに呼ぶ(振り返りメモで、手書きを保存するため)
  function attach(memoBox, textarea, { onInk } = {}) {
    const state = {
      strokes: [],      // 書いた線 [{ tool, color, points: [{x, y, w}] }]
      current: null,    // 書いている途中の線(drawn … 画面に描き終わった点の数)
      pending: null,    // 読み込んだけれど、まだ欄の幅が分からなくて描けていない手書き
      tool: "pen",      // "pen" か "eraser"
      color: "ink",
      penSeen: false,   // 一度でもペンを使ったら、指や手のひらでは書かない
      tall: false,
    };

    // ----- 切り替え(文字／手書き) -----
    const switcher = make("div", "memo-switch");
    switcher.setAttribute("role", "group");
    switcher.setAttribute("aria-label", "メモの書き方");
    const btnText = make("button", "chip", "文字");
    const btnDraw = make("button", "chip", "手書き");
    [btnText, btnDraw].forEach((b) => (b.type = "button"));
    btnText.addEventListener("click", () => setMode("text"));
    btnDraw.addEventListener("click", () => setMode("draw"));
    switcher.append(btnText, btnDraw);
    memoBox.querySelector(".memo-title").after(switcher);

    // ----- 手書きの欄 -----
    const wrap = make("div", "sketch");
    const tools = make("div", "sketch-tools");
    const toolBtn = (label, onClick, extra) => {
      const b = make("button", extra ? `sketch-btn ${extra}` : "sketch-btn", label);
      b.type = "button";
      b.addEventListener("click", onClick);
      tools.append(b);
      return b;
    };
    const penInk = toolBtn("ペン", () => choose("pen", "ink"), "ink");
    const penRed = toolBtn("赤ペン", () => choose("pen", "red"), "red");
    const eraser = toolBtn("消しゴム", () => choose("eraser"));
    toolBtn("1つ戻す", () => {
      state.strokes.pop();
      redraw();
      changed();
    });
    toolBtn("全部消す", clear);
    const grow = toolBtn("広げる", () => {
      state.tall = !state.tall;
      grow.textContent = state.tall ? "せまくする" : "広げる";
      resize();
    });

    const canvas = make("canvas", "sketch-canvas");
    canvas.setAttribute("aria-label", "手書きメモ");
    const ctx = canvas.getContext("2d");
    const hint = make("p", "sketch-hint", "Apple Pencil で書くと、手のひらが触れても線は引かれません");
    wrap.append(tools, canvas, hint);
    textarea.after(wrap);

    function choose(tool, color) {
      state.tool = tool;
      if (color) state.color = color;
      penInk.setAttribute("aria-pressed", String(tool === "pen" && state.color === "ink"));
      penRed.setAttribute("aria-pressed", String(tool === "pen" && state.color === "red"));
      eraser.setAttribute("aria-pressed", String(tool === "eraser"));
    }
    choose("pen", "ink");

    // ----- 大きさ：画面の大きさに合わせて、くっきり描けるようにする -----
    // canvas は「見た目の大きさ」と「中の点の数」が別。高解像度の画面では点の数を倍にしないと線がぼやける
    function resize() {
      const width = canvas.clientWidth;
      if (!width) return; // 隠れているときは何もしない
      const height = HEIGHTS[state.tall ? 1 : 0];
      const ratio = window.devicePixelRatio || 1;
      canvas.style.height = `${height}px`;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0); // これ以降は「見た目の px」で描ける
      if (state.pending) {
        state.strokes = fromInk(state.pending, width);
        state.pending = null;
      }
      redraw();
    }
    if (window.ResizeObserver) new ResizeObserver(resize).observe(canvas);

    // ----- 描く -----
    // 色は CSS の変数から取る。getComputedStyle は重いので、描き直すときに1回だけ調べて覚えておく
    let colors = {};
    const readColors = () => {
      const css = getComputedStyle(document.documentElement);
      colors = Object.fromEntries(Object.entries(COLORS).map(([k, v]) => [k, css.getPropertyValue(v).trim() || "#000"]));
    };

    // 線の from 番目の点から最後までを描く(全部描くときは from = 0)
    function drawStroke(s, from = 0) {
      const pts = s.points;
      ctx.save();
      ctx.globalCompositeOperation = s.tool === "eraser" ? "destination-out" : "source-over"; // 消しゴムは「透明で塗る」
      ctx.strokeStyle = colors[s.color] || "#000";
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (from === 0 && pts.length === 1) {
        // 点だけ(トンと置いただけ)
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, pts[0].w / 2, 0, Math.PI * 2);
        ctx.fill();
      }
      // 2点ずつ、間の点を通る曲線でつなぐ(カクカクしないように)。太さは点ごとに変える(筆圧)
      for (let i = Math.max(1, from); i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const prev = pts[i - 2] || a;
        ctx.beginPath();
        ctx.lineWidth = (a.w + b.w) / 2;
        ctx.moveTo((prev.x + a.x) / 2, (prev.y + a.y) / 2);
        ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 全部描き直す(1つ戻す・全部消す・大きさが変わったとき・読み込んだときだけ)
    function redraw() {
      readColors();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      state.strokes.forEach((s) => drawStroke(s));
      if (state.current) {
        drawStroke(state.current);
        state.current.drawn = state.current.points.length;
      }
    }

    // 書いている途中は「増えた点だけ」を、画面の更新(1秒に約60回)に合わせて描き足す
    // ペンは1秒に240回くらい動きを送ってくるので、そのたびに全部描き直すと、書くほど重くなっていた
    let frame = 0;
    function drawNew() {
      frame = 0;
      const cur = state.current;
      if (!cur || cur.drawn >= cur.points.length) return;
      // 1つ前の点からつなげて描く(つなぎ目が切れないように)
      drawStroke(cur, Math.max(1, cur.drawn));
      cur.drawn = cur.points.length;
    }
    const requestDraw = () => {
      if (!frame) frame = requestAnimationFrame(drawNew);
    };

    let rect = null; // 書き始めたときの欄の位置(1点ごとに測り直すと重いので、書いている間は使い回す)
    function pointOf(e) {
      const r = rect || canvas.getBoundingClientRect();
      const isPen = e.pointerType === "pen";
      // 筆圧：ペンなら 0〜1、マウスは 0.5 くらいが返る。0 が返る環境もあるので下限をつける
      const p = isPen ? Math.max(0.15, e.pressure || 0.5) : 0.5;
      const base = state.tool === "eraser" ? 22 : 2.6;
      return { x: e.clientX - r.left, y: e.clientY - r.top, w: base * (0.4 + p * 1.2) };
    }

    // 前の点とほとんど同じ場所の点は捨てる(保存するデータも小さくなる)
    function addPoint(p) {
      const pts = state.current.points;
      const last = pts[pts.length - 1];
      if (last && Math.abs(last.x - p.x) < 0.8 && Math.abs(last.y - p.y) < 0.8) return;
      pts.push(p);
    }

    // 手のひらで書かないように：一度ペンを使ったら、指(touch)は線を引かない
    const accept = (e) => {
      if (e.pointerType === "pen") state.penSeen = true;
      return !(e.pointerType === "touch" && state.penSeen);
    };

    // iPad の Safari は、ペンでも「すばやく2回タップで拡大」「長押しで文字選択・虫めがね・メニュー」が起きる
    // 手書きの欄の上のタッチは、全部ここで止めて、ブラウザに渡さない(passive: false でないと止められない)
    ["touchstart", "touchmove", "touchend"].forEach((type) =>
      canvas.addEventListener(type, (e) => e.preventDefault(), { passive: false })
    );

    // 書いている間は、ペンが欄の外にはみ出しても、ページの文字が選択されないようにする
    const startDrawing = () => {
      drawing += 1;
      document.body.classList.add("is-drawing");
      const sel = window.getSelection && window.getSelection();
      if (sel && sel.rangeCount) sel.removeAllRanges(); // すでに選ばれてしまった文字も外す
    };
    const stopDrawing = () => {
      drawing = Math.max(0, drawing - 1);
      if (!drawing) document.body.classList.remove("is-drawing");
    };

    canvas.addEventListener("pointerdown", (e) => {
      if (!accept(e)) return;
      e.preventDefault();
      startDrawing();
      try {
        canvas.setPointerCapture(e.pointerId); // 欄の外まで動いても線を続ける
      } catch {
        /* つかまえられなくても、欄の中なら書ける */
      }
      rect = canvas.getBoundingClientRect();
      readColors();
      state.current = { tool: state.tool, color: state.color, points: [pointOf(e)], id: e.pointerId, drawn: 0 };
      drawStroke(state.current);
      state.current.drawn = 1;
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!state.current || state.current.id !== e.pointerId) return;
      // 速く動かしたときの途中の点も拾う(対応している環境だけ)
      // 対応していても空の配列を返す環境があるので、空なら今の点だけ使う
      const coalesced = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      (coalesced.length ? coalesced : [e]).forEach((ev) => addPoint(pointOf(ev)));
      requestDraw();
    });
    const end = (e) => {
      if (!state.current || state.current.id !== e.pointerId) return;
      drawNew(); // 描き残しを描いてから終わる
      const { id, drawn, ...stroke } = state.current;
      state.strokes.push(stroke);
      state.current = null;
      rect = null;
      stopDrawing();
      changed();
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);

    function clear() {
      state.strokes = [];
      state.pending = null;
      if (state.current) {
        state.current = null;
        stopDrawing(); // 書いている途中で消したときも「書いている」状態を終わらせる
      }
      redraw();
      changed();
    }

    // 変わったことを知らせる(振り返りメモの保存用)
    function changed() {
      if (onInk) onInk(state.strokes.length ? toInk(state.strokes, canvas.clientWidth) : null);
    }

    // 保存してあった手書きを読み込む。欄がまだ見えていない(幅が0)ときは、見えたときに描く
    function load(ink) {
      state.strokes = [];
      state.pending = null;
      if (!ink) return redraw();
      const width = canvas.clientWidth;
      if (width) {
        state.strokes = fromInk(ink, width);
        redraw();
      } else {
        state.pending = ink;
      }
    }

    // ----- 文字と手書きの切り替え -----
    function show() {
      const draw = mode === "draw";
      textarea.hidden = draw;
      wrap.hidden = !draw;
      btnText.setAttribute("aria-pressed", String(!draw));
      btnDraw.setAttribute("aria-pressed", String(draw));
      if (draw) requestAnimationFrame(resize); // 表示されてから大きさを測る
    }

    const pad = { show, load, redraw, clear: () => { clear(); textarea.value = ""; } };
    pads.push(pad);
    show();
    return pad;
  }

  // ===== 手書きの保存の形 =====
  // { w: 書いたときの欄の幅, s: [[道具, 色, [x, y, 太さ×10, x, y, 太さ×10, …]], …] }
  //   道具 … "p"(ペン) か "e"(消しゴム)、色 … "k"(黒) か "r"(赤)
  //   座標は整数にまるめる(小数のままだと保存データが何倍にもなる)
  // 別の幅の欄で見るときは、w との比で拡大・縮小する
  const INK_LIMIT = 60000; // 1つのメモの手書きの最大(文字数)。大きすぎると保存や同期が重くなる
  function toInk(strokes, width) {
    const ink = {
      w: Math.round(width) || 1,
      s: strokes.map((st) => [st.tool === "eraser" ? "e" : "p", st.color === "red" ? "r" : "k", st.points.flatMap((p) => [Math.round(p.x), Math.round(p.y), Math.round(p.w * 10)])]),
    };
    // 大きすぎるときは、古い線から捨てる
    while (ink.s.length > 1 && JSON.stringify(ink).length > INK_LIMIT) ink.s.shift();
    return ink;
  }

  function fromInk(ink, width) {
    const k = width / ink.w;
    return ink.s.map(([tool, color, nums]) => {
      const points = [];
      for (let i = 0; i + 2 < nums.length; i += 3) points.push({ x: nums[i] * k, y: nums[i + 1] * k, w: (nums[i + 2] / 10) * Math.max(0.6, k) });
      return { tool: tool === "e" ? "eraser" : "pen", color: color === "r" ? "red" : "ink", points };
    });
  }

  // 形が正しいか確かめる(保存データ・バックアップ・同期から来たものを、そのまま信じない)
  function validInk(ink) {
    if (!ink || typeof ink !== "object" || typeof ink.w !== "number" || ink.w <= 0 || !Array.isArray(ink.s)) return false;
    if (JSON.stringify(ink).length > INK_LIMIT) return false;
    return ink.s.every((st) => Array.isArray(st) && (st[0] === "p" || st[0] === "e") && (st[1] === "k" || st[1] === "r") && Array.isArray(st[2]) && st[2].every(Number.isFinite));
  }

  // 見るだけの手書き(自己分析のメモ一覧・前回のメモで使う)。width は表示する幅
  function view(ink, width = 320) {
    const canvas = make("canvas", "sketch-view");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "手書きメモ");
    const strokes = fromInk(ink, width);
    // いちばん下の線に合わせて高さを決める(余白を残しすぎない)
    const bottom = strokes.reduce((m, s) => Math.max(m, ...s.points.map((p) => p.y + p.w)), 40);
    const height = Math.min(600, Math.ceil(bottom + 8));
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    canvas.style.width = `${width}px`; // 高さは CSS の height: auto で、縦横の比を保ったまま決まる
    const ctx = canvas.getContext("2d");
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const css = getComputedStyle(document.documentElement);
    const color = { ink: css.getPropertyValue(COLORS.ink).trim() || "#000", red: css.getPropertyValue(COLORS.red).trim() || "#d00" };
    strokes.forEach((s) => {
      ctx.save();
      ctx.globalCompositeOperation = s.tool === "eraser" ? "destination-out" : "source-over";
      ctx.strokeStyle = ctx.fillStyle = color[s.color];
      ctx.lineCap = ctx.lineJoin = "round";
      const pts = s.points;
      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, pts[0].w / 2, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], prev = pts[i - 2] || a;
        ctx.beginPath();
        ctx.lineWidth = (a.w + b.w) / 2;
        ctx.moveTo((prev.x + a.x) / 2, (prev.y + a.y) / 2);
        ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
        ctx.stroke();
      }
      ctx.restore();
    });
    return canvas;
  }

  // どこかの欄で切り替えたら、全部の欄をそろえる
  function setMode(next) {
    mode = next;
    storage.set(MODE_KEY, mode);
    pads.forEach((p) => p.show());
  }

  // テーマ(ライト・ダーク)が変わったら、線の色を読み直して描き直す(黒い線が暗い背景で見えなくならないように)
  window.addEventListener("exam-puzzle:theme", () => pads.forEach((p) => p.redraw()));

  window.App.sketch = { attach, isPalm, view, validInk };
})();
