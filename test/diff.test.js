'use strict';

// Тесты «Сравнения текстов» (index.html):
// 1) страница автономна — нет внешних ресурсов и сетевых запросов;
// 2) ядро (script#core): переводы строк, построчное сравнение (Майерс),
//    опции, пословное сравнение, строки для интерфейса, unified diff.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const HTML_PATH = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');

function loadCore() {
  const m = /<script id="core">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, 'В HTML должен быть <script id="core">');
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(m[1], sandbox, { filename: 'sravnenie-tekstov-core.js' });
  return sandbox.module.exports;
}

const core = loadCore();

// Объекты из vm-песочницы приводим к обычным, чтобы deepEqual не зависел от realm.
const plain = (x) => JSON.parse(JSON.stringify(x));

test('HTML: базовая разметка и русский язык страницы', () => {
  assert.match(html, /^<!DOCTYPE html>/i);
  assert.match(html, /<html lang="ru"/);
  assert.match(html, /<meta charset="utf-8">/);
  assert.match(html, /<meta name="viewport"/);
  assert.match(html, /<title>[^<]+<\/title>/);
  assert.match(html, /<script id="core">/);
  assert.match(html, /data-theme="dark"/);
  assert.match(html, /id="oldText"/);
  assert.match(html, /id="newText"/);
});

