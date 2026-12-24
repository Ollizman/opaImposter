// Paste this into Extensions → Apps Script on the imposter_scores spreadsheet.
// In Project settings, show the appsscript.json manifest and set oauthScopes to only:
// https://www.googleapis.com/auth/spreadsheets.currentonly
// That grants this script the one spreadsheet it is opened from, not every sheet in Drive.
// Deploy → New deployment → Web app.
// Execute as: Me
// Who has access: Anyone
// Copy the URL that ends in /exec into the game.
// After later edits: Deploy → Manage deployments → pencil → New version → Deploy.
// Saving this file does not change the /exec address until that new version is published.

var SHEET_NAME = 'scores';
var SCORE_HEADERS = ['roundId', 'at', 'result', 'name', 'points', 'packId', 'packEntry', 'playId'];

function sheet_() {
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(SCORE_HEADERS);
  } else if (sheet.getLastColumn() === 5) {
    sheet.getRange(1, 6, 1, 3).setValues([SCORE_HEADERS.slice(5)]);
  } else if (sheet.getLastColumn() === 7) {
    sheet.getRange(1, 8, 1, 1).setValue(SCORE_HEADERS[7]);
  }
  return sheet;
}

function doGet(e) {
  var what = e && e.parameter && e.parameter.what;
  if (what === 'words') return json_(readWords_());
  return json_(readBoard_());
}

// Tabs named words_yleinen, words_maantiede, and so on.
// Row 1: A1 creation time, B1 creator, C1 scoring mode, D1 optional competition opening time,
// E1 hash of the delete token returned once to the phone that created the pack,
// F1 competition play: empty or hint for one round per hint, words for one round per word.
// From row 2, column A is the hint and the following columns are the words.
// A pack that still has the creator in A2, with no words on that row, is read from row 3.
// An older tab that starts with a hint, or with a hint/vihje header, still reads as before.
function readWords_() {
  var sheets = SpreadsheetApp.getActive().getSheets();
  var packs = [];
  var now = Date.now();
  for (var s = 0; s < sheets.length; s++) {
    var name = String(sheets[s].getName() || '');
    if (name.indexOf('words_') !== 0) continue;
    var label = name.substring('words_'.length).replace(/_/g, ' ').trim();
    if (!label) label = name;
    var values = sheets[s].getDataRange().getValues();
    var opensAt = openingTime_(values[0]);
    if (opensAt > now) {
      packs.push({ id: name, label: label, competition: true, opensAt: opensAt, categories: [] });
      continue;
    }
    var categories = [];
    var start = wordStart_(values);
    for (var r = start; r < values.length; r++) {
      var hint = String(values[r][0] || '').trim();
      if (!hint) continue;
      var words = rowWords_(values[r]);
      if (words.length) categories.push({ hint: hint, words: words });
    }
    if (categories.length) {
      packs.push({
        id: name, label: label, competition: isCompetition_(values[0]),
        playWords: playsEveryWord_(values[0]), categories: categories,
      });
    }
  }
  return { packs: packs, packScoring: true, packScheduling: true, packPlay: true, packWordPlay: true, packDiscard: true, serverTime: now };
}

function rowWords_(row) {
  var words = [];
  for (var c = 1; c < row.length; c++) {
    var word = String(row[c] || '').trim();
    if (word) words.push(word);
  }
  return words;
}

function isCreatedAt_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) return true;
  return /^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(String(value || '').trim());
}

function isCompetition_(info) {
  return isCreatedAt_(info[0]) && info[2] === 'competition';
}

function playsEveryWord_(info) {
  return isCompetition_(info) && String(info[5] || '') === 'words';
}

function openingTime_(info) {
  if (!info || !isCompetition_(info) || !info[3]) return 0;
  return new Date(info[3]).getTime();
}

function wordStart_(values) {
  if (!values.length) return 0;
  var head = String(values[0][0] || '').trim().toLowerCase();
  if (head === 'hint' || head === 'vihje') return 1;
  if (isCreatedAt_(values[0][0])) {
    if (values.length > 1 && !rowWords_(values[1]).length) return 2;
    return 1;
  }
  var start = 0;
  if (!rowWords_(values[0]).length) start = 1;
  if (start === 1 && values.length > 1 && !rowWords_(values[1]).length) start = 2;
  return start;
}

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    if (body.resetPack === true) return json_(resetPackScores_(body));
    if (body.discardPlay === true) return json_(discardPlay_(body));
    if (body.deletePack === true) return json_(deleteWordPack_(body));
    if (body.wordPack) return json_(writeWordPack_(body));
    if (body.feedback) return json_(writeFeedback_(body));
    return json_(writeScores_(body));
  } catch (err) {
    var message = err && err.message ? String(err.message) : String(err);
    if (message.length > 180) message = message.slice(0, 180);
    return json_({ ok: false, error: message });
  }
}

