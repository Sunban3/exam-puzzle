// バトルのステージ(ジャンルごとに 1-1, 1-2 … と区切って、順番に攻略する)
// ここは「どの問題がどのステージに入るか」と「どこまで進んだか(★)」だけを扱う。戦いそのものは battle.js
(() => {
  "use strict";

  const { storage } = window.App;
  const KEY = "exam-puzzle:stages"; // { "セキュリティ:1-2": 3, ... } ステージごとの★の数(0〜3)

  // ===== 調整用の数値 =====
  const STAGE_SIZE = { normal: 5, kamokuB: 2 }; // 1ステージの問題数(科目Bは1問が長いので2問)
  const MIN_LAST = 3;        // 最後のステージの問題数がこれより少なければ、1つ前のステージにまとめる
  const MIN_LAST_CHAPTER = 2; // 最後の章のステージ数がこれより少なければ、1つ前の章にまとめる
  const PER_CHAPTER = 4;     // 1章のステージ数(章の最後にボス)
  const BOSS_SIZE = 10;      // ボスで出る問題数(章の全問からランダム)
  const BOSS_STARS = 1.5;    // ボスに挑むのに必要な★(ステージ1つあたりの平均)。4ステージなら 6個

  // ジャンルの並び(シラバスの順)。ここにない小さいジャンルは MERGE で近いジャンルにまとめる
  const ORDER = [
    "テクノロジ：基礎理論", "テクノロジ：アルゴリズム", "テクノロジ：コンピュータ構成要素", "テクノロジ：システム構成",
    "テクノロジ：ソフトウェア", "テクノロジ：マルチメディア", "テクノロジ：データベース", "テクノロジ：ネットワーク",
    "テクノロジ：セキュリティ", "テクノロジ：開発技術",
    "マネジメント：開発手法", "マネジメント：プロジェクトマネジメント", "マネジメント：サービスマネジメント", "マネジメント：システム監査",
    "ストラテジ：システム戦略", "ストラテジ：経営戦略", "ストラテジ：技術戦略", "ストラテジ：企業活動", "ストラテジ：法務",
    "科目B：アルゴリズム", "科目B：情報セキュリティ",
  ];
  const MERGE = { "テクノロジ：ヒューマンインタフェース": "テクノロジ：マルチメディア" };
  const NAME = { "テクノロジ：マルチメディア": "マルチメディア・HI" };

  // ===== 問題の並びを決める =====
  // 問題IDから計算した数(ハッシュ)の順に並べる。問題を追加しても、ほかの問題の順番は変わらない
  function hash(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // list を size 個ずつに分ける。最後のかたまりが minLast より小さければ、1つ前にまとめる
  function chunk(list, size, minLast) {
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    if (out.length > 1 && out[out.length - 1].length < minLast) out[out.length - 2].push(...out.pop());
    return out;
  }

  // ワールド(ジャンル)の一覧を作る
  //   { key, name, major, kind, chapters: [{ no, stages: [{ id, label, items }], boss: { id, label, items } }] }
  //   items は { kind: "choice" | "kamokuB", q } の並び
  function build() {
    const byTag = new Map();
    const add = (kind, q) => {
      const tag = MERGE[q.tag] || q.tag;
      if (!byTag.has(tag)) byTag.set(tag, []);
      byTag.get(tag).push({ kind, q });
    };
    (window.QUESTIONS || []).forEach((q) => add("choice", q));
    (window.KAMOKU_B || []).forEach((q) => add("kamokuB", q));

    const tags = [...byTag.keys()].sort((a, b) => rank(a) - rank(b));
    return tags.map((tag) => {
      const items = byTag.get(tag).slice().sort((a, b) => hash(a.q.id) - hash(b.q.id));
      const kind = items[0].kind;
      const [major, minor] = tag.split("：");
      const stages = chunk(items, kind === "kamokuB" ? STAGE_SIZE.kamokuB : STAGE_SIZE.normal, kind === "kamokuB" ? 2 : MIN_LAST);
      const chapters = chunk(stages, PER_CHAPTER, MIN_LAST_CHAPTER).map((group, c) => {
        const no = c + 1;
        return {
          no,
          stages: group.map((its, s) => ({ id: `${tag}:${no}-${s + 1}`, label: `${no}-${s + 1}`, items: its })),
          boss: { id: `${tag}:${no}-B`, label: `${no}-ボス`, items: group.flat(), boss: true },
        };
      });
      return { key: tag, name: NAME[tag] || (major === "科目B" ? `科目B ${minor}` : minor), major, kind, chapters };
    });
  }
  const rank = (tag) => {
    const i = ORDER.indexOf(tag);
    return i < 0 ? 999 : i;
  };

  const worlds = build();

  // ===== 進み具合(★) =====
  function loadStars() {
    let v = {};
    try {
      v = JSON.parse(storage.get(KEY) || "{}") || {};
    } catch {
      v = {};
    }
    const out = {};
    Object.entries(v).forEach(([id, n]) => {
      if (typeof id === "string" && Number.isInteger(n) && n >= 0 && n <= 3) out[id] = n;
    });
    return out;
  }
  let stars = loadStars();

  const starsOf = (id) => stars[id] || 0;

  // ★を記録する(前より多いときだけ上書き)。増えた数を返す
  function record(id, n) {
    stars = loadStars(); // 別のタブや同期で増えているかもしれないので、読み直してから
    const before = starsOf(id);
    if (n <= before) return 0;
    stars[id] = n;
    storage.set(KEY, JSON.stringify(stars));
    return n - before;
  }

  function reload() {
    stars = loadStars();
  }

  // 章の★の合計と、ボスに必要な★
  function chapterStars(ch) {
    return ch.stages.reduce((sum, s) => sum + starsOf(s.id), 0);
  }
  const bossNeed = (ch) => Math.ceil(ch.stages.length * BOSS_STARS);

  // ステージに挑戦できるか。{ open: true } か { open: false, why: "…" }
  function status(world, ch, stage) {
    const prevCh = world.chapters[ch.no - 2];
    if (prevCh && !starsOf(prevCh.boss.id)) return { open: false, why: `${prevCh.no}-ボスを倒すと開く` };
    if (stage.boss) {
      if (ch.stages.some((s) => !starsOf(s.id))) return { open: false, why: "この章のステージを全部クリアすると開く" };
      const have = chapterStars(ch);
      const need = bossNeed(ch);
      if (have < need) return { open: false, why: `★が${need}個必要（今は${have}個）` };
      return { open: true };
    }
    const i = ch.stages.indexOf(stage);
    if (i > 0 && !starsOf(ch.stages[i - 1].id)) return { open: false, why: `${ch.stages[i - 1].label}をクリアすると開く` };
    return { open: true };
  }

  // ワールドの★の合計と最大
  function worldStars(world) {
    let have = 0;
    let max = 0;
    world.chapters.forEach((ch) => {
      [...ch.stages, ch.boss].forEach((s) => {
        have += starsOf(s.id);
        max += 3;
      });
    });
    return { have, max };
  }

  // あるステージの「次」(同じ章の次のステージ → ボス → 次の章の1つ目)
  function nextOf(world, stageId) {
    const list = world.chapters.flatMap((ch) => [...ch.stages, ch.boss].map((s) => ({ ch, s })));
    const i = list.findIndex((x) => x.s.id === stageId);
    return i >= 0 ? list[i + 1] || null : null;
  }

  window.App.stages = { worlds, starsOf, record, reload, status, chapterStars, bossNeed, worldStars, nextOf, BOSS_SIZE };
})();
