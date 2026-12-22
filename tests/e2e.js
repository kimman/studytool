// 端到端冒烟测试：用本机 Chrome 模拟 iPad 走一遍完整流程。
// 运行：先在 app 目录起服务 python3 -m http.server 8765 --bind 127.0.0.1，再 node tests/e2e.js <截图目录>
// 需要能 require('playwright')（NODE_PATH 指向装了 playwright 的 node_modules）。
const { chromium, devices } = require('playwright');
const path = require('path');
const assert = require('assert');

const OUT = process.argv[2] || '.';
const URL = 'http://127.0.0.1:8765/';
const XLSX_FILE = path.join(__dirname, '..', '小学应知应会生字表二版.xlsx');

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  const ctx = await browser.newContext({ ...devices['iPad (gen 7) landscape'] });
  const spoken = [];
  await ctx.exposeFunction('__spoke', (t) => spoken.push(t));
  // 模拟语音并把等待时间缩短 50 倍，加快测试
  await ctx.addInitScript(() => {
    const st = window.setTimeout;
    window.setTimeout = (fn, ms, ...a) => st(fn, (ms || 0) / 50, ...a);
    const fake = {
      getVoices: () => [], onvoiceschanged: null, cancel() {},
      speak(u) { window.__spoke(u.text + '|' + u.lang); st(() => u.onend && u.onend(), 5); },
    };
    Object.defineProperty(window, 'speechSynthesis', { value: fake });
    window.SpeechSynthesisUtterance = function (t) { this.text = t; };
    window.confirm = () => true;
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL);

  // 1. 导入 Excel 的第一个工作表
  await page.click('text=导入词语');
  await page.setInputFiles('#file', XLSX_FILE);
  await page.waitForSelector('text=识别到 300 个');
  await page.screenshot({ path: path.join(OUT, '1-import.png') });
  await page.click('[data-act=doImport]');
  await page.waitForSelector('.tabs');
  await page.click('[data-act=home]');
  assert.strictEqual(await page.textContent('[data-pool=new] .num'), '300');

  // 2. 初筛 30 个，标 2 个写错
  await page.click('[data-act=screen]');
  await page.click('[data-act=dictate]');
  await page.waitForSelector('text=默认全部写对', { timeout: 20000 });
  await page.click('.cell[data-i="0"]');
  await page.click('.cell[data-i="3"]');
  await page.screenshot({ path: path.join(OUT, '2-screen-grade.png') });
  await page.click('[data-act=submit]');
  await page.click('[data-act=finish]');
  assert.strictEqual(await page.textContent('[data-pool=mastered] .num'), '28');
  assert.strictEqual(await page.textContent('[data-pool=learning] .num'), '2');
  assert.strictEqual(spoken.filter((s) => s.endsWith('zh-CN')).length, 30 * 4);

  // 3. 再初筛 30 个凑够已掌握，然后今日听写
  await page.click('[data-act=screen]');
  await page.click('[data-act=toGrade]');
  await page.click('[data-act=submit]');
  await page.click('[data-act=finish]');
  // 初筛过的词今天不会再抽到，把日期改成昨天，模拟第二天
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('studytool-v1'));
    s.words.forEach((w) => { if (w.lastDay) w.lastDay = '2000-01-01'; });
    localStorage.setItem('studytool-v1', JSON.stringify(s));
  });
  await page.reload();
  await page.click('[data-act=daily]');
  assert.strictEqual(await page.locator('.cell.c-blue').count(), 20);
  assert.strictEqual(await page.locator('.cell.c-pink').count(), 10);
  await page.screenshot({ path: path.join(OUT, '3-daily-preview.png') });

  spoken.length = 0;
  await page.click('[data-act=follow]');
  await page.waitForSelector('.overlay');
  await page.screenshot({ path: path.join(OUT, '4-follow.png') });
  await page.waitForSelector('text=跟读完成', { timeout: 20000 });
  assert.strictEqual(spoken.length, 10 * 3);   // 10 个未掌握词，默认跟读 3 遍

  spoken.length = 0;
  await page.click('[data-act=dictate]');
  await page.waitForSelector('.cell.cur');
  await page.screenshot({ path: path.join(OUT, '5-dictate.png') });
  await page.waitForSelector('text=默认全部写对', { timeout: 30000 });
  assert.strictEqual(spoken.length, 30 * 4);
  await page.click('.cell[data-i="1"]');
  await page.click('.cell[data-i="25"]');
  await page.click('[data-act=submit]');
  await page.screenshot({ path: path.join(OUT, '6-result.png') });
  await page.click('[data-act=finish]');

  // 4. 词库管理与导出
  await page.click('[data-pool=learning]');
  await page.screenshot({ path: path.join(OUT, '7-manage.png') });
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=export][data-pool=learning]')]);
  console.log('导出文件：', dl.suggestedFilename());

  // 5. 英语：粘贴导入
  await page.click('[data-act=home]');
  await page.click('[data-s=en]');
  await page.click('text=导入词语');
  await page.fill('#paste', 'apple 苹果\nice cream 冰淇淋\ncat 猫');
  await page.click('[data-act=doImport]');
  await page.click('[data-act=home]');
  await page.click('[data-act=daily]');
  assert.strictEqual(await page.locator('.cell.c-pink').count(), 3);
  await page.screenshot({ path: path.join(OUT, '8-en-daily.png') });

  // 刷新后数据仍在
  await page.reload();
  assert.strictEqual(await page.textContent('[data-pool=new] .num'), '3');
  assert.ok(await page.isVisible('[data-act=resume]'));

  assert.deepStrictEqual(errors, []);
  console.log('E2E 全部通过');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