function playerKey_(name) {
  return String(name || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function resetPackScores_(body) {
  var packId = body.packId;
  if (typeof packId !== 'string' || (packId !== 'builtin' && !/^words_.+/.test(packId))) {
    return { ok: false };
  }
  var password = PropertiesService.getScriptProperties().getProperty('PACK_RESET_PASSWORD');
  if (!password) return { ok: false, error: 'resetNotConfigured' };
  if (body.password !== password) return { ok: false, error: 'wrongPassword' };

  // Keep the rounds in overall scores and history. Use the score write lock so
  // a new competition entry cannot race the reset of the previous entries.
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = sheet_();
    var values = sheet.getDataRange().getValues();
    var cells = [];
    for (var i = 1; i < values.length; i++) {
      if (values[i][5] === packId && values[i][6] !== 'reset') cells.push('G' + (i + 1));
    }
    if (cells.length) {
      sheet.getRangeList(cells).setValue('reset');
      SpreadsheetApp.flush();
    }
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

// Drop one unfinished play from the pack board. Overall scores and history stay.
function discardPlay_(body) {
  var packId = String(body.packId || '');
  var playId = clipText_(body.playId, 80);
  if (!playId || packId.indexOf('words_') !== 0) return { ok: false };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = sheet_();
    var values = sheet.getDataRange().getValues();
    var cells = [];
    for (var i = 1; i < values.length; i++) {
      if (values[i][5] === packId && String(values[i][7] || '') === playId && values[i][6] === 'competition') {
        cells.push('G' + (i + 1));
      }
    }
    if (cells.length) {
      sheet.getRangeList(cells).setValue('drop');
      SpreadsheetApp.flush();
    }
    return { ok: true, packDiscard: true };
  } finally {
    lock.releaseLock();
  }
}

// Keep every competition round. The pack board uses each name's latest play.
function writeScores_(body) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sheet = sheet_();
    var id = String(body.id || '');
    var scores = Array.isArray(body.scores) ? body.scores : [];
    if (!id || !scores.length) return { ok: false };
    var packId = String(body.packId || '');
    if (packId && packId !== 'builtin' && packId.indexOf('words_') !== 0) return { ok: false };
    var existing = sheet.getDataRange().getValues();
    var duplicate = false;
    for (var i = 1; i < existing.length; i++) {
      if (String(existing[i][0]) === id) duplicate = true;
    }
    if (duplicate) return { ok: true, duplicate: true, skipped: [], packPlay: true };
    var competition = false;
    if (packId && packId !== 'builtin') {
      var pack = SpreadsheetApp.getActive().getSheetByName(packId);
      if (!pack || pack.getName() !== packId) return { ok: false };
      var info = pack.getRange(1, 1, 1, 4).getValues()[0];
      if (openingTime_(info) > Date.now()) return { ok: false, error: 'packLocked' };
      competition = isCompetition_(info);
    }
    var result = body.imposterWon ? 'away' : 'caught';
    var at = body.at || new Date().toISOString();
    var playId = competition ? clipText_(body.playId, 80) : '';
    var rows = scores.map(function (score) {
      var name = String(score.name || '').trim().replace(/\s+/g, ' ');
      var entry = packId ? (competition ? 'competition' : 'regular') : '';
      return [id, at, result, name, Number(score.points) || 0, packId, entry, playId].map(cellText_);
    });
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, SCORE_HEADERS.length).setValues(rows);
    SpreadsheetApp.flush();
    return { ok: true, skipped: [], packPlay: true };
  } finally {
    lock.releaseLock();
  }
}

function findSheet_(name) {
  var ss = SpreadsheetApp.getActive();
  if (!ss) return null;
  var exact = ss.getSheetByName(name);
  if (exact) return exact;
  var want = String(name || '').trim().toLowerCase();
  if (!want) return null;
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var title = String(sheets[i].getName() || '').replace(/\u00a0/g, ' ').trim().toLowerCase();
    if (title === want) return sheets[i];
  }
  return null;
}

function namedSheet_(name, headers) {
  var ss = SpreadsheetApp.getActive();
  var sheet = findSheet_(name);
  if (!sheet && ss) sheet = ss.insertSheet(name);
  if (!sheet) return null;
  if (sheet.getLastRow() === 0) sheet.appendRow(headers);
  return sheet;
}

function ideaHeaders_(sheet) {
  var headers = ['at', 'part', 'current', 'wanted', 'name'];
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    return;
  }
  var row = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
  for (var c = 0; c < headers.length; c++) {
    if (!String(row[c] || '').trim()) sheet.getRange(1, c + 1).setValue(headers[c]);
  }
}

