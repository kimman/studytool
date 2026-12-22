/* 核心业务逻辑：词库、抽词、批改规则、导入解析。
 * 不依赖 DOM，浏览器里挂到 window.Logic，Node 里用 require 引入做测试。 */
(function (root) {
  'use strict';

  // 各科每日抽词数量
  const DAILY = {
    cn: { mastered: 20, learning: 10 },
    en: { mastered: 20, learning: 5 },
  };
  const COLS = 5;                 // 每行 5 个
  const LEARN_TO_MASTER = 6;      // 未掌握：连续正确 6 次升级
  const MASTER_TO_LEARN = 2;      // 已掌握：连续错误 2 次降级
  const POOLS = ['new', 'mastered', 'learning'];
  const POOL_NAME = { new: '新导入', mastered: '已掌握', learning: '未掌握' };
  const SUBJECT_NAME = { cn: '语文', en: '英语' };

  const DEFAULT_SETTINGS = {
    followTimes: 3,        // 跟读遍数（1~10）
    followInterval: 3,     // 跟读每遍之间留给孩子的秒数
    dictTimes: 4,          // 听写每个词朗读遍数
    dictInterval: 2,       // 听写每遍间隔秒数
    rate: 0.8,             // 语速
    enDictRead: 'meaning', // 英语听写朗读：meaning=中文释义，word=英文单词
  };

  const HAN = /[\u3400-\u9fff]/;

  function emptyState() {
    return { version: 1, seq: 0, words: [], settings: { ...DEFAULT_SETTINGS }, active: {}, history: [] };
  }

  function todayKey(d) {
    d = d || new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function normKey(subject, text) {
    let t = String(text).trim().replace(/\s+/g, ' ');
    if (subject === 'en') t = t.toLowerCase();
    return t;
  }

  function wordsOf(state, subject, pool) {
    return state.words.filter((w) => w.subject === subject && (!pool || w.pool === pool));
  }

  function byId(state) {
    const m = new Map();
    state.words.forEach((w) => m.set(w.id, w));
    return m;
  }

  /** 批量加词。items: [{text, pinyin?, meaning?}]。重复（同科目同文本）的跳过。 */
  function addWords(state, subject, items, pool, opts) {
    pool = pool || 'new';
    const pinyinFn = opts && opts.pinyinFn;
    const exist = new Set(wordsOf(state, subject).map((w) => normKey(subject, w.text)));
    let added = 0, skipped = 0;
    for (const it of items) {
      const text = String(it.text || '').trim().replace(/\s+/g, ' ');
      if (!text) continue;
      const key = normKey(subject, text);
      if (exist.has(key)) { skipped++; continue; }
      exist.add(key);
      state.seq++;
      const w = {
        id: 'w' + state.seq + '_' + Math.random().toString(36).slice(2, 6),
        seq: state.seq,
        subject, text, pool,
        streak: 0,      // 未掌握库：连续正确次数
        wrong: 0,       // 已掌握库：连续错误次数（>0 即“有标记”）
        lastDay: '',    // 最近一次听写日期
      };
      if (subject === 'cn') w.pinyin = (it.pinyin && String(it.pinyin).trim()) || (pinyinFn ? pinyinFn(text) : '');
      else w.meaning = (it.meaning && String(it.meaning).trim()) || '';
      state.words.push(w);
      added++;
    }
    return { added, skipped };
  }

  function moveWords(state, ids, pool) {
    const set = new Set(ids);
    state.words.forEach((w) => {
      if (set.has(w.id)) { w.pool = pool; w.streak = 0; w.wrong = 0; }
    });
  }

  function deleteWords(state, ids) {
    const set = new Set(ids);
    state.words = state.words.filter((w) => !set.has(w.id));
  }

  // 洗牌后稳定排序：同优先级的词随机出现
  function sortWithShuffle(list, cmp, rand) {
    rand = rand || Math.random;
    const arr = list.map((w) => ({ w, r: rand() }));
    arr.sort((a, b) => cmp(a.w, b.w) || a.r - b.r);
    return arr.map((x) => x.w);
  }

  const cmpDay = (a, b) => (a.lastDay < b.lastDay ? -1 : a.lastDay > b.lastDay ? 1 : 0);

  /** 生成每日听写。已掌握在前（蓝），未掌握在后（粉）；未掌握不够从新导入库补齐。
   *  今天已经听写过的词不再抽，所以一天可以做多组。 */
  function buildDaily(state, subject, today, rand) {
    const cfg = DAILY[subject];
    const fresh = (w) => w.lastDay !== today;

    const mastered = sortWithShuffle(
      wordsOf(state, subject, 'mastered').filter(fresh),
      (a, b) => (b.wrong > 0) - (a.wrong > 0) || cmpDay(a, b),   // 有错误标记优先，其次最久没复习
      rand
    ).slice(0, cfg.mastered);

    let learning = sortWithShuffle(
      wordsOf(state, subject, 'learning').filter(fresh),
      (a, b) => b.streak - a.streak || cmpDay(a, b),            // 快升级的优先，其次最久没练
      rand
    ).slice(0, cfg.learning);

    let fill = [];
    if (learning.length < cfg.learning) {
      fill = wordsOf(state, subject, 'new').sort((a, b) => a.seq - b.seq).slice(0, cfg.learning - learning.length);
    }

    const items = [
      ...mastered.map((w) => ({ id: w.id, from: 'mastered' })),
      ...learning.map((w) => ({ id: w.id, from: 'learning' })),
      ...fill.map((w) => ({ id: w.id, from: 'new' })),
    ];
    return { kind: 'daily', subject, date: today, items, stage: 'preview', wrong: [] };
  }

  /** 初筛：从新导入库按导入顺序取 n 个 */
  function buildScreening(state, subject, n, today) {
    const items = wordsOf(state, subject, 'new')
      .sort((a, b) => a.seq - b.seq)
      .slice(0, Math.max(1, n | 0))
      .map((w) => ({ id: w.id, from: 'new' }));
    return { kind: 'screen', subject, date: today, items, stage: 'preview', wrong: [] };
  }

  /** 批改。wrongIds 为写错的词，其余视为写对。返回变动汇总。 */
  function grade(state, session, wrongIds, today) {
    const wrong = new Set(wrongIds);
    const map = byId(state);
    const res = { total: 0, wrongCount: 0, toMastered: [], toLearning: [], flagged: [] };
    for (const it of session.items) {
      const w = map.get(it.id);
      if (!w) continue;                 // 听写过程中被删掉的词
      res.total++;
      const ok = !wrong.has(w.id);
      if (!ok) res.wrongCount++;
      w.lastDay = today;
      // 每日听写里补进来的新词已经跟读过，不算初筛，按未掌握词计数
      if (w.pool === 'new' && session.kind === 'daily') { w.pool = 'learning'; w.streak = 0; }
      if (w.pool === 'new') {
        // 初筛 / 补齐的新词：对 → 已掌握，错 → 未掌握
        if (ok) { w.pool = 'mastered'; w.wrong = 0; res.toMastered.push(w.text); }
        else { w.pool = 'learning'; w.streak = 0; res.toLearning.push(w.text); }
      } else if (w.pool === 'mastered') {
        if (ok) { w.wrong = 0; }
        else {
          w.wrong++;
          if (w.wrong >= MASTER_TO_LEARN) { w.pool = 'learning'; w.streak = 0; w.wrong = 0; res.toLearning.push(w.text); }
          else res.flagged.push(w.text);
        }
      } else if (w.pool === 'learning') {
        if (ok) {
          w.streak++;
          if (w.streak >= LEARN_TO_MASTER) { w.pool = 'mastered'; w.streak = 0; w.wrong = 0; res.toMastered.push(w.text); }
        } else w.streak = 0;
      }
    }
    state.history.push({ date: today, subject: session.subject, kind: session.kind, total: res.total, wrong: res.wrongCount });
    if (state.history.length > 500) state.history = state.history.slice(-500);
    return res;
  }

  // ---------- 导入解析 ----------
  const HEADER_WORDS = new Set(['拼音', '生字', '词语', '汉字', '字', '词', '单词', '英文', '英语', '中文', '释义', '意思', '解释', '序号', 'word', 'english', 'chinese', 'meaning', 'pinyin']);

  function isHeaderRow(cells) {
    const vals = cells.map((c) => String(c ?? '').trim()).filter(Boolean);
    return vals.length > 0 && vals.every((v) => HEADER_WORDS.has(v.toLowerCase()));
  }

  /** 表格行 → 词条。语文：含汉字的格子是词，纯字母（含声调）的格子是拼音。
   *  英语：不含汉字且含字母的格子是单词，含汉字的格子是释义。 */
  function parseRows(rows, subject) {
    const out = [];
    for (const row of rows) {
      if (!row) continue;
      const cells = row.map((c) => String(c ?? '').trim()).filter(Boolean);
      if (!cells.length || isHeaderRow(cells)) continue;
      const han = cells.filter((c) => HAN.test(c));
      const latin = cells.filter((c) => !HAN.test(c) && /[a-zA-Zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]/.test(c));
      if (subject === 'cn') {
        if (han.length) out.push({ text: han[0], pinyin: latin[0] || '' });
      } else if (latin.length) {
        out.push({ text: latin[0], meaning: han[0] || '' });
      }
    }
    return out;
  }

  /** 粘贴文本 → 词条。
   *  语文：每遇到一个汉字词开始新词，后面跟的拼音归到这个词，如“苹果 píng guǒ 香蕉”。
   *  英语：每行一个，英文在前中文在后，如“ice cream 冰淇淋”。
   *  含 Tab 或逗号的行按表格列处理。 */
  function parsePaste(text, subject) {
    const out = [];
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (/[\t,，]/.test(line) && subject === 'en') { out.push(...parseRows([line.split(/[\t,，]/)], subject)); continue; }
      if (subject === 'cn') {
        let cur = null;
        for (const tok of line.split(/[\s\t,，、;；]+/).filter(Boolean)) {
          if (HAN.test(tok)) { cur = { text: tok, pinyin: '' }; out.push(cur); }
          else if (cur && !isHeaderRow([tok])) cur.pinyin = (cur.pinyin ? cur.pinyin + ' ' : '') + tok;
        }
      } else {
        const m = line.match(/^([^\u3400-\u9fff]+?)\s*([\u3400-\u9fff].*)?$/);
        if (m && /[a-zA-Z]/.test(m[1])) out.push({ text: m[1].trim(), meaning: (m[2] || '').trim() });
      }
    }
    return out.filter((it) => !isHeaderRow([it.text]));
  }

  const api = {
    DAILY, COLS, LEARN_TO_MASTER, MASTER_TO_LEARN, POOLS, POOL_NAME, SUBJECT_NAME, DEFAULT_SETTINGS,
    emptyState, todayKey, wordsOf, byId, addWords, moveWords, deleteWords,
    buildDaily, buildScreening, grade, parseRows, parsePaste,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Logic = api;
})(this);
