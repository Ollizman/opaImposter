'use strict';

const ImposterLogic = window.ImposterLogic;
const ImposterSheet = window.ImposterSheet;
const STORAGE_KEY = 'opa-imposter-v2';
const USED_WORDS_KEY = 'opa-imposter-used-words';
const MAX_PLAYERS = 10;
const ROUND_ORDER = 'random';
const HINT_AUDIENCE = 'imposter';
const PLAYING = new Set(['pass-card', 'tally', 'tally-tie', 'result']);
const RULES = [
  'Add everyone in the order they are sitting.',
  'Pass the phone. Each person looks only at their own card.',
  'One person is the imposter and sees a hint instead of the word.',
  'Give one short clue each, out loud. Then vote in the same order.',
];

let state = blank();
let acting = false;
let paintedPhase = null;
let boardRequest = 0;
let wordsRequest = 0;

function blank(players = [], nextId = 1) {
  return {
    phase: 'setup',
    players: players,
    nextId: nextId,
    imposterId: null,
    word: null,
    hint: null,
    lastKey: null,
    cardIndex: 0,
    speakingOrder: [],
    counts: [],
    tiebreakIds: null,
    tieCounts: [],
    ballots: [],
    tieBallots: [],
    confirm: null,
    draft: '',
    formError: '',
    sessionScores: {},
    roundPoints: {},
    roundAwarded: false,
    roundId: null,
    wordPackId: null,
    playedRound: false,
    orderTouched: false,
  };
}

function h(tag, props, ...kids) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (key === 'disabled') {
        node.disabled = Boolean(value);
        continue;
      }
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key.startsWith('on') && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

function screen(className, ...nodes) {
  return h('main', { class: 'screen ' + className }, nodes);
}

function mount(node) {
  const phaseChanged = paintedPhase !== state.phase;
  paintedPhase = state.phase;
  if (phaseChanged) node.classList.add('is-entering');
  document.getElementById('app').replaceChildren(node);
  if (phaseChanged) window.scrollTo(0, 0);
  const input = node.querySelector('input.name-field');
  if (!input) return;
  input.focus();
  if (state.formError) input.select();
}

function act(fn) {
  return function () {
    if (acting) return;
    acting = true;
    try {
      fn();
    } finally {
      acting = false;
    }
  };
}

function nameOf(id) {
  const player = state.players.find((item) => item.id === id);
  return player ? player.name : 'Player';
}

function seatOf(id) {
  return state.players.findIndex((player) => player.id === id);
}

function joinNames(ids) {
  const names = ids.map(nameOf);
  if (names.length < 2) return names[0] || '';
  if (names.length === 2) return names[0] + ' and ' + names[1];
  return names.slice(0, -1).join(', ') + ', and ' + names[names.length - 1];
}

function requirePlayer() {
  const player = state.players[state.cardIndex];
  if (!player) throw new Error('player');
  return player;
}

function playerIds() {
  return state.players.map((player) => player.id);
}

function scoreKey(name) {
  return String(name || '').trim().toLocaleLowerCase();
}

function roundTenths(value) {
  const n = Math.round(Number(value) * 10) / 10;
  return Number.isFinite(n) ? n : 0;
}

function formatPoints(value) {
  return roundTenths(value).toFixed(1);
}

function cleanScoreMap(value) {
  const scores = {};
  if (!value || typeof value !== 'object') return scores;
  Object.keys(value).forEach((key) => {
    const points = roundTenths(value[key]);
    if (points > 0) scores[key] = points;
  });
  return scores;
}

function sessionScore(name) {
  return state.sessionScores[scoreKey(name)] || 0;
}

function pointsLabel(name) {
  return h('span', { class: 'pts', title: 'Session total' }, formatPoints(sessionScore(name)));
}

function countsFromIds(candidateIds, ballots) {
  return candidateIds.map((id) => ballots.filter((target) => target === id).length);
}

function countsFromPlayers(ballots) {
  return countsFromIds(playerIds(), ballots || []);
}

function validBallot(voterIds, ballots, allowedIds, partial) {
  if (!Array.isArray(ballots)) throw new Error('votes');
  if (partial ? ballots.length >= voterIds.length : ballots.length !== voterIds.length) throw new Error('votes');
  ballots.forEach((target) => {
    if (!allowedIds.includes(target)) throw new Error('votes');
  });
}

function idKey(list) {
  return list.map(Number).sort((left, right) => left - right).join(',');
}

function sameMembers(order, ids) {
  if (!Array.isArray(order) || order.length !== ids.length) return false;
  const seen = new Set(order);
  return seen.size === ids.length && ids.every((id) => seen.has(id));
}

function snapshot() {
  const phase = state.phase === 'feedback'
    ? (state.feedbackReturn === 'result' ? 'result' : 'setup')
    : ImposterLogic.publicPhase(state.phase);
  const playing = phase !== 'setup';
  return {
    phase: phase,
    players: state.players,
    nextId: state.nextId,
    imposterId: playing ? state.imposterId : null,
    word: playing ? state.word : null,
    hint: playing ? state.hint : null,
    cardIndex: playing ? state.cardIndex : 0,
    speakingOrder: playing ? state.speakingOrder : [],
    counts: playing ? countsFromPlayers(state.ballots) : [],
    tiebreakIds: playing ? state.tiebreakIds : null,
    tieCounts: playing && state.tiebreakIds ? countsFromIds(state.tiebreakIds, state.tieBallots) : [],
    ballots: playing ? state.ballots : [],
    tieBallots: playing ? state.tieBallots : [],
    sessionScores: state.sessionScores,
    roundPoints: playing ? state.roundPoints : {},
    roundAwarded: playing ? state.roundAwarded : false,
    roundId: playing ? state.roundId : null,
    wordPackId: state.wordPackId || null,
    playedRound: Boolean(state.playedRound),
    orderTouched: Boolean(state.orderTouched),
  };
}