function ideaSheet_() {
  var names = ['improvement', 'improvements', 'kehitysidea', 'kehitysehdotus', 'kehitysideat'];
  var headers = ['at', 'part', 'current', 'wanted', 'name'];
  for (var i = 0; i < names.length; i++) {
    var found = findSheet_(names[i]);
    if (!found) continue;
    ideaHeaders_(found);
    return found;
  }
  return namedSheet_('improvement', headers);
}

function clipText_(value, max) {
  var text = String(value || '').trim().replace(/\s+/g, ' ');
  if (text.length > max) text = text.slice(0, max);
  return text;
}

function wordSheetTitle_(label) {
  var name = String(label || '').replace(/[\[\]*?:/\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (name.toLowerCase().indexOf('words_') === 0) name = name.substring('words_'.length).trim();
  if (name.length > 80) name = name.slice(0, 80).trim();
  if (!name) return '';
  var title = 'words_' + name;
  if (title.length > 99) title = title.slice(0, 99).trim();
  return title.length > 'words_'.length ? title : '';
}

function cellText_(value) {
  return typeof value === 'string' && value.startsWith('=') ? "'" + value : value;
}

function tokenHash_(token) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(token), Utilities.Charset.UTF_8);
  var hex = '';
  for (var i = 0; i < raw.length; i++) {
    var value = raw[i];
    if (value < 0) value += 256;
    var part = value.toString(16);
    hex += part.length === 1 ? '0' + part : part;
  }
  return hex;
}

function markPackScoresReset_(packId) {
  var sheet = sheet_();
  var values = sheet.getDataRange().getValues();
  var cells = [];
  for (var i = 1; i < values.length; i++) {
    if (values[i][5] === packId && values[i][6] !== 'reset') cells.push('G' + (i + 1));
  }
  if (cells.length) sheet.getRangeList(cells).setValue('reset');
}

