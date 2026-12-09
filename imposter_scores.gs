// Paste this into Extensions → Apps Script on the imposter_scores spreadsheet.
// Deploy → New deployment → Web app.
// Execute as: Me
// Who has access: Anyone
// Copy the URL that ends in /exec into the game's Leaderboard screen.

var SHEET_NAME = 'Scores';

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

function doGet() {
  return json_(readBoard_());
}

function doPost(e) {
  var body = JSON.parse(e.postData.contents);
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