function save() {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot()));
  } catch (err) {
    // The round still runs if the browser blocks storage.
  }
}

function loadRaw() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : null;
  } catch (err) {
    return null;
  }
}

function normalizePlayers(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const players = [];
  for (const item of list) {
    if (!item || !Number.isInteger(item.id) || seen.has(item.id)) continue;
    if (typeof item.name !== 'string') continue;
    const name = item.name.trim().replace(/\s+/g, ' ').slice(0, 20);
    if (!name) continue;
    seen.add(item.id);
    players.push({ id: item.id, name: name });
    if (players.length === MAX_PLAYERS) break;
  }
  return players;
}

function nextPlayerId(players, saved) {
  const maxId = players.reduce((max, player) => Math.max(max, player.id), 0);
  const candidate = Number.isInteger(saved) ? saved : 1;
  return Math.max(maxId + 1, candidate, 1);
}

function validate(data, players, phase) {
  const ids = players.map((player) => player.id);
  if (typeof data.word !== 'string' || data.word.length < 1 || data.word.length > 40) throw new Error('word');
  if (typeof data.hint !== 'string' || data.hint.length < 1 || data.hint.length > 40) throw new Error('hint');
  if (!ids.includes(data.imposterId)) throw new Error('imposter');
  if (!sameMembers(data.speakingOrder, ids)) throw new Error('order');
  if (!Number.isInteger(data.cardIndex) || data.cardIndex < 0 || data.cardIndex > ids.length) throw new Error('card');
  if (phase === 'pass-card' && data.cardIndex >= ids.length) throw new Error('card');
  const ballots = Array.isArray(data.ballots) ? data.ballots : null;
  const tieBallots = Array.isArray(data.tieBallots) ? data.tieBallots : [];
  const tieIds = data.tiebreakIds;
  if (!ballots) throw new Error('votes');
  if (phase === 'pass-card') {
    if (ballots.length || tieIds) throw new Error('votes');
    return;
  }
  if (phase === 'tally') {
    if (tieIds) throw new Error('votes');
    validBallot(ids, ballots, ids, true);
    return;
  }
  if (phase === 'tally-tie') {
    validBallot(ids, ballots, ids, false);
    const first = ImposterLogic.judgeCounts(ids, countsFromIds(ids, ballots));
    if (first.sum !== ids.length || first.kind !== 'tie' || !first.tiedIds.includes(data.imposterId)) {
      throw new Error('tie');
    }
    if (!Array.isArray(tieIds) || idKey(first.tiedIds) !== idKey(tieIds)) throw new Error('tie');
    validBallot(ids, tieBallots, tieIds, true);
    return;
  }
  if (phase === 'result') {
    validBallot(ids, ballots, ids, false);
    const counts = countsFromIds(ids, ballots);
    let tieCounts = [];
    if (tieIds) {
      validBallot(ids, tieBallots, tieIds, false);
      tieCounts = countsFromIds(tieIds, tieBallots);
    }
    ImposterLogic.settleCounts(ids, counts, tieIds, tieCounts, data.imposterId);
    return;
  }
  throw new Error('phase');
}

function scoreState(data, keepRound) {
  return {
    sessionScores: cleanScoreMap(data && data.sessionScores),
    roundPoints: keepRound ? cleanScoreMap(data && data.roundPoints) : {},
    roundAwarded: Boolean(keepRound && data && data.roundAwarded),
    roundId: keepRound && data && typeof data.roundId === 'string' ? data.roundId : null,
    wordPackId: data && typeof data.wordPackId === 'string' ? data.wordPackId : null,
    playedRound: Boolean(data && data.playedRound),
    orderTouched: Boolean(data && data.orderTouched),
  };
}

function applySaved(data) {
  const players = normalizePlayers(data && data.players);
  const fresh = blank(players, nextPlayerId(players, data && data.nextId));
  if (!data || data.phase === 'setup' || data.phase === 'board') {
    return Object.assign(fresh, scoreState(data, false), { phase: data && data.phase === 'board' ? 'board' : 'setup' });
  }
  const phase = ImposterLogic.publicPhase(data.phase);
  if (!PLAYING.has(phase)) return Object.assign(fresh, scoreState(data, false));
  const ballots = Array.isArray(data.ballots) ? data.ballots : [];
  const tieBallots = Array.isArray(data.tieBallots) ? data.tieBallots : [];
  const saved = Object.assign({}, data, { ballots: ballots, tieBallots: tieBallots });
  try {
    validate(saved, players, phase);
  } catch (err) {
    return Object.assign(fresh, scoreState(data, false));
  }
  return Object.assign({
    phase: phase,
    players: players,
    nextId: fresh.nextId,
    imposterId: data.imposterId,
    word: data.word,
    hint: data.hint,
    lastKey: data.hint + '\n' + data.word,
    cardIndex: data.cardIndex,
    speakingOrder: data.speakingOrder.slice(),
    counts: [],
    tiebreakIds: Array.isArray(data.tiebreakIds) ? data.tiebreakIds.slice() : null,
    tieCounts: [],
    ballots: ballots.slice(),
    tieBallots: tieBallots.slice(),
    confirm: null,
    draft: '',
    formError: '',
  }, scoreState(data, true));
}

