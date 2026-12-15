'use strict';

// Phone-side link to the imposter_scores spreadsheet.
// The matching Apps Script lives in imposter_scores.gs.

(function (root) {
  var BOARD_KEY = 'opa-imposter-board';
  var SHEET_URL = 'https://script.google.com/macros/s/AKfycbzV9LNb8e1xu_MRsmT6UptUILInpxa05NTSB83K3MQDNjFJt__yEaszFe1QGN-ULC0G/exec';

  function roundTenths(value) {
    var n = Math.round(Number(value) * 10) / 10;
    return Number.isFinite(n) ? n : 0;
  }

  function scoreKey(name) {
    return String(name || '').trim().toLocaleLowerCase();
  }

  function url() {
    return SHEET_URL;
  }

  function emptyBoard() {
    return { players: {}, history: [] };
  }

  function loadLocal() {
    try {
      var data = JSON.parse(localStorage.getItem(BOARD_KEY));
      var players = {};
      if (data && data.players && typeof data.players === 'object') {
        Object.keys(data.players).forEach(function (key) {
          var item = data.players[key];
          if (!item || typeof item.name !== 'string') return;
          players[key] = { name: item.name, points: roundTenths(item.points) };
        });
      }
      var history = Array.isArray(data && data.history)
        ? data.history.filter(function (item) { return item && typeof item.id === 'string'; }).slice(0, 30)
        : [];
      return { players: players, history: history };
    } catch (err) {
      return emptyBoard();
    }
  }

  function saveLocal(board) {
    try {
      localStorage.setItem(BOARD_KEY, JSON.stringify(board));
    } catch (err) {
      // The session score still shows if history cannot be stored.
    }
  }

  function clearLocal() {
    try {
      localStorage.removeItem(BOARD_KEY);
    } catch (err) {
      // Leave the saved board in place if the browser blocks removal.
    }
  }

  function rememberLocal(round) {
    var board = loadLocal();
    if (board.history.some(function (item) { return item.id === round.id; })) return;
    (round.scores || []).forEach(function (score) {
      var key = scoreKey(score.name);
      var existing = board.players[key] || { name: score.name, points: 0 };
      existing.name = score.name;
      existing.points = roundTenths(existing.points + score.points);
      board.players[key] = existing;
    });
    board.history.unshift({
      id: round.id,
      at: round.at,
      imposterWon: Boolean(round.imposterWon),
      scores: round.scores || [],
    });
    board.history = board.history.slice(0, 30);
    saveLocal(board);
  }

  function normalize(data) {
    var board = emptyBoard();
    if (!data || typeof data !== 'object') return board;
    if (data.players && typeof data.players === 'object') {
      Object.keys(data.players).forEach(function (key) {
        var item = data.players[key];
        if (!item || typeof item.name !== 'string') return;
        board.players[scoreKey(item.name)] = { name: item.name, points: roundTenths(item.points) };
      });
    }
    if (Array.isArray(data.history)) {
      board.history = data.history.filter(function (item) {
        return item && typeof item.id === 'string';
      }).slice(0, 30);
    }
    return board;
  }

  function send(payload) {
    var current = url();
    if (!current) return Promise.resolve();
    return fetch(current, {
      method: 'POST',
      body: JSON.stringify(payload),
    }).then(function (response) {
      return response.text().then(function (text) {
        try {
          return JSON.parse(text);
        } catch (err) {
          var failure = new Error('sheet');
          var detail = String(text || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          failure.detail = detail.length > 180 ? detail.slice(0, 180) : detail;
          throw failure;
        }
      });
    });
  }

  function sendWordPack(pack) {
    return send({
      wordPack: true,
      name: pack && pack.name,
      creator: pack && pack.creator,
      pairs: pack && pack.pairs,
    });
  }

  function sendFeedback(note) {
    return send({
      feedback: true,
      kind: note && note.kind,
      text: note && note.text,
      name: note && note.name,
      part: note && note.part,
      current: note && note.current,
      wanted: note && note.wanted,
    });
  }

  function read() {
    var current = url();
    if (!current) return Promise.reject(new Error('no sheet'));
    return fetch(current).then(function (response) {
      return response.json();
    }).then(normalize);
  }

  function cleanPacks(data) {
    var packs = [];
    var list = data && data.packs;
    if (!Array.isArray(list)) return packs;
    list.forEach(function (item) {
      if (!item || typeof item.id !== 'string' || typeof item.label !== 'string') return;
      if (!Array.isArray(item.categories)) return;
      var categories = [];
      item.categories.forEach(function (group) {
        if (!group || typeof group.hint !== 'string' || !Array.isArray(group.words)) return;
        var words = group.words.map(function (word) { return String(word).trim(); }).filter(Boolean);
        if (words.length) categories.push({ hint: String(group.hint).trim(), words: words });
      });
      if (categories.length) packs.push({ id: item.id, label: item.label, categories: categories });
    });
    return packs;
  }

  function readWords() {
    var current = url();
    if (!current) return Promise.reject(new Error('no sheet'));
    var joiner = current.indexOf('?') === -1 ? '?' : '&';
    return fetch(current + joiner + 'what=words').then(function (response) {
      return response.json();
    }).then(cleanPacks);
  }

  root.ImposterSheet = {
    url: url,
    loadLocal: loadLocal,
    clearLocal: clearLocal,
    rememberLocal: rememberLocal,
    send: send,
    sendFeedback: sendFeedback,
    sendWordPack: sendWordPack,
    read: read,
    readWords: readWords,
  };
})(window);
