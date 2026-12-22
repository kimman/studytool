// 运行：node --test tests/
const test = require('node:test');
const assert = require('node:assert');
const L = require('../app/js/logic.js');

const T = '2026-12-22';
const fixedRand = () => 0.5;

function stateWith(subject, n, pool) {
  const s = L.emptyState();
  L.addWords(s, subject, Array.from({ length: n }, (_, i) => ({ text: '词' + i })), pool);
  return s;
}

test('导入去重', () => {
  const s = L.emptyState();
  assert.deepStrictEqual(L.addWords(s, 'en', [{ text: 'Apple' }, { text: 'apple ' }, { text: 'pear' }]), { added: 2, skipped: 1 });
  assert.deepStrictEqual(L.addWords(s, 'cn', [{ text: 'Apple' }]), { added: 1, skipped: 0 }); // 不同科目不冲突
});

test('语文没拼音时自动生成', () => {
  const s = L.emptyState();
  L.addWords(s, 'cn', [{ text: '苹果' }, { text: '的', pinyin: 'de' }], 'new', { pinyinFn: () => 'auto' });
  assert.deepStrictEqual(s.words.map((w) => w.pinyin), ['auto', 'de']);
});

test('每日语文：20 已掌握 + 10 未掌握，顺序蓝在前粉在后', () => {
  const s = L.emptyState();
  L.addWords(s, 'cn', Array.from({ length: 30 }, (_, i) => ({ text: 'm' + i })), 'mastered');
  L.addWords(s, 'cn', Array.from({ length: 15 }, (_, i) => ({ text: 'l' + i })), 'learning');
  const d = L.buildDaily(s, 'cn', T, fixedRand);
  assert.strictEqual(d.items.length, 30);
  assert.ok(d.items.slice(0, 20).every((i) => i.from === 'mastered'));
  assert.ok(d.items.slice(20).every((i) => i.from === 'learning'));
});

test('每日英语：20 + 5', () => {
  const s = L.emptyState();
  L.addWords(s, 'en', Array.from({ length: 30 }, (_, i) => ({ text: 'm' + i })), 'mastered');
  L.addWords(s, 'en', Array.from({ length: 30 }, (_, i) => ({ text: 'l' + i })), 'learning');
  assert.strictEqual(L.buildDaily(s, 'en', T, fixedRand).items.length, 25);
});

test('未掌握不足时按导入顺序从新导入库补齐', () => {
  const s = L.emptyState();
  L.addWords(s, 'cn', [{ text: 'l1' }, { text: 'l2' }], 'learning');
  L.addWords(s, 'cn', Array.from({ length: 20 }, (_, i) => ({ text: 'n' + i })), 'new');
  const d = L.buildDaily(s, 'cn', T, fixedRand);
  const m = L.byId(s);
  assert.strictEqual(d.items.length, 10);
  assert.deepStrictEqual(d.items.filter((i) => i.from === 'new').map((i) => m.get(i.id).text), ['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7']);
  // 补进来的新词批改后进入未掌握库，写对记 1 次
  L.grade(s, d, [], T);
  const n0 = s.words.find((w) => w.text === 'n0');
  assert.strictEqual(n0.pool, 'learning');
  assert.strictEqual(n0.streak, 1);
});

test('抽词优先级：已掌握中有错误标记的优先；未掌握中快升级的优先', () => {
  const s = L.emptyState();
  L.addWords(s, 'en', Array.from({ length: 25 }, (_, i) => ({ text: 'm' + i })), 'mastered');
  L.addWords(s, 'en', Array.from({ length: 10 }, (_, i) => ({ text: 'l' + i })), 'learning');
  s.words.find((w) => w.text === 'm24').wrong = 1;
  s.words.find((w) => w.text === 'l9').streak = 5;
  const d = L.buildDaily(s, 'en', T, fixedRand);
  const m = L.byId(s);
  assert.strictEqual(m.get(d.items[0].id).text, 'm24');
  assert.strictEqual(m.get(d.items[20].id).text, 'l9');
});

