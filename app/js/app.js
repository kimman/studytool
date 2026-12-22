/* 界面与交互。数据存在本机浏览器 localStorage。 */
(function () {
  'use strict';
  const L = window.Logic;
  const KEY = 'studytool-v1';
  const $app = document.getElementById('app');

  // ---------- 数据 ----------
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.version) {
        s.settings = { ...L.DEFAULT_SETTINGS, ...s.settings };
        s.active = s.active || {};
        s.history = s.history || [];
        return s;
      }
    } catch (e) { /* 数据损坏时从空白开始 */ }
    return L.emptyState();
  }
  let S = load();
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(S)); }
    catch (e) { alert('保存失败：' + e.message); }
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

  const ui = {
    subject: localStorage.getItem('studytool-subject') || 'cn',
    view: 'home',
    pool: 'new',
    search: '',
    sel: new Set(),
    importPool: 'new',
    wb: null, sheet: '', pending: null,
  };

  // ---------- 工具 ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const today = () => L.todayKey();
  const subjName = () => L.SUBJECT_NAME[ui.subject];

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2600);
  }

  const prompt = (w) => (w.subject === 'cn' ? w.pinyin : w.meaning) || '（无提示）';
  const dictSpeech = (w) => {
    if (w.subject === 'cn') return [w.text, 'zh-CN'];
    if (S.settings.enDictRead === 'meaning' && w.meaning) return [w.meaning, 'zh-CN'];
    return [w.text, 'en-US'];
  };
  const followSpeech = (w) => [w.text, w.subject === 'cn' ? 'zh-CN' : 'en-US'];

  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // 防止长时间听写时屏幕自动熄灭
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && !wakeLock && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen');
      if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (e) { wakeLock = null; }
  }

  function go(view) {
    stopPlayer();
    ui.view = view;
    ui.sel.clear();
    render();
    window.scrollTo(0, 0);
  }

  function render() {
    const v = { home: viewHome, session: viewSession, manage: viewManage, import: viewImport, settings: viewSettings }[ui.view];
    $app.innerHTML = v();
    if (ui.view === 'manage') renderList();
    if (ui.view === 'import') renderPending();
  }

  const header = (title) => `
    <header class="bar">
      <button class="btn ghost" data-act="home">← 返回</button>
      <h2>${esc(title)}</h2>
    </header>`;

  // ---------- 首页 ----------
  function viewHome() {
    const c = (p) => L.wordsOf(S, ui.subject, p).length;
    const active = S.active[ui.subject];
    const t = today();
    const todays = S.history.filter((h) => h.subject === ui.subject && h.date === t);
    const days = {};
    S.history.filter((h) => h.subject === ui.subject).forEach((h) => {
      const d = (days[h.date] = days[h.date] || { n: 0, total: 0, wrong: 0 });
      d.n++; d.total += h.total; d.wrong += h.wrong;
    });
    const recent = Object.keys(days).sort().reverse().slice(0, 7);
    const cfg = L.DAILY[ui.subject];

    return `
      <header class="top">
        <h1>记单词</h1>
        <div class="seg">
          ${['cn', 'en'].map((s) => `<button class="${s === ui.subject ? 'on' : ''}" data-act="subject" data-s="${s}">${L.SUBJECT_NAME[s]}</button>`).join('')}
        </div>
      </header>

      <section class="pools">
        ${[['new', 'c-new'], ['mastered', 'c-blue'], ['learning', 'c-pink']].map(([p, cls]) => `
          <button class="pool ${cls}" data-act="manage" data-pool="${p}">
            <span class="num">${c(p)}</span><span>${L.POOL_NAME[p]}</span>
          </button>`).join('')}
      </section>

      <section class="card">
        ${active ? `
          <p>有一组${active.kind === 'screen' ? '初筛' : '听写'}还没完成（${active.items.length} 个词）。</p>
          <button class="btn primary big" data-act="resume">继续</button>
        ` : `
          <button class="btn primary big" data-act="daily">今日听写</button>
          <p class="hint">已掌握 ${cfg.mastered} 个 + 未掌握 ${cfg.learning} 个，未掌握不够时从新导入库补齐。</p>
          <div class="row">
            <button class="btn" data-act="screen" ${c('new') ? '' : 'disabled'}>初筛新词</button>
            <label>每次 <input type="number" id="screenN" min="1" max="100" value="30"> 个</label>
          </div>
        `}
        <p class="hint">今天已完成 ${todays.length} 组，共 ${todays.reduce((a, h) => a + h.total, 0)} 个词。</p>
      </section>

      <section class="menu">
        <button class="btn" data-act="go" data-v="import">导入词语</button>
        <button class="btn" data-act="manage" data-pool="${ui.pool}">词库管理</button>
        <button class="btn" data-act="go" data-v="settings">设置</button>
      </section>

      ${recent.length ? `
      <section class="card">
        <h3>最近记录</h3>
        <table class="stat"><tr><th>日期</th><th>组数</th><th>词数</th><th>写错</th><th>正确率</th></tr>
        ${recent.map((d) => `<tr><td>${d}</td><td>${days[d].n}</td><td>${days[d].total}</td><td>${days[d].wrong}</td>
          <td>${days[d].total ? Math.round((1 - days[d].wrong / days[d].total) * 100) : 0}%</td></tr>`).join('')}
        </table>
      </section>` : ''}
    `;
  }

  // ---------- 听写 ----------
  const player = { token: 0, running: false, idx: 0, rep: 0 };

  function stopPlayer() {
    player.token++;
    player.running = false;
    TTS.cancel();
    keepAwake(false);
  }

  function sessionWords(sess) {
    const m = L.byId(S);
    return sess.items.map((it) => ({ ...it, w: m.get(it.id) })).filter((x) => x.w);
  }
  const followList = (sess) => (sess.kind === 'daily' ? sessionWords(sess).filter((x) => x.from !== 'mastered') : []);
  const cellClass = (sess, from) => (sess.kind === 'screen' ? 'c-new' : from === 'mastered' ? 'c-blue' : 'c-pink');

  function viewSession() {
    const sess = S.active[ui.subject];
    if (!sess) { ui.view = 'home'; return viewHome(); }
    const list = sessionWords(sess);
    const stage = sess.stage;
    const wrong = new Set(sess.wrong);
    const title = `${subjName()} · ${sess.kind === 'screen' ? '初筛' : '今日听写'}（${list.length} 个）`;
    const steps = (sess.kind === 'daily' && followList(sess).length ? ['跟读', '听写', '批改'] : ['听写', '批改']);
    const stageName = { preview: steps[0], follow: '跟读', dictate: '听写', grade: '批改', done: '批改' }[stage];

    let controls = '';
    if (stage === 'preview') {
      const fl = followList(sess).length;
      controls = `
        ${fl && !sess.followed ? `<button class="btn primary big" data-act="follow">开始跟读（${fl} 个未掌握的词，每个 ${S.settings.followTimes} 遍）</button>` : ''}
        ${sess.followed ? '<p class="hint">跟读完成，准备好纸笔后开始听写。</p>' : ''}
        <button class="btn ${fl && !sess.followed ? '' : 'primary big'}" data-act="dictate">开始听写（每个词读 ${S.settings.dictTimes} 遍）</button>
        <button class="btn" data-act="toGrade">跳过朗读，直接批改</button>
        <button class="btn danger ghost" data-act="abandon">放弃本组</button>`;
    } else if (stage === 'dictate') {
      controls = `
        <div class="progress">第 <b>${player.idx + 1}</b> / ${list.length} 个 · 第 <b>${player.rep + 1}</b> / ${S.settings.dictTimes} 遍
          ${player.running ? '' : '<span class="paused">已暂停</span>'}</div>
        <div class="row">
          <button class="btn" data-act="prev">上一个</button>
          ${player.running ? '<button class="btn primary" data-act="pause">暂停</button>' : '<button class="btn primary" data-act="play">继续</button>'}
          <button class="btn" data-act="next">下一个</button>
          <button class="btn" data-act="toGrade">结束听写，去批改</button>
        </div>`;
    } else if (stage === 'grade') {
      controls = `
        <p class="hint">默认全部写对。点一下写错的词标红，再点一下取消。</p>
        <div class="row">
          <span class="progress">写错 <b>${wrong.size}</b> 个</span>
          <button class="btn primary big" data-act="submit">提交批改</button>
          <button class="btn" data-act="backDictate">重新听写</button>
        </div>`;
    } else if (stage === 'done') {
      const r = sess.result;
      controls = `
        <div class="result">
          <p>共 ${r.total} 个，写对 ${r.total - r.wrongCount} 个，写错 ${r.wrongCount} 个。</p>
          ${r.toMastered.length ? `<p class="up">进入已掌握：${r.toMastered.map((t) => '「' + esc(t) + '」').join('')}</p>` : ''}
          ${r.toLearning.length ? `<p class="down">进入未掌握：${r.toLearning.map((t) => '「' + esc(t) + '」').join('')}</p>` : ''}
          ${r.flagged.length ? `<p class="warn">已掌握但写错（再错一次就退回）：${r.flagged.map((t) => '「' + esc(t) + '」').join('')}</p>` : ''}
        </div>
        <button class="btn primary big" data-act="finish">完成</button>`;
    }

    const showAnswer = stage === 'grade' || stage === 'done';
    const cells = list.map((x, i) => {
      const cls = [cellClass(sess, x.from)];
      if (stage === 'dictate' && i === player.idx) cls.push('cur');
      if (showAnswer && wrong.has(x.id)) cls.push('wrong');
      if (x.from === 'mastered' && x.w.wrong > 0) cls.push('flag');
      return `<div class="cell ${cls.join(' ')}" ${stage === 'grade' ? `data-act="mark" data-id="${x.id}"` : ''} data-i="${i}">
        <span class="no">${i + 1}</span>
        <span class="pr">${esc(prompt(x.w))}</span>
        ${showAnswer ? `<span class="ans">${esc(x.w.text)}</span>` : ''}
      </div>`;
    }).join('');

    return `${header(title)}
      <div class="steps">${steps.map((s) => `<span class="${s === stageName ? 'on' : ''}">${s}</span>`).join('<i>›</i>')}</div>
      <section class="controls">${controls}</section>
      <section class="grid ${ui.subject}">${cells}</section>
      ${stage === 'follow' ? viewFollow(sess) : ''}`;
  }

  function viewFollow(sess) {
    const list = followList(sess);
    const x = list[player.idx];
    if (!x) return '';
    return `<div class="overlay">
      <div class="follow-card c-pink">
        <div class="progress">第 ${player.idx + 1} / ${list.length} 个词 · 第 <b>${player.rep + 1}</b> / ${S.settings.followTimes} 遍
          ${player.running ? '' : '<span class="paused">已暂停</span>'}</div>
        <div class="big-word ${ui.subject}">${esc(x.w.text)}</div>
        <div class="big-prompt">${esc(prompt(x.w))}</div>
        <div class="row">
          <button class="btn" data-act="prev">上一个</button>
          ${player.running ? '<button class="btn primary" data-act="pause">暂停</button>' : '<button class="btn primary" data-act="play">继续</button>'}
          <button class="btn" data-act="next">下一个</button>
          <button class="btn" data-act="endFollow">结束跟读</button>
        </div>
      </div></div>`;
  }

  /** 朗读循环：跟读和听写共用。每个词读 times 遍，每遍后停 interval 秒，读完自动下一个。 */
  async function runPlayer() {
    const sess = S.active[ui.subject];
    if (!sess) return;
    const isFollow = sess.stage === 'follow';
    const list = isFollow ? followList(sess) : sessionWords(sess);
    const times = isFollow ? S.settings.followTimes : S.settings.dictTimes;
    const interval = (isFollow ? S.settings.followInterval : S.settings.dictInterval) * 1000;
    const my = ++player.token;
    player.running = true;
    keepAwake(true);
    while (player.idx < list.length) {
      const w = list[player.idx].w;
      while (player.rep < times) {
        render();
        scrollToCurrent();
        const [text, lang] = isFollow ? followSpeech(w) : dictSpeech(w);
        await TTS.speak(text, lang, S.settings.rate);
        if (my !== player.token) return;
        await sleep(interval);
        if (my !== player.token) return;
        player.rep++;
      }
      player.idx++;
      player.rep = 0;
    }
    player.running = false;
    keepAwake(false);
    if (isFollow) { sess.followed = true; sess.stage = 'preview'; }
    else sess.stage = 'grade';
    player.idx = 0;
    save();
    render();
  }

  function scrollToCurrent() {
    const el = $app.querySelector('.cell.cur');
    if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  function startStage(stage) {
    const sess = S.active[ui.subject];
    stopPlayer();
    sess.stage = stage;
    player.idx = 0; player.rep = 0;
    save();
    runPlayer();
  }

  function jump(delta) {
    const sess = S.active[ui.subject];
    const len = sess.stage === 'follow' ? followList(sess).length : sessionWords(sess).length;
    stopPlayer();
    player.idx = Math.min(Math.max(0, player.idx + delta), len - 1);
    player.rep = 0;
    runPlayer();
  }

  // ---------- 词库管理 ----------
  function viewManage() {
    const c = (p) => L.wordsOf(S, ui.subject, p).length;
    return `${header(subjName() + ' · 词库管理')}
      <div class="tabs">
        ${L.POOLS.map((p) => `<button class="${p === ui.pool ? 'on' : ''}" data-act="pool" data-pool="${p}">${L.POOL_NAME[p]} ${c(p)}</button>`).join('')}
      </div>
      <div class="toolbar">
        <input type="search" id="search" placeholder="搜索词语 / ${ui.subject === 'cn' ? '拼音' : '中文'}" value="${esc(ui.search)}">
        <button class="btn" data-act="selAll">全选</button>
        <span id="selInfo"></span>
        ${L.POOLS.filter((p) => p !== ui.pool).map((p) => `<button class="btn" data-act="move" data-pool="${p}">移到${L.POOL_NAME[p]}</button>`).join('')}
        <button class="btn danger" data-act="del">删除</button>
      </div>
      <div class="toolbar">
        <button class="btn" data-act="export" data-pool="${ui.pool}">导出${L.POOL_NAME[ui.pool]}库</button>
        <button class="btn" data-act="export" data-pool="">导出全部</button>
        <button class="btn" data-act="go" data-v="import">导入</button>
      </div>
      <div id="list"></div>`;
  }

  function filtered() {
    const q = ui.search.trim().toLowerCase();
    return L.wordsOf(S, ui.subject, ui.pool)
      .filter((w) => !q || [w.text, w.pinyin, w.meaning].some((v) => v && v.toLowerCase().includes(q)))
      .sort((a, b) => a.seq - b.seq);
  }

  function renderList() {
    const list = filtered();
    const box = document.getElementById('list');
    box.innerHTML = list.length ? list.map((w) => `
      <div class="item ${ui.sel.has(w.id) ? 'sel' : ''}" data-act="sel" data-id="${w.id}">
        <span class="chk">${ui.sel.has(w.id) ? '☑' : '☐'}</span>
        <span class="t">${esc(w.text)}</span>
        <span class="p">${esc(prompt(w))}</span>
        <span class="s">${w.pool === 'learning' ? `连对 ${w.streak}/${L.LEARN_TO_MASTER}` : w.pool === 'mastered' && w.wrong ? `⚠ 连错 ${w.wrong}` : ''}${w.lastDay ? ` · ${w.lastDay.slice(5)}` : ''}</span>
        <button class="btn small ghost" data-act="edit" data-id="${w.id}">编辑</button>
      </div>`).join('') : '<p class="hint">这个库是空的。</p>';
    document.getElementById('selInfo').textContent = ui.sel.size ? `已选 ${ui.sel.size} 个` : '';
  }

  function exportXlsx(pool) {
    const words = L.wordsOf(S, ui.subject, pool || null).sort((a, b) => a.seq - b.seq);
    const head = ui.subject === 'cn' ? ['词语', '拼音'] : ['单词', '中文'];
    const rows = [[...head, '所在库', '连对次数', '连错次数', '最近听写']].concat(words.map((w) => [
      w.text, ui.subject === 'cn' ? w.pinyin : w.meaning, L.POOL_NAME[w.pool], w.streak, w.wrong, w.lastDay,
    ]));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), pool ? L.POOL_NAME[pool] : '全部');
    XLSX.writeFile(wb, `${subjName()}-${pool ? L.POOL_NAME[pool] : '全部'}-${today()}.xlsx`);
  }

  // ---------- 导入 ----------
  function viewImport() {
    const cn = ui.subject === 'cn';
    return `${header(subjName() + ' · 导入词语')}
      <section class="card">
        <label>导入到：
          <select id="importPool">${L.POOLS.map((p) => `<option value="${p}" ${p === ui.importPool ? 'selected' : ''}>${L.POOL_NAME[p]}库</option>`).join('')}</select>
        </label>
        <p class="hint">重复的词会自动跳过。${cn ? '没有拼音的词会自动生成拼音（多音字请到词库管理里核对）。' : ''}</p>
      </section>
      <section class="card">
        <h3>方式一：选择 Excel / CSV 文件</h3>
        <input type="file" id="file" accept=".xlsx,.xls,.csv,.txt">
        <p class="hint">${cn ? '一列词语，可以再加一列拼音，如「拼音 | 生字」。' : '一列英文单词，一列中文意思，如「apple | 苹果」。'}</p>
        <div id="sheetBox"></div>
      </section>
      <section class="card">
        <h3>方式二：直接粘贴</h3>
        <textarea id="paste" rows="8" placeholder="${cn ? '每行一个或多个词，用空格、逗号、顿号分开，例如：\n苹果 香蕉、西瓜\n可以在词后面跟拼音：苹果 píng guǒ' : '每行一个，英文在前、中文在后，例如：\napple 苹果\nice cream 冰淇淋'}"></textarea>
      </section>
      <section class="card" id="pendingBox"></section>`;
  }

  function renderSheetBox() {
    const box = document.getElementById('sheetBox');
    if (!ui.wb) { box.innerHTML = ''; return; }
    box.innerHTML = ui.wb.SheetNames.length > 1 ? `<label>选择工作表：
      <select id="sheet">${ui.wb.SheetNames.map((n) => `<option ${n === ui.sheet ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>` : '';
  }

  function computeFromSheet() {
    const rows = XLSX.utils.sheet_to_json(ui.wb.Sheets[ui.sheet], { header: 1, defval: '' });
    ui.pending = { items: L.parseRows(rows, ui.subject), label: `文件工作表「${ui.sheet}」` };
  }

  function renderPending() {
    const box = document.getElementById('pendingBox');
    const p = ui.pending;
    if (!p || !p.items.length) { box.innerHTML = p ? '<p class="hint">没有识别到词语，请检查格式。</p>' : ''; return; }
    box.innerHTML = `<h3>识别到 ${p.items.length} 个（${esc(p.label)}）</h3>
      <div class="preview">${p.items.slice(0, 30).map((it) => `<span>${esc(it.text)}<small>${esc(it.pinyin || it.meaning || '')}</small></span>`).join('')}
      ${p.items.length > 30 ? `<span>…还有 ${p.items.length - 30} 个</span>` : ''}</div>
      <button class="btn primary big" data-act="doImport">导入到${L.POOL_NAME[ui.importPool]}库</button>`;
  }

  async function onFile(file) {
    const name = file.name.toLowerCase();
    if (name.endsWith('.txt')) {
      document.getElementById('paste').value = await file.text();
      ui.wb = null; renderSheetBox();
      ui.pending = { items: L.parsePaste(document.getElementById('paste').value, ui.subject), label: file.name };
    } else {
      ui.wb = name.endsWith('.csv') ? XLSX.read(await file.text(), { type: 'string' }) : XLSX.read(await file.arrayBuffer());
      ui.sheet = ui.wb.SheetNames[0];
      renderSheetBox();
      computeFromSheet();
    }
    renderPending();
  }

  // ---------- 设置 ----------
  function viewSettings() {
    const s = S.settings;
    const num = (k, label, min, max, step) => `<label class="set">${label}
      <input type="number" data-set="${k}" min="${min}" max="${max}" step="${step || 1}" value="${s[k]}"></label>`;
    return `${header('设置')}
      <section class="card">
        <h3>跟读（未掌握的词）</h3>
        ${num('followTimes', '每个词跟读遍数（1~10）', 1, 10)}
        ${num('followInterval', '每遍之间停顿（秒）', 1, 15)}
      </section>
      <section class="card">
        <h3>听写</h3>
        ${num('dictTimes', '每个词朗读遍数', 1, 10)}
        ${num('dictInterval', '每遍间隔（秒）', 1, 15)}
        ${num('rate', '语速（0.5 慢 ~ 1.2 快）', 0.5, 1.2, 0.1)}
        <label class="set">英语听写时朗读
          <select data-set="enDictRead">
            <option value="meaning" ${s.enDictRead === 'meaning' ? 'selected' : ''}>中文意思（孩子写英文）</option>
            <option value="word" ${s.enDictRead === 'word' ? 'selected' : ''}>英文单词</option>
          </select></label>
        <div class="row">
          <button class="btn" data-act="testVoice" data-lang="zh-CN">试听中文</button>
          <button class="btn" data-act="testVoice" data-lang="en-US">试听英文</button>
        </div>
        ${TTS.supported ? '' : '<p class="warn">这个浏览器不支持语音朗读。</p>'}
      </section>
      <section class="card">
        <h3>数据备份</h3>
        <p class="hint">数据只保存在这台设备的浏览器里。换设备或清理浏览器前，请先导出备份；在另一台设备上恢复即可。</p>
        <div class="row">
          <button class="btn" data-act="backup">导出备份</button>
          <label class="btn">恢复备份<input type="file" id="restore" accept=".json" hidden></label>
          <button class="btn danger ghost" data-act="wipe">清空全部数据</button>
        </div>
      </section>`;
  }

  // ---------- 事件 ----------
  const actions = {
    home: () => go('home'),
    go: (el) => go(el.dataset.v),
    subject: (el) => { ui.subject = el.dataset.s; localStorage.setItem('studytool-subject', ui.subject); render(); },
    manage: (el) => { ui.pool = el.dataset.pool || 'new'; ui.search = ''; go('manage'); },

    daily: () => {
      const sess = L.buildDaily(S, ui.subject, today());
      if (!sess.items.length) return alert('没有可以听写的词。请先导入词语；如果今天的词都听写过了，明天再来。');
      S.active[ui.subject] = sess; save(); player.idx = 0; player.rep = 0; go('session');
    },
    screen: () => {
      const n = parseInt(document.getElementById('screenN').value, 10) || 30;
      S.active[ui.subject] = L.buildScreening(S, ui.subject, n, today()); save(); player.idx = 0; player.rep = 0; go('session');
    },
    resume: () => { player.idx = 0; player.rep = 0; go('session'); },
    abandon: () => { if (confirm('放弃这一组？已经做的不会记录。')) { delete S.active[ui.subject]; save(); go('home'); } },

    follow: () => startStage('follow'),
    dictate: () => startStage('dictate'),
    endFollow: () => { stopPlayer(); const s = S.active[ui.subject]; s.followed = true; s.stage = 'preview'; save(); render(); },
    pause: () => { stopPlayer(); render(); },
    play: () => runPlayer(),
    prev: () => jump(-1),
    next: () => jump(1),
    toGrade: () => { stopPlayer(); S.active[ui.subject].stage = 'grade'; save(); render(); window.scrollTo(0, 0); },
    backDictate: () => { S.active[ui.subject].stage = 'preview'; save(); render(); },
    mark: (el) => {
      const sess = S.active[ui.subject];
      const set = new Set(sess.wrong);
      set.has(el.dataset.id) ? set.delete(el.dataset.id) : set.add(el.dataset.id);
      sess.wrong = [...set]; save(); render();
    },
    submit: () => {
      const sess = S.active[ui.subject];
      if (!confirm(`写错 ${sess.wrong.length} 个，确定提交？`)) return;
      sess.result = L.grade(S, sess, sess.wrong, today());
      sess.stage = 'done'; save(); render(); window.scrollTo(0, 0);
    },
    finish: () => { delete S.active[ui.subject]; save(); go('home'); },

    pool: (el) => { ui.pool = el.dataset.pool; ui.sel.clear(); render(); },
    sel: (el, e) => {
      if (e.target.closest('[data-act="edit"]')) return;
      const id = el.dataset.id;
      ui.sel.has(id) ? ui.sel.delete(id) : ui.sel.add(id);
      renderList();
    },
    selAll: () => {
      const ids = filtered().map((w) => w.id);
      if (ids.every((id) => ui.sel.has(id))) ui.sel.clear(); else ids.forEach((id) => ui.sel.add(id));
      renderList();
    },
    move: (el) => {
      if (!ui.sel.size) return toast('请先选择词语');
      L.moveWords(S, [...ui.sel], el.dataset.pool); save();
      toast(`已移动 ${ui.sel.size} 个到${L.POOL_NAME[el.dataset.pool]}库`); ui.sel.clear(); render();
    },
    del: () => {
      if (!ui.sel.size) return toast('请先选择词语');
      if (!confirm(`删除选中的 ${ui.sel.size} 个词？`)) return;
      L.deleteWords(S, [...ui.sel]); save(); ui.sel.clear(); render();
    },
    edit: (el) => {
      const w = S.words.find((x) => x.id === el.dataset.id);
      const text = window.prompt('词语', w.text);
      if (text === null) return;
      const field = w.subject === 'cn' ? 'pinyin' : 'meaning';
      const extra = window.prompt(w.subject === 'cn' ? '拼音' : '中文意思', w[field] || '');
      if (extra === null) return;
      if (text.trim()) w.text = text.trim();
      w[field] = extra.trim(); save(); renderList();
    },
    export: (el) => exportXlsx(el.dataset.pool),

    doImport: () => {
      const pf = window.pinyinPro ? (t) => window.pinyinPro.pinyin(t) : null;
      const r = L.addWords(S, ui.subject, ui.pending.items, ui.importPool, { pinyinFn: pf });
      save();
      toast(`导入 ${r.added} 个${r.skipped ? `，跳过重复 ${r.skipped} 个` : ''}`);
      ui.pending = null; ui.wb = null; ui.pool = ui.importPool; go('manage');
    },

    testVoice: (el) => TTS.speak(el.dataset.lang === 'zh-CN' ? '苹果，香蕉' : 'apple, banana', el.dataset.lang, S.settings.rate),
    backup: () => download(new Blob([JSON.stringify(S)], { type: 'application/json' }), `记单词备份-${today()}.json`),
    wipe: () => {
      if (confirm('清空全部词库和记录？建议先导出备份。') && confirm('再确认一次：清空后无法恢复。')) {
        S = L.emptyState(); save(); go('home');
      }
    },
  };

  $app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (el && actions[el.dataset.act] && !el.disabled) actions[el.dataset.act](el, e);
  });

  $app.addEventListener('input', (e) => {
    if (e.target.id === 'search') { ui.search = e.target.value; renderList(); }
    if (e.target.id === 'paste') {
      ui.pending = { items: L.parsePaste(e.target.value, ui.subject), label: '粘贴的文字' };
      renderPending();
    }
  });

  $app.addEventListener('change', async (e) => {
    const t = e.target;
    if (t.id === 'file' && t.files[0]) {
      try { await onFile(t.files[0]); } catch (err) { alert('读取文件失败：' + err.message); }
    }
    if (t.id === 'sheet') { ui.sheet = t.value; computeFromSheet(); renderPending(); }
    if (t.id === 'importPool') { ui.importPool = t.value; renderPending(); }
    if (t.dataset.set) {
      const k = t.dataset.set;
      let v = t.type === 'number' ? Number(t.value) : t.value;
      if (t.type === 'number') v = Math.min(Number(t.max), Math.max(Number(t.min), v || Number(t.min)));
      t.value = v;
      S.settings[k] = v; save(); toast('已保存');
    }
    if (t.id === 'restore' && t.files[0]) {
      try {
        const data = JSON.parse(await t.files[0].text());
        if (!data.version || !Array.isArray(data.words)) throw new Error('不是有效的备份文件');
        if (!confirm(`备份里有 ${data.words.length} 个词，恢复会覆盖当前数据，确定？`)) return;
        localStorage.setItem(KEY, JSON.stringify(data));
        S = load(); toast('已恢复'); go('home');
      } catch (err) { alert('恢复失败：' + err.message); }
    }
  });

  // 切到后台时暂停朗读
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && player.running) { stopPlayer(); render(); }
  });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  render();
})();
