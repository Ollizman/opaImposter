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

function sheet_() {
  var ss = SpreadsheetApp.getActive();
  var sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['roundId', 'at', 'result', 'name', 'points']);
  }
  return sheet;
}

function doGet(e) {
  var what = e && e.parameter && e.parameter.what;
  if (what === 'words') return json_(readWords_());
  return json_(readBoard_());
}

// Tabs named words_yleinen, words_maantiede, and so on.
// Row 1 is info: A1 is the creation time and B1 is the creator.
// From row 2, column A is the hint and the following columns are the words.
// A pack that still has the creator in A2, with no words on that row, is read from row 3.
// An older tab that starts with a hint, or with a hint/vihje header, still reads as before.
function readWords_() {
  var sheets = SpreadsheetApp.getActive().getSheets();
  var packs = [];
  for (var s = 0; s < sheets.length; s++) {
    var name = String(sheets[s].getName() || '');
    if (name.indexOf('words_') !== 0) continue;
    var label = name.substring('words_'.length).replace(/_/g, ' ').trim();
    if (!label) label = name;
    var values = sheets[s].getDataRange().getValues();
    var categories = [];
    var start = wordStart_(values);
    for (var r = start; r < values.length; r++) {
      var hint = String(values[r][0] || '').trim();
      if (!hint) continue;
      var words = rowWords_(values[r]);
      if (words.length) categories.push({ hint: hint, words: words });
    }
    if (categories.length) packs.push({ id: name, label: label, categories: categories });
  }
  return { packs: packs };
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
    if (body.wordPack) return json_(writeWordPack_(body));
    if (body.feedback) return json_(writeFeedback_(body));
    if (body.clear) {
      var clearing = sheet_();
      if (clearing.getLastRow() > 1) {
        clearing.getRange(2, 1, clearing.getLastRow() - 1, 5).clearContent();
      }
      return json_({ ok: true });
    }
    var id = String(body.id || '');
    if (!id) return json_({ ok: false });
    var existing = sheet_().getDataRange().getValues();
    for (var i = 1; i < existing.length; i++) {
      if (String(existing[i][0]) === id) return json_({ ok: true, duplicate: true });
    }
    var result = body.imposterWon ? 'away' : 'caught';
    var at = body.at || new Date().toISOString();
    var scores = Array.isArray(body.scores) ? body.scores : [];
    scores.forEach(function (score) {
      sheet_().appendRow([id, at, result, String(score.name || ''), Number(score.points) || 0]);
    });
    return json_({ ok: true });
  } catch (err) {
    var message = err && err.message ? String(err.message) : String(err);
    if (message.length > 180) message = message.slice(0, 180);
    return json_({ ok: false, error: message });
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

function padRow_(row, width) {
  var copy = row.slice();
  while (copy.length < width) copy.push('');
  return copy;
}

function writeWordPack_(body) {
  var title = wordSheetTitle_(body && body.name);
  var creator = clipText_(body && body.creator, 40);
  var pairs = Array.isArray(body && body.pairs) ? body.pairs : [];
  var rows = [];
  var seen = {};
  var width = 2;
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
  var grid = [padRow_([new Date().toISOString(), creator], width)];
  for (var r = 0; r < rows.length; r++) grid.push(padRow_(rows[r], width));
  sheet.getRange(1, 1, grid.length, width).setValues(grid);
  return { ok: true, id: title };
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

function readBoard_() {
  var values = sheet_().getDataRange().getValues();
  var rounds = {};
  var order = [];
  var players = {};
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
    var key = name.toLowerCase();
    if (!players[key]) players[key] = { name: name, points: 0 };
    players[key].name = name;
    players[key].points = Math.round((players[key].points + points) * 10) / 10;
  }
  return {
    players: players,
    history: order.map(function (roundId) { return rounds[roundId]; }).reverse().slice(0, 30),
  };
}

function json_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}
