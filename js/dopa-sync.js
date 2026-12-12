// ドパ基本情報のクラウド同期(Supabase)
// ・ブラウザの中(localStorage)が本体。クラウドは「端末どうしを合わせるための置き場所」
// ・ログインは前のアプリ(classic.html の js/sync.js)と同じアカウント・同じログイン状態を使う
//   → どちらかでログインすれば、もう片方もログイン済みになる
// ・記録は dopa_progress テーブル(1人1行)。前のアプリの progress テーブルとは別にしている
//   (同じ行を使うと、前のアプリの同期がドパの記録を上書きして消してしまうため)
// ・ネットにつながらなくても、ゲームはいつも通り遊べる
(function () {
  "use strict";

  // サイトに入れて公開してよいもの(Publishable key)。データを守っているのは、データベース側の RLS
  const URL_BASE = "https://gwjiiumvtxhzuixssrfs.supabase.co";
  const KEY = "sb_publishable_SUBo7t9w70boS9cS5HYnag_y5Nd64aM";
  const SESSION = "exam-puzzle:sync-session";   // 前のアプリと同じ名前 = ログイン状態を共有する
  const SYNC_AT = "dopa-fe:sync-at";
  const PUSH_DELAY = 5000;      // 記録が変わってから5秒まとめて送る(1問ごとに送らない)
  const FOCUS_GAP = 30 * 1000;  // 画面に戻ってきたとき、前の同期から30秒以上たっていれば合わせ直す
  const TIMEOUT = 15000;

  const ls = {
    get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* 何もしない */ } },
    del: (k) => { try { localStorage.removeItem(k); } catch (e) { /* 何もしない */ } },
  };

  let app = null;          // dopa.js から渡される { get, set } (記録の取り出しと書き込み)
  let status = "out", message = "", detail = "";
  let running = false, again = false, timer = null, pending = false;
  const listeners = new Set();
  const setStatus = (s, msg = "", why = "") => { status = s; message = msg; detail = why; listeners.forEach((fn) => fn()); };

  // ===== ログイン状態 =====
  const session = () => {
    try {
      const s = JSON.parse(ls.get(SESSION) || "null");
      if (s && typeof s.access === "string" && typeof s.refresh === "string" && typeof s.userId === "string") return s;
    } catch (e) { /* 形がおかしければログインしていない扱い */ }
    return null;
  };
  const saveSession = (r) => {
    const s = {
      access: r.access_token, refresh: r.refresh_token,
      expiresAt: (r.expires_at || Math.floor(Date.now() / 1000) + (r.expires_in || 3600)) * 1000,
      userId: r.user && r.user.id, email: (r.user && r.user.email) || "",
    };
    if (!s.access || !s.refresh || !s.userId) throw new Error("ログインの返事の形が違います");
    ls.set(SESSION, JSON.stringify(s));
    return s;
  };

  // ===== 通信(15秒で打ち切る fetch) =====
  async function call(path, { method = "GET", token, body, prefer } = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT);
    const headers = { apikey: KEY };
    if (token) headers.Authorization = "Bearer " + token;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (prefer) headers.Prefer = prefer;
    try {
      const res = await fetch(URL_BASE + path, { method, headers, signal: ctrl.signal, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await res.text();
      if (!res.ok) {
        const err = new Error("HTTP " + res.status); err.status = res.status;
        try { const j = JSON.parse(text); err.detail = String(j.message || j.msg || j.error_description || j.error || "").slice(0, 120); } catch (e) { err.detail = ""; }
        throw err;
      }
      return text ? JSON.parse(text) : null;
    } finally { clearTimeout(t); }
  }

  // 入館証(access token)は1時間で切れるので、切れる1分前になったら更新用の券(refresh token)で取り替える
  async function token() {
    const s = session();
    if (!s) return null;
    if (s.expiresAt - 60 * 1000 > Date.now()) return s;
    try {
      return saveSession(await call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: s.refresh } }));
    } catch (e) {
      if (e.status === 400 || e.status === 401) { ls.del(SESSION); setStatus("out", "ログインの期限が切れました。もう一度ログインしてね"); return null; }
      throw e;
    }
  }

  // ===== 2つの記録を合わせる =====
  // どちらの端末で解いた分も消さないように、項目ごとに「多い方・新しい方」を残す
  const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
  const tries = (r) => (r ? (+r.c || 0) + (+r.w || 0) : -1);
  function merge(a, b) {
    if (!isObj(b)) return a;
    const out = Object.assign({}, a);
    // 問題ごとの記録:解いた回数が多い方(同じなら最後に解いた日が新しい方)
    out.rec = Object.assign({}, a.rec);
    if (isObj(b.rec)) for (const id in b.rec) {
      const x = a.rec && a.rec[id], y = b.rec[id];
      if (!isObj(y)) continue;
      if (tries(y) > tries(x) || (tries(y) === tries(x) && (y.last || "") > ((x && x.last) || ""))) out.rec[id] = y;
    }
    // 分野ごとの「最後に正解した日」:新しい方
    out.fld = Object.assign({}, a.fld);
    if (isObj(b.fld)) for (const f in b.fld) if (!out.fld[f] || String(b.fld[f]) > out.fld[f]) out.fld[f] = String(b.fld[f]);
    // 遊んだ日:両方を合わせる
    out.days = [...new Set([...(a.days || []), ...(Array.isArray(b.days) ? b.days : [])])].sort().slice(-400);
    // ベスト・ボスを倒した数:大きい方
    out.best = Math.max(+a.best || 0, +b.best || 0);
    out.wins = Math.max(+a.wins || 0, +b.wins || 0);
    // 振り返りメモ:新しく書いた方
    out.notes = Object.assign({}, a.notes);
    if (isObj(b.notes)) for (const id in b.notes) { const x = out.notes[id], y = b.notes[id]; if (isObj(y) && (!x || (y.at || "") > (x.at || ""))) out.notes[id] = y; }
    // あとで調べる印:最後に押した方(外したことも伝わるように、外した印も on:false で残している)
    out.flags = Object.assign({}, a.flags);
    if (isObj(b.flags)) for (const id in b.flags) { const x = out.flags[id], y = b.flags[id]; if (isObj(y) && (!x || (y.at || "") > (x.at || ""))) out.flags[id] = y; }
    // デイリークエスト:新しい日付の方。同じ日なら、クエストごとに進んでいる方
    if (isObj(b.quest) && Array.isArray(b.quest.list)) {
      const q = a.quest;
      if (!q || b.quest.date > q.date) out.quest = b.quest;
      else if (b.quest.date === q.date) out.quest = {
        date: q.date, all: q.all || b.quest.all,
        list: q.list.map((it, i) => { const o = b.quest.list[i]; return o && o.k === it.k ? { k: it.k, p: Math.max(it.p, o.p), d: it.d || o.d } : it; }),
      };
    }
    // 問題数・BGM などの設定は、端末ごとに好みがあるので、この端末のまま
    return out;
  }

  // ===== 同期:取ってくる → 合わせる → 送る =====
  // 送る前に必ず取ってくるのは、別の端末が先に送った分を上書きして消さないため
  async function sync() {
    if (!app) return;
    if (running) { again = true; return; }
    clearTimeout(timer); pending = false; running = true;
    setStatus("syncing");
    try {
      const s = await token();
      if (!s) return;
      const rows = await call("/rest/v1/dopa_progress?select=data", { token: s.access });   // RLS で自分の行しか返らない
      const remote = Array.isArray(rows) && rows[0] ? rows[0].data : null;
      const local = app.get();
      const merged = remote ? merge(local, remote) : local;
      if (JSON.stringify(merged) !== JSON.stringify(local)) app.set(merged);   // 画面にも反映
      await call("/rest/v1/dopa_progress?on_conflict=user_id", {
        method: "POST", token: s.access, prefer: "resolution=merge-duplicates,return=minimal",
        body: { user_id: s.userId, data: merged, updated_at: new Date().toISOString() },
      });
      ls.set(SYNC_AT, String(Date.now()));
      setStatus("idle");
    } catch (e) {
      setStatus("error",
        e.status === 401 || e.status === 403 ? "クラウドに保存できませんでした。ログアウトして、もう一度ログインしてみてね"
          : e.status === 404 ? "クラウドに置き場所(dopa_progress)が見つかりません"
          : "同期できませんでした(オフラインかも)。つながったら自動でやり直すよ",
        e.status ? e.status + (e.detail ? ": " + e.detail : "") : "");
    } finally {
      running = false;
      if (again) { again = false; schedule(); }
    }
  }
  function schedule(delay = PUSH_DELAY) {
    if (!session()) return;
    pending = true; clearTimeout(timer); timer = setTimeout(sync, delay);
  }

  async function login(email, password) {
    try {
      saveSession(await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } }));
    } catch (e) {
      setStatus("out", e.status === 400 ? "メールアドレスかパスワードが違います"
        : e.status === 429 ? "ログインを試した回数が多すぎます。少し時間をおいてね"
        : "ログインできませんでした。ネットにつながっているか確かめてね");
      return false;
    }
    setStatus("idle");
    await sync();
    return true;
  }
  function logout() {
    const s = session();
    ls.del(SESSION); ls.del(SYNC_AT);
    setStatus("out", "ログアウトしました。この端末の記録はそのまま残っているよ(前のアプリもログアウトになります)");
    if (s) call("/auth/v1/logout", { method: "POST", token: s.access }).catch(() => {});
  }

  // 画面を閉じる・別のアプリに切り替えるときは待たずに送る。戻ってきたら、別の端末の分を取ってくる
  document.addEventListener("visibilitychange", () => {
    if (!session()) return;
    if (document.visibilityState === "hidden") { if (pending) sync(); }
    else if (Date.now() - Number(ls.get(SYNC_AT) || 0) > FOCUS_GAP) sync();
  });
  addEventListener("online", () => { if (status === "error") sync(); });

  // ===== タイトル画面の「クラウド同期」欄 =====
  const ago = () => {
    const at = Number(ls.get(SYNC_AT) || 0);
    if (!at) return "まだ同期していません";
    const m = Math.floor((Date.now() - at) / 60000);
    return m < 1 ? "最後の同期:たった今" : m < 60 ? "最後の同期:" + m + "分前" : "最後の同期:" + Math.floor(m / 60) + "時間前";
  };
  const el = (tag, cl, text) => { const e = document.createElement(tag); if (cl) e.className = cl; if (text != null) e.textContent = text; return e; };
  function mount(box, sum) {
    const draw = () => {
      const s = session();
      sum.textContent = s ? (status === "syncing" ? "☁ 同期中…" : status === "error" ? "☁ 同期できていません" : "☁ " + ago()) : "☁ クラウド同期(ログインしていません)";
      box.innerHTML = "";
      if (message) box.append(el("p", "sync-msg" + (status === "error" || status === "out" ? " warn" : ""), message));
      if (status === "error" && detail) box.append(el("p", "sync-msg", "くわしく:" + detail));
      if (s) {
        box.append(el("p", "", "ログイン中:" + s.email));
        box.append(el("p", "sync-msg", "解いた記録・振り返りメモ・クエストが自動でクラウドにも保存され、同じアカウントの端末どうしで合わさります。"));
        const row = el("div", "sync-row"), now = el("button", "", "今すぐ同期"), out = el("button", "", "ログアウト");
        now.disabled = status === "syncing"; now.onclick = () => sync(); out.onclick = logout;
        row.append(now, out); box.append(row);
      } else {
        box.append(el("p", "sync-msg", "前のアプリと同じアカウントでログインすると、PC・iPad・スマホの記録が合わさります。"));
        // form にすると、パスワード管理アプリの自動入力が使える
        const form = el("form", "sync-form"), email = el("input"), pass = el("input"), go = el("button", "", "ログイン");
        email.type = "email"; email.autocomplete = "username"; email.required = true; email.placeholder = "メールアドレス";
        pass.type = "password"; pass.autocomplete = "current-password"; pass.required = true; pass.placeholder = "パスワード";
        go.type = "submit";
        form.onsubmit = async (e) => {
          e.preventDefault(); go.disabled = true; go.textContent = "ログイン中…";
          await login(email.value.trim(), pass.value);
          pass.value = "";   // パスワードは使い終わったらすぐ画面から消す(どこにも保存しない)
        };
        form.append(email, pass, go); box.append(form);
      }
    };
    listeners.add(draw); draw();
    setInterval(() => { if (session() && status === "idle") draw(); }, 60 * 1000);   // 「○分前」を更新
  }

  window.DopaSync = {
    // dopa.js から呼ぶ:記録の取り出し・書き込みの方法を受け取り、開いたときに1回合わせる
    init(a) { app = a; status = session() ? "idle" : "out"; if (session()) setTimeout(sync, 0); },
    changed() { schedule(); },   // 記録を保存したときに呼ぶ
    // 用語モードのAI判定(js/dopa.js)が、ログインの入館証つきで Edge Function を呼ぶのに使う
    isLoggedIn: () => Boolean(session()), token, key: KEY, url: URL_BASE,
    mount, sync, merge,
  };
})();