function clearSecret() {
  const players = state.players;
  const nextId = state.nextId;
  const lastKey = state.lastKey;
  const sessionScores = state.sessionScores;
  const wordPackId = state.wordPackId;
  const wordPacks = state.wordPacks;
  const wordsStatus = state.wordsStatus;
  const playedRound = state.playedRound;
  const orderTouched = state.orderTouched;
  state = blank(players, nextId);
  state.lastKey = lastKey;
  state.sessionScores = sessionScores || {};
  state.wordPackId = wordPackId;
  state.wordPacks = wordPacks;
  state.wordsStatus = wordsStatus;
  state.playedRound = playedRound;
  state.orderTouched = orderTouched;
}

function setupStatus() {
  if (state.formError) return state.formError;
  if (state.players.length >= MAX_PLAYERS) return '10 players is the full table.';
  const missing = 3 - state.players.length;
  if (missing === 1) return 'Add 1 more player.';
  if (missing > 1) return 'Add ' + missing + ' more players.';
  if (state.playedRound && !state.orderTouched) return 'The next round starts with a different person.';
  return 'The phone will go around in this order.';
}

function addPlayer(raw) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 20);
  if (!name) return;
  if (state.players.length >= MAX_PLAYERS) {
    state.formError = '10 players is the full table.';
    state.draft = name;
    render();
    return;
  }
  const exists = state.players.some((player) => player.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  if (exists) {
    state.formError = 'That name is already in.';
    state.draft = name;
    render();
    return;
  }
  state.players.push({ id: state.nextId, name: name });
  state.nextId += 1;
  state.draft = '';
  state.formError = '';
  state.confirm = null;
  state.orderTouched = true;
  save();
  render();
}

function movePlayer(index, direction) {
  if (state.phase !== 'setup') return;
  const next = index + direction;
  if (next < 0 || next >= state.players.length) return;
  const players = state.players.slice();
  const [item] = players.splice(index, 1);
  players.splice(next, 0, item);
  state.players = players;
  state.orderTouched = true;
  save();
  render();
}

function removePlayer(id) {
  if (state.phase !== 'setup') return;
  state.players = state.players.filter((player) => player.id !== id);
  state.formError = '';
  state.orderTouched = true;
  save();
  render();
}

function activePack() {
  const packs = state.wordPacks || [];
  const chosen = packs.find((pack) => pack.id === state.wordPackId);
  if (chosen && chosen.categories.length) return chosen.categories;
  return window.WORD_PACK;
}

function usedPackId() {
  const packs = state.wordPacks || [];
  const chosen = packs.find((pack) => pack.id === state.wordPackId);
  if (chosen && chosen.categories.length) return chosen.id;
  return 'builtin';
}

function loadUsedWords(packId) {
  try {
    const data = JSON.parse(localStorage.getItem(USED_WORDS_KEY));
    const saved = data && data[packId];
    if (Array.isArray(saved) || (saved && typeof saved === 'object')) return saved;
    return { words: [], hints: [] };
  } catch (err) {
    return { words: [], hints: [] };
  }
}

function saveUsedWords(packId, memory) {
  try {
    const raw = localStorage.getItem(USED_WORDS_KEY);
    const data = raw ? JSON.parse(raw) : {};
    const saved = data && typeof data === 'object' ? data : {};
    saved[packId] = memory;
    localStorage.setItem(USED_WORDS_KEY, JSON.stringify(saved));
  } catch (err) {
    // The round still uses a word if the phone cannot store the list.
  }
}

function choosePack(id) {
  state.wordPackId = id;
  save();
  render();
}

function ensureWords() {
  if (!ImposterSheet.url()) return;
  if (state.wordPacks || state.wordsStatus || state.wordsPending) return;
  state.wordsPending = true;
  setTimeout(refreshWords, 0);
}

function refreshWords() {
  if (!ImposterSheet.url()) {
    state.wordsPending = false;
    return;
  }
  const request = ++wordsRequest;
  state.wordsPending = false;
  state.wordsStatus = 'Reading word lists…';
  if (state.phase === 'setup') render();
  ImposterSheet.readWords()
    .then((packs) => {
      if (request !== wordsRequest) return;
      state.wordPacks = packs;
      if (!packs.some((pack) => pack.id === state.wordPackId)) {
        state.wordPackId = packs.length ? packs[0].id : null;
      }
      state.wordsStatus = packs.length ? '' : 'No words_ tabs were found in the sheet.';
      if (state.phase === 'setup') {
        save();
        render();
      }
    })
    .catch(() => {
      if (request !== wordsRequest) return;
      state.wordPacks = [];
      state.wordsStatus = 'The sheet did not return word lists. Deploy the updated script.';
      if (state.phase === 'setup') render();
    });
}

function arrangePlayers() {
  if (state.players.length < 2 || !state.playedRound || state.orderTouched) return;
  const ids = ImposterLogic.nextOrder(playerIds(), ROUND_ORDER, ImposterLogic.randomInt);
  const byId = new Map(state.players.map((player) => [player.id, player]));
  state.players = ids.map((id) => byId.get(id));
}