test('HTML: автономность — нет внешних ресурсов, ссылок и сетевых запросов', () => {
  assert.doesNotMatch(html, /https?:\/\//i, 'в файле не должно быть внешних URL');
  assert.doesNotMatch(html, /<script[^>]+\bsrc\s*=/i, 'внешний скрипт');
  assert.doesNotMatch(html, /<link[^>]+\bhref\s*=/i, 'внешняя таблица стилей или шрифт');
  assert.doesNotMatch(html, /@import\s/i, '@import');
  assert.doesNotMatch(html, /url\(\s*['"]?https?:\/\//i, 'внешний url()');
  assert.doesNotMatch(html, /\bfetch\s*\(/, 'fetch()');
  assert.doesNotMatch(html, /\bXMLHttpRequest\b/, 'XMLHttpRequest');
  assert.doesNotMatch(html, /sendBeacon\s*\(/, 'sendBeacon()');
  assert.doesNotMatch(html, /<iframe\b/i, 'iframe');
});

test('normalizeText и splitLines: переводы строк и пустые строки', () => {
  assert.equal(core.normalizeText('a\r\nb\rc'), 'a\nb\nc');
  assert.equal(core.normalizeText(null), '');
  assert.deepEqual(plain(core.splitLines('')), []);
  assert.deepEqual(plain(core.splitLines(null)), []);
  assert.deepEqual(plain(core.splitLines('a\nb')), ['a', 'b']);
  assert.deepEqual(plain(core.splitLines('a\r\nb\rc')), ['a', 'b', 'c']);
  assert.deepEqual(plain(core.splitLines('a\nb\n')), ['a', 'b']);
  assert.deepEqual(plain(core.splitLines('a\n\n')), ['a', '']);
  assert.deepEqual(plain(core.splitLines('\n')), ['']);
});

test('Построчное сравнение: совпадающие тексты', () => {
  const r = core.diffLines('один\nдва\nтри', 'один\nдва\nтри');
  assert.equal(r.ops.length, 3);
  assert.ok(r.ops.every((o) => o.type === 'equal'));
  assert.deepEqual(plain(r.stats), {
    oldLines: 3, newLines: 3, added: 0, removed: 0, unchanged: 3, changed: 0, similarity: 100
  });
});

test('Построчное сравнение: вставка, удаление и замена строк с нумерацией', () => {
  const add = core.diffLines('a\nb', 'a\nx\nb');
  assert.deepEqual(plain(add.ops.map((o) => o.type)), ['equal', 'insert', 'equal']);
  assert.deepEqual(plain(add.ops[1]), { type: 'insert', text: 'x', newNo: 2 });
  assert.deepEqual(plain(add.ops[2]), { type: 'equal', text: 'b', oldNo: 2, newNo: 3 });
  assert.equal(add.stats.added, 1);
  assert.equal(add.stats.removed, 0);
  assert.equal(add.stats.unchanged, 2);
  assert.equal(add.stats.similarity, 80);

  const del = core.diffLines('a\nx\nb', 'a\nb');
  assert.deepEqual(plain(del.ops.map((o) => o.type)), ['equal', 'delete', 'equal']);
  assert.deepEqual(plain(del.ops[1]), { type: 'delete', text: 'x', oldNo: 2 });
  assert.equal(del.stats.removed, 1);

  const change = core.diffLines('a\nb\nc', 'a\nB\nc');
  assert.deepEqual(plain(change.ops.map((o) => o.type)), ['equal', 'delete', 'insert', 'equal']);
  assert.deepEqual(plain(change.ops[1]), { type: 'delete', text: 'b', oldNo: 2 });
  assert.deepEqual(plain(change.ops[2]), { type: 'insert', text: 'B', newNo: 2 });
  assert.equal(change.stats.changed, 2);

  const middle = core.diffLines('1\n2\n3\n4', '1\n3\n4\n5');
  assert.deepEqual(plain(middle.ops.map((o) => o.type)), ['equal', 'delete', 'equal', 'equal', 'insert']);
  assert.deepEqual(plain(middle.ops[0]), { type: 'equal', text: '1', oldNo: 1, newNo: 1 });
  assert.deepEqual(plain(middle.ops[1]), { type: 'delete', text: '2', oldNo: 2 });
  assert.deepEqual(plain(middle.ops[2]), { type: 'equal', text: '3', oldNo: 3, newNo: 2 });
  assert.deepEqual(plain(middle.ops[4]), { type: 'insert', text: '5', newNo: 4 });
  assert.deepEqual(plain(middle.stats), {
    oldLines: 4, newLines: 4, added: 1, removed: 1, unchanged: 3, changed: 2, similarity: 75
  });
});

test('Построчное сравнение: пустой текст с одной стороны', () => {
  const onlyNew = core.diffLines('', 'a\nb');
  assert.deepEqual(plain(onlyNew.ops.map((o) => o.type)), ['insert', 'insert']);
  assert.equal(onlyNew.stats.added, 2);
  assert.equal(onlyNew.stats.oldLines, 0);
  assert.equal(onlyNew.stats.newLines, 2);
  assert.equal(onlyNew.stats.similarity, 0);

  const onlyOld = core.diffLines('a\nb', '');
  assert.deepEqual(plain(onlyOld.ops.map((o) => o.type)), ['delete', 'delete']);
  assert.equal(onlyOld.stats.removed, 2);
  assert.equal(onlyOld.stats.similarity, 0);

  const bothEmpty = core.diffLines('', '');
  assert.equal(bothEmpty.ops.length, 0);
  assert.equal(bothEmpty.stats.similarity, 100);
});

test('Опции: регистр и пробелы в конце строк', () => {
  const caseOff = core.diffLines('Привет\nмир', 'привет\nмир', {});
  assert.equal(caseOff.stats.changed, 2);
  const caseOn = core.diffLines('Привет\nмир', 'привет\nмир', { ignoreCase: true });
  assert.equal(caseOn.stats.changed, 0);
  assert.equal(caseOn.stats.similarity, 100);
  assert.equal(caseOn.ops[0].text, 'привет', 'для совпавшей строки показывается новый вариант');

  const spacesOff = core.diffLines('строка  \nмир', 'строка\nмир', {});
  assert.equal(spacesOff.stats.changed, 2);
  const spacesOn = core.diffLines('строка  \nмир', 'строка\nмир', { ignoreTrailingSpaces: true });
  assert.equal(spacesOn.stats.changed, 0);
  const tabsOn = core.diffLines('a\t\nb', 'a\nb', { ignoreTrailingSpaces: true });
  assert.equal(tabsOn.stats.changed, 0);
  // Пробел в середине строки опцией не игнорируется.
  const middleSpace = core.diffLines('a b', 'a  b', { ignoreTrailingSpaces: true });
  assert.equal(middleSpace.stats.changed, 2);
});

test('Пословное сравнение: находит изменённые слова и склеивает соседние токены', () => {
  const ops = core.diffWords('Доставка от 3 000 ₽.', 'Доставка от 5 000 ₽.');
  const joined = (type) => ops.filter((o) => o.type === type).map((o) => o.text).join('');
  assert.equal(joined('equal'), 'Доставка от  000 ₽.');
  assert.equal(joined('delete'), '3');
  assert.equal(joined('insert'), '5');
  assert.ok(ops.every((o) => o.text.length > 0), 'пустых токенов быть не должно');

  assert.deepEqual(plain(core.diffWords('abcdef', 'abcdef')), [{ type: 'equal', text: 'abcdef' }]);
  assert.deepEqual(plain(core.diffWords('', '')), []);

  const merged = core.diffWords('кот пёс', 'кот кот кот');
  const ins = merged.filter((o) => o.type === 'insert').map((o) => o.text).join('');
  assert.ok(ins.indexOf('кот') !== -1);
  assert.ok(merged.every((o, idx) => idx === 0 || merged[idx - 1].type !== o.type), 'соседние операции одного типа склеены');
});

test('buildRows: парные изменённые строки с частями для подсветки слов', () => {
  const r = core.buildRows('Привет\nДоставка от 3 000 ₽.\nПока', 'Привет\nДоставка от 5 000 ₽.\nПока');
  assert.equal(r.rows.length, 3);
  assert.equal(r.rows[0].type, 'equal');
  assert.equal(r.rows[1].type, 'change');
  assert.equal(r.rows[1].oldNo, 2);
  assert.equal(r.rows[1].newNo, 2);
  assert.equal(r.rows[1].oldText, 'Доставка от 3 000 ₽.');
  assert.equal(r.rows[1].newText, 'Доставка от 5 000 ₽.');
  const oldChanged = r.rows[1].oldParts.filter((p) => p.type === 'changed').map((p) => p.text).join('');
  const newChanged = r.rows[1].newParts.filter((p) => p.type === 'changed').map((p) => p.text).join('');
  assert.equal(oldChanged, '3');
  assert.equal(newChanged, '5');
  assert.equal(r.rows[1].oldParts.map((p) => p.text).join(''), 'Доставка от 3 000 ₽.');
  assert.equal(r.rows[1].newParts.map((p) => p.text).join(''), 'Доставка от 5 000 ₽.');
  assert.equal(r.rows[2].type, 'equal');
});

test('buildRows: блоки замены с разным числом строк показываются как удаление и добавление', () => {
  const r = core.buildRows('a\nb\nc', 'a\nx\ny\nz\nc');
  assert.deepEqual(plain(r.rows.map((row) => row.type)), ['equal', 'delete', 'insert', 'insert', 'insert', 'equal']);
  assert.equal(r.rows[1].oldNo, 2);
  assert.equal(r.rows[1].text, 'b');
  assert.equal(r.rows[2].newNo, 2);
  assert.equal(r.rows[2].text, 'x');
  assert.equal(r.rows[3].newNo, 3);
  assert.equal(r.rows[4].newNo, 4);
  assert.equal(r.rows[5].oldNo, 3);
  assert.equal(r.rows[5].newNo, 5);

  const added = core.buildRows('a', 'a\nb');
  assert.deepEqual(plain(added.rows.map((row) => row.type)), ['equal', 'insert']);
  assert.equal(added.rows[1].newNo, 2);
});

test('unifiedDiff: заголовки, контекст и границы блоков', () => {
  assert.equal(core.unifiedDiff('a\nb', 'a\nb'), '');

  const oldText = 'a\nb\nc\nd\ne\nf\ng\nh\ni';
  const newText = 'a\nb\nc\nd\nX\nf\ng\nh\ni';
  assert.equal(
    core.unifiedDiff(oldText, newText),
    '--- было\n+++ стало\n@@ -2,7 +2,7 @@\n b\n c\n d\n-e\n+X\n f\n g\n h\n'
  );

  assert.equal(
    core.unifiedDiff('a\nb', 'a\nX\nb', { context: 0 }),
    '--- было\n+++ стало\n@@ -1,0 +2,1 @@\n+X\n'
  );
  assert.equal(
    core.unifiedDiff('a', 'X\na', { context: 0 }),
    '--- было\n+++ стало\n@@ -0,0 +1,1 @@\n+X\n'
  );
  assert.equal(
    core.unifiedDiff('a\nb', 'a\nb\nc', { context: 0 }),
    '--- было\n+++ стало\n@@ -2,0 +3,1 @@\n+c\n'
  );

  assert.equal(core.unifiedDiff('Hello\nмир', 'hello\nмир', { ignoreCase: true }), '');
});

test('unifiedDiff: два разнесённых изменения дают два блока @@', () => {
  const oldLines = [];
  const newLines = [];
  for (let i = 1; i <= 20; i++) {
    oldLines.push('l' + i);
    newLines.push(i === 2 ? 'L2' : (i === 19 ? 'L19' : 'l' + i));
  }
  const diff = core.unifiedDiff(oldLines.join('\n'), newLines.join('\n'));
  const hunks = diff.match(/^@@ .* @@$/gm) || [];
  assert.equal(hunks.length, 2);
  assert.match(diff, /^-l2$/m);
  assert.match(diff, /^\+L2$/m);
  assert.match(diff, /^-l19$/m);
  assert.match(diff, /^\+L19$/m);
  assert.equal(diff.slice(0, 19), '--- было\n+++ стало\n');
});
