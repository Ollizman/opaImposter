const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

// Run the phone and Apps Script against the same in-memory spreadsheet. No network.
function game() {
  const sheets = new Map();
  function insertSheet(name, rows = []) {
    const sheet = {
      getName: () => name,
      getLastColumn: () => rows[0].length,
      getLastRow: () => rows.length,
      getDataRange: () => ({ getValues: () => rows }),
      appendRow: (row) => rows.push(row),
      getRange: (r, c, height, width) => ({
        getValues: () => rows.slice(r - 1, r - 1 + height).map(row => row.slice(c - 1, c - 1 + width)),
        setValues(grid) {
          assert.equal(grid.length, height);
          grid.forEach((row, i) => {
            assert.equal(row.length, width);
            const target = rows[r - 1 + i] ||= [];
            row.forEach((cell, j) => { target[c - 1 + j] = cell; });
          });
        },
        clearContent() { assert.equal(width, 7); rows.splice(r - 1, height); },
      }),
    };
    sheets.set(name, sheet);
    return sheet;
  }
  insertSheet('scores', [
    ['roundId', 'at', 'result', 'name', 'points'],
    ['legacy', '2026-11-30', 'away', 'Olli', 3],
  ]);
  insertSheet('words_Winter', [['Snow', 'Ice', 'Ski']]);
  const book = { insertSheet, getSheets: () => [...sheets.values()], getSheetByName: name => sheets.get(name) };
  let locked = false;
  const server = {
    SpreadsheetApp: { getActive: () => book, flush: () => assert.ok(locked) },
    LockService: { getScriptLock: () => ({
      waitLock() { assert.equal(locked, false); locked = true; },
      releaseLock() { locked = false; },
    }) },
    ContentService: { MimeType: {}, createTextOutput: text => ({ setMimeType: () => text }) },
  };
  vm.runInNewContext(source('imposter_scores.gs'), server);
  const phone = {
    window: {},
    async fetch(url, request) {
      const text = request
        ? server.doPost({ postData: { contents: request.body } })
        : server.doGet({ parameter: { what: new URL(url).searchParams.get('what') } });
      assert.equal(locked, false);
      return { text: () => Promise.resolve(text), json: () => JSON.parse(text) };
    },
  };
  vm.runInNewContext(source('sheet.js'), phone);
  return phone.window.ImposterSheet;
}

test('only the first score per name enters a competition; all rounds count overall', async () => {
  const api = game();
  const pack = {
    name: 'Joulu', creator: 'Tonttu', competition: true,
    pairs: Array.from({ length: 5 }, (_, n) => ({ hint: 'Hint ' + n, words: ['Word ' + n] })),
  };
  assert.equal((await api.readWords())[0].competition, false);
  const { id: packId } = await api.sendWordPack(pack);
  const created = (await api.readWords()).find(item => item.id === packId);
  assert.equal(created.competition, true);
  assert.equal(created.categories.length, 5);
  const first = { id: 'a', packId, scores: [{ name: 'Olli', points: 0 }, { name: 'A', points: 1 }, { name: 'B', points: 1 }] };
  const next = { id: 'b', packId, scores: [{ name: ' OLLI ', points: 2 }, { name: 'C', points: 1 }, { name: 'D', points: 0 }] };
  assert.ok((await api.send(first)).ok);
  assert.deepEqual(Array.from((await api.send(next)).skipped), ['OLLI']);
  assert.ok((await api.send(next)).duplicate);
  const board = await api.read();
  const players = board.packBoards[packId].players;
  assert.equal(players.length, 5);
  assert.equal(players.find(p => p.name === 'Olli').points, 0);
  assert.equal(players.find(p => p.name === 'C').groupSize, 3);
  assert.equal(board.players.olli.points, 5);
  assert.equal(board.history.length, 3);
  await api.send({ clear: true });
  assert.equal(Object.keys((await api.read()).packBoards).length, 0);
});

test('a legacy pack adds all rounds independently of the 30-round history limit', async () => {
  const api = game();
  for (let i = 0; i < 32; i++) {
    await api.send({ id: String(i), packId: 'words_Winter', scores: [{ name: 'Olli', points: 0.5 }] });
  }
  const board = await api.read();
  assert.equal(board.packBoards.words_Winter.players[0].points, 16);
  assert.equal(board.players.olli.points, 19);
  assert.equal(board.history.length, 30);
});

test('an older deployment cannot silently create an ordinary pack for a competition', async () => {
  const phone = { window: {}, fetch: async (url, opts) => {
    assert.equal(opts, undefined);
    return { json: () => ({ packs: [] }) };
  } };
  vm.runInNewContext(source('sheet.js'), phone);
  const api = phone.window.ImposterSheet;
  await api.readWords();
  assert.equal((await api.sendWordPack({ competition: true })).error, 'updateScoreScript');
});