function startRound() {
  if (state.players.length < 3) return;
  arrangePlayers();
  const packId = usedPackId();
  const pick = ImposterLogic.drawWord(activePack(), loadUsedWords(packId), ImposterLogic.randomInt);
  saveUsedWords(packId, pick.memory);
  const ids = state.players.map((player) => player.id);
  state.imposterId = ids[ImposterLogic.randomInt(ids.length)];
  state.word = pick.word;
  state.hint = pick.hint;
  state.lastKey = pick.key;
  state.speakingOrder = ids.slice();
  state.cardIndex = 0;
  state.ballots = [];
  state.tiebreakIds = null;
  state.tieBallots = [];
  state.confirm = null;
  state.roundPoints = {};
  state.roundAwarded = false;
  state.roundId = String(Date.now());
  state.playedRound = true;
  state.orderTouched = false;
  state.phase = 'pass-card';
  save();
  render();
}

function endGame() {
  clearSecret();
  state.draft = '';
  state.formError = '';
  save();
  render();
}

function arm(name, fn) {
  if (state.confirm !== name) {
    state.confirm = name;
    render();
    return;
  }
  state.confirm = null;
  fn();
}

function openCard() {
  if (state.phase !== 'pass-card') return;
  state.confirm = null;
  state.phase = 'card';
  save();
  render();
}

function hideCard() {
  if (state.phase !== 'card') return;
  state.cardIndex += 1;
  state.confirm = null;
  if (state.cardIndex >= state.players.length) {
    state.ballots = [];
    state.tiebreakIds = null;
    state.tieBallots = [];
    state.phase = 'tally';
  } else {
    state.phase = 'pass-card';
  }
  save();
  render();
}

function passCardsAgain() {
  if (!state.word || state.imposterId == null) return;
  state.confirm = null;
  state.cardIndex = 0;
  state.ballots = [];
  state.tiebreakIds = null;
  state.tieBallots = [];
  state.phase = 'pass-card';
  save();
  render();
}

function changeCount(id, delta) {
  const tie = state.phase === 'tally-tie';
  if (state.phase !== 'tally' && !tie) return;
  const ballots = tie ? state.tieBallots : state.ballots;
  const allowed = tie ? state.tiebreakIds : playerIds();
  if (!allowed.includes(id)) return;
  if (delta === -1) {
    if (!ballots.length || ballots[ballots.length - 1] !== id) return;
    ballots.pop();
    save();
    render();
    return;
  }
  if (delta !== 1 || ballots.length >= state.players.length) return;
  ballots.push(id);
  if (ballots.length < state.players.length) {
    save();
    render();
    return;
  }
  if (tie) {
    enterResult();
    return;
  }
  const judged = ImposterLogic.judgeCounts(playerIds(), countsFromPlayers(state.ballots));
  if (judged.kind === 'tie' && judged.tiedIds.includes(state.imposterId)) {
    state.tiebreakIds = judged.tiedIds.slice();
    state.tieBallots = [];
    state.phase = 'tally-tie';
    save();
    render();
    return;
  }
  state.tiebreakIds = null;
  state.tieBallots = [];
  enterResult();
}

function enterResult() {
  state.phase = 'result';
  awardRound();
  save();
  render();
}

function awardRound() {
  if (state.roundAwarded) return;
  const ids = playerIds();
  const counts = countsFromPlayers(state.ballots);
  const tieCounts = state.tiebreakIds ? countsFromIds(state.tiebreakIds, state.tieBallots) : [];
  const outcome = ImposterLogic.settleCounts(
    ids,
    counts,
    state.tiebreakIds,
    tieCounts,
    state.imposterId,
  );
  const deciding = outcome.usedTiebreak ? state.tieBallots : state.ballots;
  const roundPoints = {};
  ids.forEach((id, index) => {
    const key = scoreKey(nameOf(id));
    const votedCorrectly = deciding[index] === state.imposterId;
    const gained = ImposterLogic.playerRoundPoints(ids.length, id === state.imposterId, outcome.imposterWon, votedCorrectly);
    roundPoints[key] = gained;
    state.sessionScores[key] = roundTenths((state.sessionScores[key] || 0) + gained);
  });
  state.roundPoints = roundPoints;
  state.roundAwarded = true;
  if (!state.roundId) state.roundId = String(Date.now());
  rememberRound(outcome.imposterWon, roundPoints);
  postRound(outcome.imposterWon, roundPoints);
}

function roundRecord(imposterWon, roundPoints) {
  return {
    id: state.roundId,
    at: new Date().toISOString(),
    imposterWon: Boolean(imposterWon),
    scores: state.players.map((player) => ({
      name: player.name,
      points: roundTenths(roundPoints[scoreKey(player.name)] || 0),
    })),
  };
}

function rememberRound(imposterWon, roundPoints) {
  ImposterSheet.rememberLocal(roundRecord(imposterWon, roundPoints));
}

function postRound(imposterWon, roundPoints) {
  ImposterSheet.send(roundRecord(imposterWon, roundPoints)).catch(() => {});
}

function refreshBoard() {
  const request = ++boardRequest;
  if (!ImposterSheet.url()) {
    state.remoteBoard = null;
    state.boardStatus = '';
    return;
  }
  state.boardStatus = 'Reading the sheet…';
  ImposterSheet.read()
    .then((board) => {
      if (request !== boardRequest || state.phase !== 'board') return;
      state.remoteBoard = board;
      state.boardStatus = '';
      render();
    })
    .catch(() => {
      if (request !== boardRequest || state.phase !== 'board') return;
      state.boardStatus = 'The sheet did not answer.';
      render();
    });
}

function clearBoard() {
  if (state.confirm !== 'clear-board') {
    state.confirm = 'clear-board';
    render();
    return;
  }
  state.confirm = null;
  ImposterSheet.clearLocal();
  if (!ImposterSheet.url()) {
    state.remoteBoard = null;
    render();
    return;
  }
  state.boardStatus = 'Clearing the sheet…';
  render();
  ImposterSheet.send({ clear: true })
    .then(() => refreshBoard())
    .catch(() => {
      state.boardStatus = 'The sheet did not clear.';
      render();
    });
}

