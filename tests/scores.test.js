const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const crypto = require('node:crypto');
const source = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

// Run the phone and Apps Script against the same in-memory spreadsheet. No network.
function game(resetPassword, clock = Date) {
  const sheets = new Map();
  function insertSheet(name, rows = []) {
    const sheet = {
      getName: () => name,
      getLastColumn: () => rows[0].length,
      getLastRow: () => rows.length,
      getDataRange: () => ({ getValues: () => rows }),
      appendRow: (row) => rows.push(row),
      getRangeList: cells => ({
        setValue(value) {
          assert.ok(locked);
          for (const cell of cells) {
            assert.match(cell, /^G\d+$/);
            rows[Number(cell.slice(1)) - 1][6] = value;
          }
        },
      }),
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
  const book = {
    insertSheet,
    deleteSheet: sheet => sheets.delete(sheet.getName()),
    getSheets: () => [...sheets.values()],
    getSheetByName: name => sheets.get(name),
  };
  let locked = false;
  const server = {
    Date: clock,
    PropertiesService: { getScriptProperties: () => ({
      getProperty: key => key === 'PACK_RESET_PASSWORD' ? resetPassword : null,
    }) },
    SpreadsheetApp: { getActive: () => book, flush: () => assert.ok(locked) },
    LockService: { getScriptLock: () => ({
      waitLock() { assert.equal(locked, false); locked = true; },
      releaseLock() { locked = false; },
    }) },
    ContentService: { MimeType: {}, createTextOutput: text => ({ setMimeType: () => text }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
      getUuid: () => crypto.randomUUID(),
      computeDigest: (algorithm, value) => [...crypto.createHash('sha256').update(String(value), 'utf8').digest()]
        .map(byte => byte > 127 ? byte - 256 : byte),
    },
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
  return {
    ...phone.window.ImposterSheet,
    rawWords: () => server.doGet({ parameter: { what: 'words' } }),
  };
}

test('scheduled competition hides words and rejects scores until the exact server opening time', async () => {
  const opensAt = '2026-12-24T18:00:00+02:00';
  let now = Date.parse(opensAt) - 60000;
  const api = game(null, class extends Date { static now() { return now; } });
  await api.readWords();
  const pack = {
    name: 'Jouluaatto', creator: 'Test', competition: true, opensAt,
    pairs: Array.from({ length: 5 }, (_, n) => ({ hint: 'Secret hint ' + n, words: ['Secret word ' + n] })),
  };
  for (const time of ['invalid', new Date(now).toISOString(), new Date(now - 1).toISOString()]) {
    assert.equal((await api.sendWordPack({ ...pack, opensAt: time })).error, 'invalidOpening');
  }
  const { id: packId } = await api.sendWordPack(pack);
  const getPack = async () => (await api.readWords()).find(p => p.id === packId);
  const locked = await getPack();
  assert.equal(locked.label, 'Jouluaatto');
  assert.equal(locked.opensAt, Date.parse(opensAt));
  assert.equal(locked.opensIn, 60000);
  assert.equal(locked.categories.length, 0);
  assert.doesNotMatch(api.rawWords(), /Secret/);

  const round = { id: 'test', packId, at: opensAt, scores: [{ name: 'A', points: 2 }] };
  now = Date.parse(opensAt) - 1;
  assert.equal((await api.send(round)).error, 'packLocked');
  assert.equal((await api.read()).players.a, undefined);
  now++;
  const open = await getPack();
  assert.equal(open.opensAt, undefined);
  assert.equal(open.categories[0].words[0], 'Secret word 0');
  assert.equal((await api.send(round)).skipped.length, 0);
  assert.equal((await api.read()).packBoards[packId].players[0].points, 2);
});

test('a competition can store play of every word and read that length back', async () => {
  const api = game();
  await api.readWords();
  const { id: packId } = await api.sendWordPack({
    name: 'Sanat', creator: 'Test', competition: true, playWords: true,
    pairs: Array.from({ length: 5 }, (_, n) => ({ hint: 'Hint ' + n, words: ['Word ' + n, 'Extra ' + n] })),
  });
  const pack = (await api.readWords()).find(item => item.id === packId);
  assert.equal(pack.competition, true);
  assert.equal(pack.playWords, true);
  assert.equal(pack.categories.length, 5);
  assert.equal(pack.categories[0].words.length, 2);
  const plain = await api.sendWordPack({
    name: 'Vihjeet', creator: 'Test', competition: true,
    pairs: Array.from({ length: 5 }, (_, n) => ({ hint: 'Once ' + n, words: ['Only ' + n] })),
  });
  assert.equal((await api.readWords()).find(item => item.id === plain.id).playWords, false);
});

test('a deployment without word-play support cannot publish a competition that plays every word', async () => {
  const phone = { window: {}, fetch: async (url, opts) => {
    assert.equal(opts, undefined);
    return { json: () => ({ packs: [], packScoring: true, packScheduling: true }) };
  } };
  vm.runInNewContext(source('sheet.js'), phone);
  const result = await phone.window.ImposterSheet.sendWordPack({ competition: true, playWords: true });
  assert.equal(result.error, 'updateScoreScript');
});

test('a deployment without scheduling support cannot publish a timed competition early', async () => {
  const phone = { window: {}, fetch: async (url, opts) => {
    assert.equal(opts, undefined);
    return { json: () => ({ packs: [], packScoring: true }) };
  } };
  vm.runInNewContext(source('sheet.js'), phone);
  const api = phone.window.ImposterSheet;
  await api.readWords();
  const result = await api.sendWordPack({ competition: true, opensAt: '2030-12-24T16:00:00Z' });
  assert.equal(result.error, 'updateScoreScript');
});

test('discarding an unfinished competition play restores each name’s previous score', async () => {
  const api = game();
  await api.readWords();
  const { id: packId } = await api.sendWordPack({
    name: 'Kesken', creator: 'Test', competition: true,
    pairs: Array.from({ length: 5 }, (_, n) => ({ hint: 'Hint ' + n, words: ['Word ' + n] })),
  });
  await api.send({ id: 'old', packId, playId: 'play-1', scores: [{ name: 'A', points: 2 }, { name: 'B', points: 1 }] });
  await api.send({ id: 'new', packId, playId: 'play-2', scores: [{ name: 'A', points: 4 }, { name: 'B', points: 0 }] });
  assert.equal((await api.read()).packBoards[packId].players.find(player => player.name === 'A').points, 4);
  const discarded = await api.send({ discardPlay: true, packId, playId: 'play-2' });
  assert.equal(discarded.packDiscard, true);
  const board = await api.read();
  assert.equal(board.packBoards[packId].players.find(player => player.name === 'A').points, 2);
  assert.equal(board.packBoards[packId].players.find(player => player.name === 'B').points, 1);
  assert.equal(board.players.a.points, 6);
});

test('a competition keeps each name’s latest play and adds that play’s rounds', async () => {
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
  const first = { id: 'a', packId, playId: 'play-1', at: '2026-12-23T10:00:00Z', scores: [{ name: 'Olli', points: 0 }, { name: 'A', points: 1 }, { name: 'B', points: 1 }] };
  const next = { id: 'b', packId, playId: 'play-1', at: '2026-12-23T10:10:00Z', scores: [{ name: ' OLLI ', points: 2 }, { name: 'C', points: 1 }, { name: 'D', points: 0 }] };
  const replay = { id: 'c', packId, playId: 'play-2', at: '2026-12-23T11:00:00Z', scores: [{ name: 'Olli', points: 1.5 }, { name: 'A', points: 0 }] };
  assert.equal((await api.send(first)).packPlay, true);
  assert.deepEqual(Array.from((await api.send(next)).skipped), []);
  assert.ok((await api.send(next)).duplicate);
  let board = await api.read();
  let players = board.packBoards[packId].players;
  assert.equal(players.length, 5);
  assert.equal(players.find(p => p.name === ' OLLI '.trim()).points, 2);
  assert.equal(players.find(p => p.name === 'C').groupSize, 3);
  assert.equal(board.players.olli.points, 5);
  assert.ok((await api.send(replay)).ok);
  board = await api.read();
  players = board.packBoards[packId].players;
  assert.equal(players.find(p => p.name === 'Olli').points, 1.5);
  assert.equal(players.find(p => p.name === 'Olli').groupSize, 2);
  assert.equal(players.find(p => p.name === 'B').points, 1);
  assert.equal(players.find(p => p.name === 'C').points, 1);
  assert.equal(board.players.olli.points, 6.5);
  assert.equal(board.history.length, 4);
  assert.equal((await api.send({ clear: true })).ok, false);
  assert.deepEqual(await api.read(), board);
});

test('pack reset requires a configured password and a specific pack', async () => {
  for (const password of [null, '', 'test-password']) {
    const api = game(password);
    const packId = 'words_Winter';
    await api.send({ id: 'winter', packId, scores: [{ name: 'A', points: 1 }] });
    const before = await api.read();
    for (const payload of [{ packId }, { packId, password: 'wrong' }, { password }, { packId: '', password }]) {
      assert.equal((await api.send({ resetPack: true, ...payload })).ok, false);
    }
    assert.deepEqual(await api.read(), before);
  }
});

test('reset only affects one pack and allows a new first competition score', async () => {
  const password = 'test-password';
  const api = game(password);
  await api.readWords();
  const { id: packId } = await api.sendWordPack({
    name: 'Joulu', creator: 'Test', competition: true,
    pairs: Array.from({ length: 5 }, (_, n) => ({ hint: 'Hint ' + n, words: ['Word ' + n] })),
  });
  const round = { id: 'first', packId, scores: [{ name: 'A', points: 1 }] };
  await api.send(round);
  await api.send({ ...round, id: 'other', packId: 'words_Winter' });
  await api.send({ ...round, id: 'repeat' });
  const before = await api.read();
  assert.equal(before.canResetPack, true);
  assert.ok((await api.send({ resetPack: true, packId, password })).ok);
  const after = await api.read();
  assert.deepEqual(after.players, before.players);
  assert.deepEqual(after.history, before.history);
  assert.deepEqual(after.packBoards.words_Winter, before.packBoards.words_Winter);
  assert.equal(after.packBoards[packId], undefined);
  assert.ok((await api.send(round)).duplicate);
  const fresh = await api.send({ id: 'new', packId, scores: [{ name: 'A', points: 2 }] });
  assert.equal(fresh.skipped.length, 0);
  assert.equal((await api.read()).packBoards[packId].players[0].points, 2);
  assert.ok((await api.send({ resetPack: true, packId: 'words_Winter', password })).ok);
  assert.equal((await api.read()).packBoards.words_Winter, undefined);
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

test('only the creating phone can delete its pack, and overall scores stay', async () => {
  const api = game();
  const created = await api.sendWordPack({
    name: 'Synttärit', creator: 'Test',
    pairs: Array.from({ length: 5 }, (_, n) => ({ hint: 'Hint ' + n, words: ['Word ' + n] })),
  });
  assert.equal(typeof created.deleteToken, 'string');
  const listed = JSON.parse(api.rawWords());
  assert.equal(JSON.stringify(listed).includes(created.deleteToken), false);
  assert.equal((await api.readWords()).some(pack => pack.id === created.id), true);
  await api.send({ id: 'party', packId: created.id, scores: [{ name: 'A', points: 1.5 }] });
  const before = await api.read();
  assert.equal((await api.deleteWordPack(created.id, { token: 'wrong-token' })).ok, false);
  assert.equal((await api.deleteWordPack('words_Winter', { token: created.deleteToken })).ok, false);
  assert.equal((await api.readWords()).some(pack => pack.id === created.id), true);
  assert.ok((await api.deleteWordPack(created.id, { token: created.deleteToken })).ok);
  assert.equal((await api.readWords()).some(pack => pack.id === created.id), false);
  const after = await api.read();
  assert.deepEqual(after.players, before.players);
  assert.deepEqual(after.history, before.history);
  assert.equal(after.packBoards[created.id], undefined);
});

test('the pack reset password can delete a pack the phone did not create', async () => {
  const password = 'test-password';
  const api = game(password);
  await api.send({ id: 'winter', packId: 'words_Winter', scores: [{ name: 'A', points: 1 }] });
  const before = await api.read();
  assert.equal((await api.deleteWordPack('words_Winter', { password: 'wrong' })).error, 'wrongPassword');
  assert.equal((await api.deleteWordPack('words_Winter', {})).ok, false);
  assert.equal((await api.readWords()).some(pack => pack.id === 'words_Winter'), true);
  assert.ok((await api.deleteWordPack('words_Winter', { password })).ok);
  assert.equal((await api.readWords()).some(pack => pack.id === 'words_Winter'), false);
  const after = await api.read();
  assert.deepEqual(after.players, before.players);
  assert.deepEqual(after.history, before.history);
  assert.equal(after.packBoards.words_Winter, undefined);
  const bare = game(null);
  assert.equal((await bare.deleteWordPack('words_Winter', { password })).error, 'resetNotConfigured');
  assert.equal((await bare.readWords()).some(pack => pack.id === 'words_Winter'), true);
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
