// ドパ基本情報の「用語」モードで使うデータと道具
// 前のアプリの用語カード(js/terms.js)と同じデータから、同じ作り方でカードを作る
//   ・過去問のあてはめデータ(問題の match)… 用語と説明の組
//   ・用語集(data/glossary.js)… 過去問に出てこない用語
//   ・キーワード(data/term-keywords.js)… 打ち込みの判定に使う
//   ・語源(data/term-notes.js)… 略語の英語の正式名
// ここではカードを作って、ゲームで出せる「問題の形」に変えるところまで。遊び方は js/dopa.js
(function () {
  "use strict";

  const KW = window.TERM_KEYWORDS || {};
  const NOTES = window.TERM_NOTES || {};

  // ===== カードを作る(js/terms.js の build と同じ考え方) =====
  // 用語ごとに1枚。同じ用語がいくつかの問題に出ていたら、1枚にまとめる
  const matchItems = (q) => q.choices.map((c, i) => ({
    term: q.match.terms ? q.match.terms[i] : c,
    meaning: q.match.meanings ? q.match.meanings[i] : c,
  }));
  const byTerm = new Map();
  (window.QUESTIONS || []).filter((q) => q.match).forEach((q) => {
    const items = matchItems(q);
    items.forEach((it) => {
      const term = String(it.term).trim();
      if (!term || term === it.meaning) return;
      let card = byTerm.get(term);
      if (!card) { card = { id: "term:" + term, term, tag: q.tag, meanings: [], related: new Set() }; byTerm.set(term, card); }
      if (!card.meanings.includes(it.meaning)) card.meanings.push(it.meaning);
      items.forEach((o) => { const t = String(o.term).trim(); if (t !== term) card.related.add(t); });   // 同じ問題で並んでいた用語 = まちがえやすい用語
    });
  });
  (window.GLOSSARY || []).forEach((g) => {
    if (!g || typeof g.term !== "string" || typeof g.meaning !== "string" || byTerm.has(g.term)) return;
    byTerm.set(g.term, { id: "term:" + g.term, term: g.term, tag: g.tag, meanings: [g.meaning], related: new Set(g.related || []) });
  });
  (window.GLOSSARY || []).forEach((g) => (g.related || []).forEach((r) => byTerm.get(r) && byTerm.get(r).related.add(g.term)));
  const cards = [...byTerm.values()].map((c) => Object.assign(c, { related: [...c.related] }));

  // ===== 小さな道具 =====
  // 「用語(読み)」のように、かっこの中が日本語なら表ではかっこを外す
  const frontTerm = (term) => { const m = term.match(/^(.+?)\s*[（(]([^）)]*)[）)]\s*$/); return m && /[぀-ヿ一-鿿]/.test(m[2]) ? m[1] : term; };
  // 語源:用語の中の英字のかたまりごとに、TERM_NOTES を引く
  const notesOf = (term) => {
    const found = [], seen = new Set();
    const look = (w) => {
      const key = [w, w.toLowerCase()].find((k) => Object.prototype.hasOwnProperty.call(NOTES, k));
      if (!key) return false;
      if (!seen.has(key)) { seen.add(key); found.push(Object.assign({ key }, NOTES[key])); }
      return true;
    };
    (term.match(/[A-Za-z0-9][A-Za-z0-9\-\/／]*/g) || []).forEach((t) => {
      if (look(t)) return;
      const parts = t.split(/[-\/／]/).filter(Boolean);
      if (parts.length > 1 && parts.map(look).some(Boolean)) return;
      look(t.replace(/\d+$/, ""));
    });
    return found;
  };
  // 打ち込みのキーワード判定(js/terms.js と同じ)。書き方の違い(全角半角・カタカナひらがな・空白など)はそろえてから比べる
  const normalize = (text) => String(text).normalize("NFKC").toLowerCase()
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/[\s、。・,，．「」『』（）()【】\[\]:：!！?？"'`]/g, "");
  const keywordsOf = (card) => KW[card.term] || null;
  const grade = (card, text) => {
    const kw = keywordsOf(card);
    if (!kw) return null;
    const t = normalize(text);
    const groups = kw.map((words) => ({ word: words[0], hit: t !== "" && words.some((w) => { const k = normalize(w); return k !== "" && t.includes(k); }) }));
    const hits = groups.filter((g) => g.hit).length, need = Math.ceil(groups.length / 2);
    return { groups, hits, need, ok: t !== "" && hits >= need };
  };

  // 解説の文:意味・語源・まちがえやすい用語
  const explainText = (card) => {
    const lines = ["意味：" + card.meanings[0]];
    card.meanings.slice(1).forEach((m) => lines.push("ほかの問題での説明：" + m));
    notesOf(card.term).forEach((n) => lines.push("語源：" + n.key + " ＝ " + n.en + (n.note ? "(" + n.note + ")" : "")));
    const rel = card.related.map((t) => byTerm.get(t)).filter(Boolean).slice(0, 3);
    if (rel.length) lines.push("まちがえやすい用語：\n" + rel.map((r) => "・" + r.term + " … " + r.meanings[0]).join("\n"));
    return lines.join("\n");
  };

  const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

  // ===== ゲームで出せる「問題の形」にする =====
  // 4択:正解はこの用語の意味。はずれは、まちがえやすい用語の意味を優先(似た用語の区別の練習になる)。
  //      足りなければ同じ分野、それでも足りなければ全体からランダム
  const toChoice = (card) => {
    const right = card.meanings[0], used = new Set([right]), wrong = [];
    const add = (c) => { if (wrong.length < 3 && c && c !== card && !used.has(c.meanings[0])) { used.add(c.meanings[0]); wrong.push(c.meanings[0]); } };
    shuffle(card.related.map((t) => byTerm.get(t))).forEach(add);
    shuffle(cards.filter((c) => c.tag === card.tag)).forEach(add);
    shuffle(cards.slice()).forEach(add);
    return { id: card.id, tag: card.tag, kind: "term", card, stem: "「" + frontTerm(card.term) + "」の意味は?", choices: [right].concat(wrong), answer: 0, point: explainText(card) };
  };
  // 打ち込み:自分の言葉で意味を書く。choices には正しい意味を1つだけ入れておく(正解を表示するのに使う)
  const toTyped = (card) => ({ id: card.id, tag: card.tag, kind: "term", typing: true, card, stem: "「" + frontTerm(card.term) + "」の意味を、自分の言葉で書いてください", choices: [card.meanings[0]], answer: 0, point: explainText(card) });

  window.DopaTerms = { cards, byTerm, frontTerm, notesOf, keywordsOf, grade, toChoice, toTyped, explainText };
})();