function progressLabel() {
  return 'Card ' + (state.cardIndex + 1) + ' of ' + state.players.length;
}

function resultDetail(outcome) {
  if (outcome.reason === 'tie') return 'The second vote was tied, so the imposter gets away.';
  if (outcome.reason === 'miss') return 'The top votes were tied, and none of them was the imposter.';
  if (outcome.usedTiebreak && outcome.imposterWon) return 'The second vote landed on someone else.';
  if (outcome.usedTiebreak) return 'The second vote landed on the imposter.';
  if (outcome.imposterWon) return 'The vote landed on someone else.';
  return 'The vote landed on the imposter.';
}

function renderSetup() {
  ensureWords();
  const input = h('input', {
    type: 'text',
    maxlength: '20',
    placeholder: 'Name',
    value: state.draft,
    autocomplete: 'off',
    autocapitalize: 'words',
    spellcheck: 'false',
    class: 'name-field',
    'aria-label': 'Player name',
    'aria-describedby': 'setup-status',
    enterkeyhint: 'done',
  });
  input.addEventListener('input', () => {
    state.draft = input.value;
    if (!state.formError) return;
    state.formError = '';
    const status = document.getElementById('setup-status');
    if (!status) return;
    status.textContent = setupStatus();
    status.className = 'status';
    status.setAttribute('role', 'status');
  });
  const form = h('form', { class: 'add-row' },
    input,
    h('button', {
      class: 'btn primary add',
      type: 'submit',
      disabled: state.players.length >= MAX_PLAYERS,
    }, 'Add'),
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    act(() => addPlayer(input.value))();
  });
  const roster = state.players.map((player, index) => h('div', { class: 'player', role: 'listitem' },
    h('span', { class: 'seat' }, String(index + 1)),
    h('span', { class: 'who', translate: 'no' }, player.name),
    sessionScore(player.name) > 0 ? pointsLabel(player.name) : null,
    h('button', {
      class: 'btn tiny',
      type: 'button',
      disabled: index === 0,
      'aria-label': 'Move ' + player.name + ' earlier',
      onClick: act(() => movePlayer(index, -1)),
    }, '↑'),
    h('button', {
      class: 'btn tiny',
      type: 'button',
      disabled: index === state.players.length - 1,
      'aria-label': 'Move ' + player.name + ' later',
      onClick: act(() => movePlayer(index, 1)),
    }, '↓'),
    h('button', {
      class: 'btn tiny',
      type: 'button',
      'aria-label': 'Remove ' + player.name,
      onClick: act(() => removePlayer(player.id)),
    }, '×'),
  ));
  return screen('setup-screen',
    h('h1', { class: 'title' }, 'Imposter'),
    h('p', { class: 'lede' }, 'One word. One person out of the loop.'),
    h('div', { class: 'rules' }, RULES.map((rule, index) => h('p', { class: 'rule' },
      h('span', { class: 'n', 'aria-hidden': 'true' }, String(index + 1)),
      h('span', null, rule),
    ))),
    renderPackPicker(),
    state.players.length
      ? h('div', { class: 'roster', role: 'list', 'aria-label': 'Players' }, roster)
      : null,
    form,
    h('p', {
      id: 'setup-status',
      class: state.formError ? 'status alert' : 'status',
      role: state.formError ? 'alert' : 'status',
    }, setupStatus()),
    h('div', { class: 'actions' },
      h('button', {
        class: 'btn primary',
        type: 'button',
        disabled: state.players.length < 3,
        onClick: act(startRound),
      }, 'Deal the cards'),
      linkRow(),
    ),
  );
}

function linkRow() {
  return h('div', { class: 'action-row' },
    h('button', { class: 'btn text', type: 'button', onClick: act(openBoard) }, 'Leaderboard'),
    h('button', { class: 'btn text', type: 'button', onClick: act(openFeedback) }, 'Palaute'),
  );
}

function openFeedback() {
  state.feedbackReturn = state.phase === 'result' ? 'result' : 'setup';
  state.phase = 'feedback';
  state.feedbackStatus = '';
  state.feedbackSending = false;
  if (typeof state.feedbackText !== 'string') state.feedbackText = '';
  save();
  render();
}

function closeFeedback() {
  state.phase = state.feedbackReturn === 'result' ? 'result' : 'setup';
  state.feedbackStatus = '';
  state.feedbackSending = false;
  save();
  render();
}

function sendFeedback() {
  const text = String(state.feedbackText || '').trim();
  if (!text || state.feedbackSending) return;
  state.feedbackSending = true;
  state.feedbackStatus = 'Sending…';
  render();
  ImposterSheet.sendFeedback(text)
    .then((result) => {
      if (state.phase !== 'feedback') return;
      state.feedbackSending = false;
      if (result && result.ok) {
        state.feedbackText = '';
        state.feedbackStatus = 'Sent.';
      } else if (result && result.error === 'feedback') {
        state.feedbackStatus = 'The feedback tab was not found.';
      } else {
        state.feedbackStatus = 'Not saved. Update the script in the sheet.';
      }
      render();
    })
    .catch(() => {
      if (state.phase !== 'feedback') return;
      state.feedbackSending = false;
      state.feedbackStatus = 'The sheet did not save the note.';
      render();
    });
}

