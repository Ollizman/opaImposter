// Paste this into Extensions → Apps Script on the imposter_scores spreadsheet.
// In Project settings, show the appsscript.json manifest and set oauthScopes to only:
// https://www.googleapis.com/auth/spreadsheets.currentonly
// That grants this script the one spreadsheet it is opened from, not every sheet in Drive.
// Deploy → New deployment → Web app.
// Execute as: Me
// Who has access: Anyone
// Copy the URL that ends in /exec into the game.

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

// Tabs named words_yleinen, words_geometria, and so on.
// Column A is the hint. Columns B, C, D, and any further columns on that row are the words.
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
    var start = 0;
    if (values.length) {
      var head = String(values[0][0] || '').trim().toLowerCase();
      if (head === 'hint' || head === 'vihje') start = 1;
    }
    for (var r = start; r < values.length; r++) {
      var hint = String(values[r][0] || '').trim();
      if (!hint) continue;
      var words = [];
      for (var c = 1; c < values[r].length; c++) {
        var word = String(values[r][c] || '').trim();
        if (word) words.push(word);
      }
      if (words.length) categories.push({ hint: hint, words: words });
    }
    if (categories.length) packs.push({ id: name, label: label, categories: categories });
  }
  return { packs: packs };
}

function doPost(e) {
  var body = JSON.parse(e.postData.contents);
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
}

function namedSheet_(name, headers) {
  var sheet = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sheet) return null;
  if (sheet.getLastRow() === 0) sheet.appendRow(headers);
  return sheet;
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
  var at = new Date().toISOString();
  if (kind === 'idea') {
    if (!part || !current || !wanted) return { ok: false };
    var ideas = namedSheet_('improvement', ['at', 'part', 'current', 'wanted']);
    if (!ideas) return { ok: false, error: 'improvement' };
    ideas.appendRow([at, part, current, wanted]);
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