test('同一天听写过的词不再抽中', () => {
  const s = stateWith('cn', 25, 'mastered');
  const d1 = L.buildDaily(s, 'cn', T, fixedRand);
  L.grade(s, d1, [], T);
  const d2 = L.buildDaily(s, 'cn', T, fixedRand);
  assert.strictEqual(d2.items.length, 5);
  const first = new Set(d1.items.map((i) => i.id));
  assert.ok(d2.items.every((i) => !first.has(i.id)));
});

test('初筛：对 → 已掌握，错 → 未掌握，没测到的留在新导入', () => {
  const s = stateWith('cn', 40, 'new');
  const sc = L.buildScreening(s, 'cn', 30, T);
  assert.strictEqual(sc.items.length, 30);
  L.grade(s, sc, [sc.items[0].id, sc.items[1].id], T);
  assert.strictEqual(L.wordsOf(s, 'cn', 'mastered').length, 28);
  assert.strictEqual(L.wordsOf(s, 'cn', 'learning').length, 2);
  assert.strictEqual(L.wordsOf(s, 'cn', 'new').length, 10);
});

test('已掌握：连续错 2 次退回；中间对一次清零', () => {
  const s = stateWith('cn', 1, 'mastered');
  const w = s.words[0];
  const one = { subject: 'cn', kind: 'daily', items: [{ id: w.id }] };
  L.grade(s, one, [w.id], T);
  assert.strictEqual(w.pool, 'mastered'); assert.strictEqual(w.wrong, 1);
  L.grade(s, one, [], T);
  assert.strictEqual(w.wrong, 0);
  L.grade(s, one, [w.id], T);
  L.grade(s, one, [w.id], T);
  assert.strictEqual(w.pool, 'learning');
  assert.strictEqual(w.streak, 0);
});

test('未掌握：连续对 6 次升级；中间错一次从 0 算', () => {
  const s = stateWith('en', 1, 'learning');
  const w = s.words[0];
  const one = { subject: 'en', kind: 'daily', items: [{ id: w.id }] };
  for (let i = 0; i < 5; i++) L.grade(s, one, [], T);
  assert.strictEqual(w.streak, 5);
  L.grade(s, one, [w.id], T);
  assert.strictEqual(w.streak, 0);
  for (let i = 0; i < 6; i++) L.grade(s, one, [], T);
  assert.strictEqual(w.pool, 'mastered');
});

test('解析 Excel 行：跳过表头，识别拼音列', () => {
  const rows = [['拼音', '生字'], ['de', '的'], ['shì', '是'], [], ['', '在']];
  assert.deepStrictEqual(L.parseRows(rows, 'cn'), [
    { text: '的', pinyin: 'de' }, { text: '是', pinyin: 'shì' }, { text: '在', pinyin: '' },
  ]);
  assert.deepStrictEqual(L.parseRows([['单词', '中文'], ['apple', '苹果'], ['苹果', 'pear']], 'en'), [
    { text: 'apple', meaning: '苹果' }, { text: 'pear', meaning: '苹果' },
  ]);
});

test('解析粘贴文本', () => {
  assert.deepStrictEqual(L.parsePaste('苹果 píng guǒ 香蕉\n大、小，多', 'cn'), [
    { text: '苹果', pinyin: 'píng guǒ' }, { text: '香蕉', pinyin: '' },
    { text: '大', pinyin: '' }, { text: '小', pinyin: '' }, { text: '多', pinyin: '' },
  ]);
  assert.deepStrictEqual(L.parsePaste('ice cream 冰淇淋\napple\tn. 苹果\ncat', 'en'), [
    { text: 'ice cream', meaning: '冰淇淋' }, { text: 'apple', meaning: 'n. 苹果' }, { text: 'cat', meaning: '' },
  ]);
});

const SAMPLE = __dirname + '/../小学应知应会生字表二版.xlsx';
// 生字表不上传到仓库，没有这个文件时跳过
test('用真实生字表解析', { skip: !require('fs').existsSync(SAMPLE) }, () => {
  const XLSX = require('../app/vendor/xlsx.full.min.js');
  const wb = XLSX.read(require('fs').readFileSync(SAMPLE));
  const rows = XLSX.utils.sheet_to_json(wb.Sheets['高频300字'], { header: 1 });
  const items = L.parseRows(rows, 'cn');
  assert.strictEqual(items.length, 300);
  assert.deepStrictEqual(items[0], { text: '的', pinyin: 'de' });
});