function renderFeedback() {
  const field = h('textarea', {
    class: 'feedback-field',
    maxlength: '500',
    placeholder: 'Write a note',
    'aria-label': 'Feedback',
  });
  field.value = state.feedbackText || '';
  field.addEventListener('input', () => {
    state.feedbackText = field.value;
  });
  return screen('feedback-screen',
    h('p', { class: 'brand' }, 'Imposter'),
    h('h1', { class: 'headline' }, 'Palaute'),
    h('p', { class: 'note' }, 'This note is saved in the feedback tab.'),
    field,
    state.feedbackStatus
      ? h('p', { class: state.feedbackStatus === 'Sent.' ? 'status' : 'status alert', role: 'status' }, state.feedbackStatus)
      : null,
    h('div', { class: 'actions' },
      h('button', {
        class: 'btn primary',
        type: 'button',
        disabled: state.feedbackSending,
        onClick: act(sendFeedback),
      }, 'Send'),
      h('button', { class: 'btn text', type: 'button', onClick: act(closeFeedback) }, 'Back'),
    ),
  );
}

function renderPackPicker() {
  const packs = state.wordPacks || [];
  if (!ImposterSheet.url()) {
    return h('p', { class: 'note' }, 'Using the built-in word list.');
  }
  const selected = packs.some((pack) => pack.id === state.wordPackId)
    ? state.wordPackId
    : (packs[0] && packs[0].id);
  return h('div', { class: 'packs' },
    h('p', { class: 'eyebrow' }, 'Words'),
    state.wordsStatus ? h('p', { class: 'note' }, state.wordsStatus) : null,
    packs.length
      ? h('div', { class: 'pack-list' }, packs.map((pack) => h('button', {
        type: 'button',
        class: pack.id === selected ? 'btn choice selected' : 'btn choice',
        'aria-pressed': pack.id === selected ? 'true' : 'false',
        onClick: act(() => choosePack(pack.id)),
      }, pack.label)))
      : null,
  );
}

function renderPass() {
  const player = requirePlayer();
  return screen('pass-screen',
    h('p', { class: 'brand' }, 'Imposter'),
    h('p', { class: 'eyebrow' }, 'Pass the phone'),
    h('h1', { class: 'pass-name', translate: 'no' }, player.name),
    h('p', { class: 'progress' }, progressLabel()),
    h('p', { class: 'note' }, 'Look only when it is your turn.'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(openCard) }, "I'm " + player.name),
      h('button', {
        class: 'btn text',
        type: 'button',
        onClick: act(() => arm('end', endGame)),
      }, state.confirm === 'end' ? 'Tap again to end the game' : 'End game'),
    ),
  );
}

function renderCard() {
  if (state.imposterId == null || typeof state.word !== 'string' || typeof state.hint !== 'string') {
    throw new Error('card');
  }
  const player = requirePlayer();
  const isImposter = player.id === state.imposterId;
  const last = state.cardIndex >= state.players.length - 1;
  const showHint = HINT_AUDIENCE === 'everyone' || isImposter;
  const secret = h('article', { class: isImposter ? 'secret-card is-imposter' : 'secret-card' },
    h('p', { class: 'eyebrow' }, 'Hint'),
    h('p', {
      class: showHint ? 'hint' : 'hint is-masked',
      translate: 'no',
      'aria-label': showHint ? null : 'Hint hidden',
    }, showHint ? state.hint : '***'),
    isImposter
      ? h('p', { class: 'stamp' }, 'Imposter')
      : h('p', { class: 'word', translate: 'no' }, state.word),
    h('p', { class: 'note' }, isImposter
      ? 'You do not know the word. Say something that could fit the hint.'
      : 'Give one short clue out loud. Do not say the word.'),
  );
  return screen('card-screen',
    h('p', { class: 'brand' }, 'Imposter'),
    secret,
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(hideCard) },
        last ? 'Hide and count votes' : 'Hide and pass on'),
    ),
  );
}

function votesLeftLabel(left) {
  if (left === 1) return '1 vote left. The round ends on the last one.';
  return left + ' votes left. The round ends when they are all in.';
}

function renderCount() {
  const tie = state.phase === 'tally-tie';
  const ids = tie ? state.tiebreakIds : playerIds();
  const ballots = tie ? state.tieBallots : state.ballots;
  if (!ids || ids.length < 2 || !Array.isArray(ballots) || ballots.length >= state.players.length) {
    throw new Error('vote');
  }
  const counts = countsFromIds(ids, ballots);
  const voter = state.players[ballots.length];
  const lastId = ballots.length ? ballots[ballots.length - 1] : null;
  const left = state.players.length - ballots.length;
  return screen('count-screen',
    h('p', { class: 'brand' }, 'Imposter'),
    h('p', { class: 'guide' }, 'COUNT THE VOTES IN THE PLAYER LIST ORDER.'),
    h('p', { class: 'eyebrow' }, tie ? 'Vote again' : 'Now voting'),
    h('h1', { class: 'headline', translate: 'no' }, voter.name),
    h('p', { class: 'note' }, tie
      ? 'The first vote was tied. Plus records this vote for ' + joinNames(ids) + '. Minus takes back the last plus.'
      : 'Plus records this vote. Minus takes back the last plus, then the next plus is this same vote again.'),
    h('div', { class: 'counters' }, ids.map((id, index) => h('div', { class: 'counter' },
      h('span', { class: 'who', translate: 'no' }, nameOf(id)),
      pointsLabel(nameOf(id)),
      h('button', {
        class: 'btn step',
        type: 'button',
        disabled: id !== lastId,
        'aria-label': 'Take back the last vote for ' + nameOf(id),
        onClick: act(() => changeCount(id, -1)),
      }, '−'),
      h('span', { class: 'n' }, String(counts[index])),
      h('button', {
        class: 'btn step plus',
        type: 'button',
        'aria-label': 'Add ' + voter.name + "'s vote for " + nameOf(id),
        onClick: act(() => changeCount(id, 1)),
      }, '+'),
    ))),
    h('p', { class: 'progress' }, votesLeftLabel(left)),
    h('div', { class: 'actions' },
      tie
        ? null
        : h('button', { class: 'btn text', type: 'button', onClick: act(passCardsAgain) }, 'Pass the cards again'),
      h('button', {
        class: 'btn text',
        type: 'button',
        onClick: act(() => arm('end', endGame)),
      }, state.confirm === 'end' ? 'Tap again to end the game' : 'End game'),
    ),
  );
}

