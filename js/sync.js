// クラウド同期(Supabase)
// メールアドレスとパスワードでログインすると、記録と振り返りメモをクラウドにも保存して、PCとiPadで合わせる
// ・ブラウザの中(localStorage)が本体。クラウドは「合わせるための置き場所」
// ・合わせ方はバックアップの読み込みと同じ(解いた日時で重ならないように足す)。何度合わせても二重にならない
// ・クラウドにつながらなくても、勉強はいつも通りできる
(() => {
  "use strict";

  const { make, storage, backup, records, notes } = window.App;

  // サイトに入れて公開してよいもの(Publishable key)。データを守っているのは、データベース側の RLS
  // (自分の行しか読み書きできない決まり)。Secret key は絶対にここに書かない
  const URL_BASE = "https://gwjiiumvtxhzuixssrfs.supabase.co";
  const KEY = "sb_publishable_SUBo7t9w70boS9cS5HYnag_y5Nd64aM";

  // ログイン状態(入館証)。バックアップに入れるキー(exam-puzzle:records など)とは名前を分けているので、
  // バックアップのファイルには絶対に入らない
  const SESSION = "exam-puzzle:sync-session";
  const SYNC_AT = "exam-puzzle:sync-at";
  const CHANGED = /^exam-puzzle:(records|notes|changelog-seen|stages)$/; // これが書き換わったら、クラウドにも送る
  const PUSH_DELAY = 5000;        // 解き終わってから5秒まとめて送る(1問ごとに送らない)
  const FOCUS_GAP = 30 * 1000;    // 画面に戻ってきたとき、前の同期から30秒以上たっていれば合わせ直す
  const TIMEOUT = 15000;          // 15秒返事がなければあきらめる

  // 今の状態: "out"(ログインしていない) / "idle" / "syncing" / "error"
  let status = storage.get(SESSION) ? "idle" : "out";
  let message = "";
  let running = false;   // 同期中か(同時に2つ走らないように)
  let again = false;     // 同期中にまた変更があったら、終わってからもう1回
  let timer = null;
  let applying = false;  // クラウドの分を書き込んでいる最中(それ自体は「変更」として送り返さない)
  const listeners = new Set();

  let detail = ""; // エラーの番号と理由(textContent で出すので、中身がどんな文字でも安全)
  function setStatus(s, msg = "", why = "") {
    status = s;
    message = msg;
    detail = why;
    listeners.forEach((fn) => fn());
  }

  // ===== ログイン状態を読む・書く =====
  function session() {
    try {
      const s = JSON.parse(storage.get(SESSION) || "null");
      if (s && typeof s.access === "string" && typeof s.refresh === "string" && typeof s.userId === "string") return s;
    } catch {
      /* 形がおかしければログインしていない扱い */
    }
    return null;
  }

  // Supabase の返事から、必要なものだけを取り出して保存する
  function saveSession(r) {
    const s = {
      access: r.access_token,
      refresh: r.refresh_token,
      expiresAt: (r.expires_at || Math.floor(Date.now() / 1000) + (r.expires_in || 3600)) * 1000,
      userId: r.user?.id,
      email: r.user?.email || "",
    };
    if (!s.access || !s.refresh || !s.userId) throw new Error("ログインの返事の形が違います");
    storage.set(SESSION, JSON.stringify(s));
    return s;
  }

  function clearSession() {
    try { localStorage.removeItem(SESSION); } catch { /* 消せなくても、空にしておく */ storage.set(SESSION, ""); }
  }

  // ===== 通信 =====
  // 15秒で打ち切る fetch。返事が 2xx でなければ、状態コードを付けたエラーにする
  async function call(path, { method = "GET", token, body, prefer } = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT);
    const headers = { apikey: KEY };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (prefer) headers.Prefer = prefer;
    try {
      const res = await fetch(URL_BASE + path, {
        method, headers, signal: ctrl.signal,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.status = res.status;
        // Supabase が返す理由(例: permission denied for table progress)。原因を見分けるために画面に小さく出す
        try {
          const j = JSON.parse(text);
          err.detail = String(j.message || j.msg || j.error_description || j.error || "").slice(0, 120);
        } catch {
          err.detail = "";
        }
        throw err;
      }
      return text ? JSON.parse(text) : null;
    } finally {
      clearTimeout(t);
    }
  }

  // 入館証(access token)は1時間で切れるので、切れる1分前になったら、更新用の券(refresh token)で取り替える
  async function token() {
    const s = session();
    if (!s) return null;
    if (s.expiresAt - 60 * 1000 > Date.now()) return s;
    try {
      const r = await call("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: s.refresh } });
      return saveSession(r);
    } catch (e) {
      if (e.status === 400 || e.status === 401) {
        // 更新用の券も使えない(長く開いていなかった・別の場所でログアウトした など)
        clearSession();
        setStatus("out", "ログインの期限が切れました。もう一度ログインしてね");
        return null;
      }
      throw e; // 通信できなかっただけなら、ログインはそのまま
    }
  }

  // ===== ログイン・ログアウト =====
  async function login(email, password) {
    try {
      const r = await call("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } });
      saveSession(r);
    } catch (e) {
      const msg = e.status === 400 ? "メールアドレスかパスワードが違います"
        : e.status === 429 ? "ログインを試した回数が多すぎます。少し時間をおいてね"
        : "ログインできませんでした。ネットにつながっているか確かめてね";
      setStatus("out", msg);
      return false;
    }
    setStatus("idle");
    await sync();
    return true;
  }

  async function logout() {
    const s = session();
    clearSession();
    storage.set(SYNC_AT, "");
    setStatus("out", "ログアウトしました。この端末の記録はそのまま残っているよ");
    if (s) call("/auth/v1/logout", { method: "POST", token: s.access }).catch(() => {}); // 失敗しても、この端末からは消えている
  }

  // ===== 同期：クラウドの分を取ってきて合わせる → 合わせた結果を送る =====
  // 送る前に必ず取ってくるのは、別の端末が先に送った分を上書きして消さないため
  const snapshot = () => ["records", "notes", "stages"].map((k) => storage.get(`exam-puzzle:${k}`) || "").join("\n");

  async function sync() {
    if (running) { again = true; return; }
    clearTimeout(timer);
    running = true;
    setStatus("syncing");
    try {
      const s = await token();
      if (!s) return;

      // 1. 取ってくる(RLS があるので、自分の行しか返ってこない)
      const rows = await call("/rest/v1/progress?select=data", { token: s.access });
      const remote = Array.isArray(rows) && rows[0] ? rows[0].data : null;

      // 2. 合わせる(中身はバックアップの読み込みと同じ確かめ方をする。知らないキーは捨てる)
      if (remote) {
        const parsed = backup.parse(JSON.stringify(remote));
        if (parsed.ok) {
          const before = snapshot();
          applying = true;
          try { backup.apply(parsed.data); } finally { applying = false; }
          if (snapshot() !== before) {
            records.reload(); // 画面で使っている記録も、合わせた結果に取り替える
            notes.reload();
            window.App.stages?.reload(); // バトルのステージの★も
            window.dispatchEvent(new Event("exam-puzzle:synced"));
          }
        }
      }

      // 3. 送る(行がなければ作る・あれば置き換える = upsert)
      await call("/rest/v1/progress?on_conflict=user_id", {
        method: "POST",
        token: s.access,
        prefer: "resolution=merge-duplicates,return=minimal",
        body: { user_id: s.userId, data: JSON.parse(backup.exportText()), updated_at: new Date().toISOString() },
      });
      storage.set(SYNC_AT, String(Date.now()));
      setStatus("idle");
    } catch (e) {
      setStatus("error", e.status === 401 || e.status === 403
        ? "クラウドに保存できませんでした。ログアウトして、もう一度ログインしてみてね"
        : "同期できませんでした（オフラインかも）。つながったら自動でやり直すよ",
        e.status ? `${e.status}${e.detail ? ": " + e.detail : ""}` : "");
    } finally {
      running = false;
      if (again) { again = false; schedule(); }
    }
  }

  function schedule(delay = PUSH_DELAY) {
    if (!session()) return;
    clearTimeout(timer);
    timer = setTimeout(sync, delay);
  }

  // ===== 記録が書き換わったら、少し待ってから送る =====
  // 記録(records.js)もメモ(notes.js)も storage.set で保存しているので、そこに「見張り」を付ける
  const rawSet = storage.set;
  storage.set = (key, value) => {
    rawSet.call(storage, key, value);
    if (!applying && CHANGED.test(key)) schedule();
  };

  // 画面を閉じる・別のアプリに切り替えるときは、待たずにすぐ送る
  document.addEventListener("visibilitychange", () => {
    if (!session()) return;
    if (document.visibilityState === "hidden") {
      if (timer) sync();
    } else if (Date.now() - Number(storage.get(SYNC_AT) || 0) > FOCUS_GAP) {
      sync(); // 戻ってきたら、別の端末で解いた分を取ってくる
    }
  });
  window.addEventListener("online", () => { if (status === "error") sync(); });

  // ===== 自己分析タブに出すカード =====
  function agoText() {
    const at = Number(storage.get(SYNC_AT) || 0);
    if (!at) return "まだ同期していません";
    const min = Math.floor((Date.now() - at) / 60000);
    return min < 1 ? "最後の同期：たった今" : min < 60 ? `最後の同期：${min}分前` : `最後の同期：${Math.floor(min / 60)}時間前`;
  }

  function card() {
    const box = make("section", "an-card sync-card");

    function draw() {
      const s = session();
      box.replaceChildren(make("h2", "an-title", "クラウド同期"));
      if (!s) {
        drawLogin();
        return;
      }
      const state = status === "syncing" ? "同期しています…" : status === "error" ? message : agoText();
      const line = make("p", "sync-status", state);
      if (status === "error") line.classList.add("warn");
      const why = status === "error" && detail ? make("p", "sync-detail", `くわしく：${detail}`) : "";
      const now = make("button", "primary", "今すぐ同期");
      now.type = "button";
      now.disabled = status === "syncing";
      now.addEventListener("click", () => sync());
      const out = make("button", null, "ログアウト");
      out.type = "button";
      out.addEventListener("click", () => logout());
      const row = make("div", "backup-row");
      row.append(now, out);
      box.append(
        make("p", "sync-user", `ログイン中：${s.email}`),
        line,
        why,
        make("p", "an-note", "解いた記録と振り返りメモが、自動でクラウドにも保存されるよ。同じアカウントでログインした端末どうしで合わさる。"),
        row
      );
    }

    function drawLogin() {
      box.append(make("p", "an-note", "ログインすると、PCとiPadの記録が自動で合わさるよ。"));
      if (message) box.append(make("p", "sync-status warn", message));
      // form にすると、パスワード管理アプリ(iCloudキーチェーンなど)が自動入力を出してくれる
      const form = make("form", "sync-form");
      const email = make("input");
      email.type = "email";
      email.autocomplete = "username";
      email.required = true;
      email.placeholder = "メールアドレス";
      email.setAttribute("aria-label", "メールアドレス");
      const pass = make("input");
      pass.type = "password";
      pass.autocomplete = "current-password";
      pass.required = true;
      pass.placeholder = "パスワード";
      pass.setAttribute("aria-label", "パスワード");
      const go = make("button", "primary", "ログイン");
      go.type = "submit";
      form.append(email, pass, go);
      form.addEventListener("submit", async (e) => {
        e.preventDefault(); // ページを送信して開き直さないように
        go.disabled = true;
        go.textContent = "ログイン中…";
        await login(email.value.trim(), pass.value);
        pass.value = ""; // パスワードは、使い終わったらすぐ画面からも消す(どこにも保存しない)
      });
      box.append(form);
    }

    draw();
    // 自己分析タブを描き直すとカードが作り直されるので、画面から外れた古いカードは見張りをやめる
    const onChange = () => (box.isConnected ? draw() : listeners.delete(onChange));
    listeners.add(onChange);
    return box;
  }

  // token と KEY は、AI判定(js/terms.js)がログインの入館証つきで Edge Function を呼ぶのに使う
  window.App.sync = { card, sync, login, logout, isLoggedIn: () => Boolean(session()), token, key: KEY, url: URL_BASE };

  // 開いたときに1回合わせる(画面が出てから)
  if (session()) setTimeout(sync, 0);
})();