function deleteWordPack_(body) {
  var packId = body && body.packId;
  var token = body && body.token;
  var password = body && body.password;
  if (typeof packId !== 'string' || packId.indexOf('words_') !== 0) return { ok: false };
  var byToken = typeof token === 'string' && token;
  var byPassword = typeof password === 'string' && password;
  if (!byToken && !byPassword) return { ok: false };
  if (byPassword) {
    var expected = PropertiesService.getScriptProperties().getProperty('PACK_RESET_PASSWORD');
    if (!expected) return { ok: false, error: 'resetNotConfigured' };
    if (password !== expected) return { ok: false, error: 'wrongPassword' };
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var ss = SpreadsheetApp.getActive();
    var sheet = ss && ss.getSheetByName(packId);
    if (!sheet || sheet.getName() !== packId) return { ok: false };
    if (!byPassword) {
      var hash = String(sheet.getRange(1, 5, 1, 1).getValues()[0][0] || '');
      if (!/^[0-9a-f]{64}$/.test(hash) || hash !== tokenHash_(token)) return { ok: false };
    }
    ss.deleteSheet(sheet);
    markPackScoresReset_(packId);
    SpreadsheetApp.flush();
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function padRow_(row, width) {
  var copy = row.map(cellText_);
  while (copy.length < width) copy.push('');
  return copy;
}

function writeWordPack_(body) {
  var title = wordSheetTitle_(body && body.name);
  var creator = clipText_(body && body.creator, 40);
  var opensAt = '';
  if (body.competition === true && body.opensAt) {
    var opening = new Date(body.opensAt);
    if (!(opening.getTime() > Date.now())) return { ok: false, error: 'invalidOpening' };
    opensAt = opening.toISOString();
  }
  var pairs = Array.isArray(body && body.pairs) ? body.pairs : [];
  var rows = [];
  var seen = {};
  var width = 4;
  for (var i = 0; i < pairs.length && rows.length < 40; i++) {
    var hint = clipText_(pairs[i] && pairs[i].hint, 40);
    var list = pairs[i] && pairs[i].words;
    var words = [];
    if (Array.isArray(list)) {
      for (var w = 0; w < list.length && words.length < 5; w++) {
        var extra = clipText_(list[w], 40);
        if (extra) words.push(extra);
      }
    }
    if (!words.length) {
      var single = clipText_(pairs[i] && pairs[i].word, 40);
      if (single) words.push(single);
    }
    if (!hint || !words.length) continue;
    var key = hint.toLowerCase() + '\n' + words.join('\n').toLowerCase();
    if (seen[key]) continue;
    seen[key] = true;
    var row = [hint].concat(words);
    if (row.length > width) width = row.length;
    rows.push(row);
  }
  if (!title || !creator || rows.length < 5) return { ok: false };
  var ss = SpreadsheetApp.getActive();
  if (!ss) return { ok: false, error: 'words' };
  if (findSheet_(title)) return { ok: false, error: 'packExists' };
  var sheet = ss.insertSheet(title);
  var mode = body.competition === true ? 'competition' : 'regular';
  var play = body.competition === true && body.playWords === true ? 'words' : '';
  var deleteToken = Utilities.getUuid();
  if (width < 6) width = 6;
  var grid = [padRow_([new Date().toISOString(), creator, mode, opensAt, tokenHash_(deleteToken), play], width)];
  for (var r = 0; r < rows.length; r++) grid.push(padRow_(rows[r], width));
  sheet.getRange(1, 1, grid.length, width).setValues(grid);
  return { ok: true, id: title, deleteToken: deleteToken };
}

function clipFeedback_(value) {
  var message = String(value || '').trim();
  if (message.length > 500) message = message.slice(0, 500);
  return message;
}

function writeFeedback_(body) {
  var kind = body && body.kind === 'idea' ? 'idea' : 'note';
  var message = clipFeedback_(body && body.text);
  var part = clipFeedback_(body && body.part);
  var current = clipFeedback_(body && body.current);
  var wanted = clipFeedback_(body && body.wanted);
  var sender = clipFeedback_(body && body.name);
  if (sender.length > 40) sender = sender.slice(0, 40);
  var at = new Date().toISOString();
  if (kind === 'idea') {
    if (!sender || !part || !current || !wanted) return { ok: false };
    var ideas = ideaSheet_();
    if (!ideas) return { ok: false, error: 'improvement' };
    ideas.appendRow([at, part, current, wanted, sender]);
    return { ok: true };
  }
  if (!message) return { ok: false };
  var notes = namedSheet_('feedback', ['at', 'message']);
  if (!notes) return { ok: false, error: 'feedback' };
  notes.appendRow([at, message]);
  return { ok: true };
}

function addPoints_(players, name, points) {
  var key = playerKey_(name);
  if (!players[key]) players[key] = { name: name, points: 0 };
  players[key].name = name;
  players[key].points = Math.round((players[key].points + points) * 10) / 10;
  return players[key];
}

function roundTime_(value) {
  if (value instanceof Date) return value.getTime();
  var parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function readBoard_() {
  var values = sheet_().getDataRange().getValues();
  var rounds = Object.create(null);
  var order = [];
  var players = Object.create(null);
  var packBoards = Object.create(null);
  var plays = Object.create(null);
  for (var i = 1; i < values.length; i++) {
    var id = String(values[i][0] || '');
    var name = String(values[i][3] || '');
    if (!id || !name) continue;
    var at = values[i][1];
    if (!rounds[id]) {
      rounds[id] = {
        id: id,
        at: at instanceof Date ? at.toISOString() : String(at),
        imposterWon: String(values[i][2] || '') === 'away',
        scores: [],
      };
      order.push(id);
    }
    var points = Math.round((Number(values[i][4]) || 0) * 10) / 10;
    rounds[id].scores.push({ name: name, points: points });
    addPoints_(players, name, points);
    var packId = values[i][5];
    var entry = values[i][6];
    if (!packId || entry === 'repeat' || entry === 'reset' || entry === 'drop') continue;
    if (entry === 'competition') {
      if (!plays[packId]) plays[packId] = [];
      plays[packId].push({
        key: playerKey_(name),
        name: name,
        points: points,
        playId: String(values[i][7] || '') || ('round:' + id),
        at: roundTime_(at),
        order: i,
        roundId: id,
      });
      continue;
    }
    if (!packBoards[packId]) {
      packBoards[packId] = { competition: false, players: Object.create(null) };
    }
    addPoints_(packBoards[packId].players, name, points);
  }
  Object.keys(plays).forEach(function (packId) {
    var latest = Object.create(null);
    var totals = Object.create(null);
    plays[packId].forEach(function (row) {
      var playKey = row.key + '\n' + row.playId;
      if (!totals[playKey]) totals[playKey] = { name: row.name, points: 0, at: 0, order: 0, roundId: row.roundId };
      var play = totals[playKey];
      play.name = row.name;
      play.points = Math.round((play.points + row.points) * 10) / 10;
      if (row.at > play.at || (row.at === play.at && row.order >= play.order)) {
        play.at = row.at;
        play.order = row.order;
        play.roundId = row.roundId;
      }
      var current = latest[row.key];
      if (!current || play.at > current.at || (play.at === current.at && play.order >= current.order)) {
        latest[row.key] = play;
      }
    });
    var boardPlayers = Object.create(null);
    Object.keys(latest).forEach(function (key) {
      var play = latest[key];
      boardPlayers[key] = {
        name: play.name,
        points: play.points,
        groupSize: rounds[play.roundId] ? rounds[play.roundId].scores.length : 0,
      };
    });
    packBoards[packId] = { competition: true, players: boardPlayers };
  });
  return {
    players: players,
    packBoards: packBoards,
    canResetPack: true,
    history: order.map(function (roundId) { return rounds[roundId]; }).reverse().slice(0, 30),
  };
}

function json_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