function renderTally(row, maxVotes) {
  const isImposter = row.id === state.imposterId;
  const fill = h('span', { class: 'fill' });
  fill.style.width = (row.votes / maxVotes) * 100 + '%';
  return h('div', { class: isImposter ? 'tally is-imposter' : 'tally' },
    h('div', { class: 'who-line' },
      h('span', { class: 'who', translate: 'no' }, nameOf(row.id)),
      isImposter ? h('span', { class: 'tag' }, 'Imposter') : null,
    ),
    h('span', { class: 'count' }, String(row.votes)),
    h('div', { class: 'track', 'aria-hidden': 'true' }, fill),
  );
}

function renderResult() {
  const ids = state.players.map((player) => player.id);
  const tieCounts = state.tiebreakIds ? countsFromIds(state.tiebreakIds, state.tieBallots) : [];
  const outcome = ImposterLogic.settleCounts(
    ids,
    countsFromPlayers(state.ballots),
    state.tiebreakIds,
    tieCounts,
    state.imposterId,
  );
  const ballots = outcome.usedTiebreak ? state.tieBallots : state.ballots;
  const maxVotes = outcome.counts.reduce((max, row) => Math.max(max, row.votes), 0) || 1;
  const rows = outcome.counts.slice().sort((left, right) => right.votes - left.votes || seatOf(left.id) - seatOf(right.id));
  const imposterName = nameOf(state.imposterId);
  return screen(outcome.imposterWon ? 'result-screen escaped' : 'result-screen caught',
    h('p', { class: 'brand' }, 'Imposter'),
    h('h1', { class: outcome.imposterWon ? 'headline escaped' : 'headline caught' },
      outcome.imposterWon ? 'Imposter wins' : 'Players win'),
    h('p', { class: 'note' }, resultDetail(outcome)),
    h('p', { class: 'reveal-who' }, 'The imposter was ', h('strong', { translate: 'no' }, imposterName), '.'),
    h('article', { class: 'secret-card reveal' },
      h('p', { class: 'eyebrow' }, 'The word'),
      h('p', { class: 'hint', translate: 'no' }, state.hint),
      h('p', { class: 'word', translate: 'no' }, state.word),
    ),
    h('h2', { class: 'tally-title' }, 'Points'),
    h('p', { class: 'note' }, 'A correct vote is 1 if the imposter is caught, and 0.5 if the imposter gets away.'),
    renderScoreboard(ballots),
    h('h2', { class: 'tally-title' }, outcome.usedTiebreak ? 'Second vote' : 'Votes'),
    h('div', { class: 'tally-list' }, rows.map((row) => renderTally(row, maxVotes))),
    renderResultActions(),
  );
}

function renderResultActions() {
  const more = h('div', { id: 'result-more', class: 'more-actions' },
    h('button', { class: 'btn ghost', type: 'button', onClick: act(endGame) }, 'Edit players'),
    linkRow(),
  );
  const handle = h('button', {
    class: 'drawer-handle',
    type: 'button',
    'aria-expanded': 'false',
    'aria-controls': 'result-more',
    'aria-label': 'Show Edit players, Leaderboard, and Palaute',
  }, h('span', { class: 'grab', 'aria-hidden': 'true' }));
  const drawer = h('div', { class: 'actions actions-drawer' },
    handle,
    more,
    h('button', { class: 'btn primary', type: 'button', onClick: act(startRound) }, 'Next round'),
  );
  bindResultDrawer(drawer, handle, more);
  return drawer;
}

function bindResultDrawer(drawer, handle, more) {
  let open = false;
  let startY = 0;
  let pointerId = null;
  let dragged = false;
  let suppressClick = false;
  let full = 0;

  function setOpen(next) {
    open = next;
    drawer.classList.toggle('is-open', open);
    more.style.maxHeight = '';
    more.style.opacity = '';
    more.inert = !open;
    more.setAttribute('aria-hidden', open ? 'false' : 'true');
    handle.setAttribute('aria-expanded', open ? 'true' : 'false');
    handle.setAttribute('aria-label', open
      ? 'Hide Edit players, Leaderboard, and Palaute'
      : 'Show Edit players, Leaderboard, and Palaute');
  }

  function measure() {
    const previous = more.style.maxHeight;
    more.style.maxHeight = 'none';
    const height = more.scrollHeight;
    more.style.maxHeight = previous;
    return height;
  }

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    pointerId = event.pointerId;
    startY = event.clientY;
    dragged = false;
    full = measure();
    drawer.classList.add('is-dragging');
    try {
      handle.setPointerCapture(event.pointerId);
    } catch (err) {
      // The drag still follows the handle when capture is unavailable.
    }
  });
  handle.addEventListener('pointermove', (event) => {
    if (pointerId !== event.pointerId) return;
    const delta = startY - event.clientY;
    if (Math.abs(delta) > 6) dragged = true;
    const base = open ? full : 0;
    const next = Math.max(0, Math.min(full, base + delta));
    more.style.maxHeight = next + 'px';
    more.style.opacity = full ? String(next / full) : '0';
  });
  function endDrag(event) {
    if (pointerId !== event.pointerId) return;
    const delta = startY - event.clientY;
    pointerId = null;
    drawer.classList.remove('is-dragging');
    if (!dragged) {
      more.style.maxHeight = '';
      more.style.opacity = '';
      return;
    }
    suppressClick = true;
    setOpen(open ? delta > -28 : delta > 28);
    dragged = false;
  }
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);
  handle.addEventListener('click', () => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    setOpen(!open);
  });
  setOpen(false);
}

function renderScoreboard(ballots) {
  const rows = state.players.slice().sort((left, right) => {
    const diff = sessionScore(right.name) - sessionScore(left.name);
    return diff || seatOf(left.id) - seatOf(right.id);
  });
  return h('div', { class: 'scoreboard' },
    h('div', { class: 'score-head' },
      h('span', null, 'Name'),
      h('span', null, 'Round'),
      h('span', null, 'Session'),
    ),
    rows.map((player) => {
      const gained = roundTenths(state.roundPoints[scoreKey(player.name)] || 0);
      const seat = state.players.findIndex((item) => item.id === player.id);
      const choice = ballots[seat];
      return h('div', { class: 'score-row' },
        h('span', { class: 'who', translate: 'no' },
          player.name,
          choice == null ? null : h('span', { class: 'voted' }, 'Voted ' + nameOf(choice)),
        ),
        h('span', { class: gained > 0 ? 'num gain' : 'num zero' }, '+' + formatPoints(gained)),
        h('span', { class: 'num' }, formatPoints(sessionScore(player.name))),
      );
    }),
  );
}

function openBoard() {
  state.confirm = null;
  state.phase = 'board';
  state.remoteBoard = null;
  state.boardStatus = 'Reading the sheet…';
  save();
  render();
  refreshBoard();
}

function renderBoard() {
  const board = state.remoteBoard || { players: {}, history: [] };
  const leaders = Object.keys(board.players)
    .map((key) => board.players[key])
    .sort((left, right) => right.points - left.points || left.name.localeCompare(right.name));
  return screen('board-screen',
    h('p', { class: 'brand' }, 'Imposter'),
    h('h1', { class: 'headline' }, 'Leaderboard'),
    h('p', { class: 'note' }, 'Saved in imposter_scores. A correct vote is 1 if the imposter is caught, and 0.5 if they get away. An escape is half the players.'),
    state.boardStatus ? h('p', { class: 'status alert', role: 'status' }, state.boardStatus) : null,
    leaders.length
      ? h('div', { class: 'scoreboard' }, leaders.map((player, index) => h('div', { class: 'score-row board-row' },
        h('span', { class: 'who', translate: 'no' }, (index + 1) + '. ' + player.name),
        h('span', { class: 'num' }, formatPoints(player.points)),
      )))
      : null,
    !leaders.length && !state.boardStatus
      ? h('p', { class: 'note' }, 'No finished rounds yet.')
      : null,
    board.history.length
      ? h('h2', { class: 'tally-title' }, 'Recent rounds')
      : null,
    h('div', { class: 'history' }, board.history.map((item) => h('div', { class: 'history-item' },
      h('p', { class: 'history-title' }, item.imposterWon ? 'Imposter got away' : 'Imposter caught'),
      h('p', { class: 'note' }, (item.scores || []).map((score) => score.name + ' +' + formatPoints(score.points)).join(' · ')),
    ))),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(endGame) }, 'Back to players'),
      leaders.length
        ? h('button', {
          class: 'btn text',
          type: 'button',
          onClick: act(clearBoard),
        }, state.confirm === 'clear-board' ? 'Tap again to clear history' : 'Clear history')
        : null,
    ),
  );
}

function renderError() {
  return screen('error-screen',
    h('p', { class: 'brand' }, 'Imposter'),
    h('h1', { class: 'headline' }, 'Something broke'),
    h('p', { class: 'note' }, 'This round hit a problem. End it and deal again.'),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(endGame) }, 'End game'),
    ),
  );
}

function view() {
  switch (state.phase) {
    case 'setup': return renderSetup();
    case 'pass-card': return renderPass();
    case 'card': return renderCard();
    case 'tally':
    case 'tally-tie':
      return renderCount();
    case 'result': return renderResult();
    case 'board': return renderBoard();
    case 'feedback': return renderFeedback();
    default:
      clearSecret();
      save();
      return renderSetup();
  }
}

function render() {
  let node;
  try {
    node = view();
  } catch (err) {
    console.error(err);
    node = renderError();
  }
  mount(node);
}

function boot() {
  if (!window.ImposterLogic || !window.ImposterSheet || !Array.isArray(window.WORD_PACK)) {
    document.getElementById('app').replaceChildren(
      Object.assign(document.createElement('p'), { textContent: 'The game files did not load.' }),
    );
    return;
  }
  const saved = loadRaw();
  if (saved) state = applySaved(saved);
  if (state.phase === 'board') state.boardStatus = 'Reading the sheet…';
  render();
  if (state.phase === 'board') refreshBoard();
  if (ImposterSheet.url()) refreshWords();
}

boot();
