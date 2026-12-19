'use strict';

const ImposterLogic = window.ImposterLogic;
const ImposterSheet = window.ImposterSheet;
const STORAGE_KEY = 'opa-imposter-v2';
const USED_WORDS_KEY = 'opa-imposter-used-words';
const RULES_SEEN_KEY = 'opa-imposter-rules-seen';
const MAX_PLAYERS = 10;
const MIN_PAIRS = 5;
const MAX_PAIRS = 40;
const MAX_WORDS = 5;
const ROUND_ORDER = 'random';
const HINT_AUDIENCE = 'imposter';
const LANGUAGE = 'fi';
const PLAYING = new Set(['pass-card', 'tally', 'tally-tie', 'guess', 'result']);
const RULES = ['rule1', 'rule2', 'rule3', 'rule4'];

function t(key, values) {
  const pack = STRINGS[LANGUAGE] || STRINGS.fi;
  let text = pack[key];
  if (typeof text !== 'string') text = (STRINGS.en && STRINGS.en[key]) || key;
  if (!values) return text;
  return Object.keys(values).reduce(function (line, name) {
    return line.split('{' + name + '}').join(String(values[name]));
  }, text);
}

let state = blank();
let rulesOpen = !rulesSeen();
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
  return player ? player.name : t('player');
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
  return h('span', { class: 'pts', title: t('sessionTotal') }, formatPoints(sessionScore(name)));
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
    : state.phase === 'word-set'
      ? 'setup'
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
    wordGuess: playing && (state.wordGuess === 'yes' || state.wordGuess === 'no') ? state.wordGuess : '',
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
  if (phase === 'result' || phase === 'guess') {
    validBallot(ids, ballots, ids, false);
    const counts = countsFromIds(ids, ballots);
    let tieCounts = [];
    if (tieIds) {
      validBallot(ids, tieBallots, tieIds, false);
      tieCounts = countsFromIds(tieIds, tieBallots);
    }
    const outcome = ImposterLogic.settleCounts(ids, counts, tieIds, tieCounts, data.imposterId);
    const guess = data.wordGuess;
    if (guess && guess !== 'yes' && guess !== 'no') throw new Error('guess');
    if (phase === 'guess') {
      if (outcome.imposterWon || guess) throw new Error('guess');
      return;
    }
    if (guess && outcome.imposterWon) throw new Error('guess');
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
    wordGuess: data.wordGuess === 'yes' || data.wordGuess === 'no' ? data.wordGuess : '',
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
  if (state.formError) return t(state.formError);
  if (state.players.length >= MAX_PLAYERS) return t('fullTable');
  const missing = 3 - state.players.length;
  if (missing === 1) return t('needOne');
  if (missing > 1) return t('needMore', { n: missing });
  if (state.playedRound && !state.orderTouched) return t('nextOrder');
  return t('thisOrder');
}

function addPlayer(raw) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 20);
  if (!name) return;
  if (state.players.length >= MAX_PLAYERS) {
    state.formError = 'fullTable';
    state.draft = name;
    render();
    return;
  }
  const exists = state.players.some((player) => player.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  if (exists) {
    state.formError = 'nameTaken';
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
  state.wordsStatus = 'wordsReading';
  if (state.phase === 'setup') render();
  ImposterSheet.readWords()
    .then((packs) => {
      if (request !== wordsRequest) return;
      state.wordPacks = packs;
      if (!packs.some((pack) => pack.id === state.wordPackId)) {
        state.wordPackId = packs.length ? packs[0].id : null;
      }
      state.wordsStatus = packs.length ? '' : 'wordsNone';
      if (state.phase === 'setup') {
        save();
        render();
      }
    })
    .catch(() => {
      if (request !== wordsRequest) return;
      state.wordPacks = [];
      state.wordsStatus = 'wordsFailed';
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
  state.wordGuess = '';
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
    finishVote();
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
  finishVote();
}

function currentOutcome() {
  const ids = playerIds();
  const tieCounts = state.tiebreakIds ? countsFromIds(state.tiebreakIds, state.tieBallots) : [];
  const outcome = ImposterLogic.settleCounts(
    ids,
    countsFromPlayers(state.ballots),
    state.tiebreakIds,
    tieCounts,
    state.imposterId,
  );
  const guessed = state.wordGuess === 'yes' ? true : state.wordGuess === 'no' ? false : null;
  return {
    usedTiebreak: outcome.usedTiebreak,
    reason: outcome.reason,
    counts: outcome.counts,
    guessed: guessed,
    imposterWon: outcome.imposterWon || guessed === true,
  };
}

function finishVote() {
  state.wordGuess = '';
  const outcome = currentOutcome();
  if (!outcome.imposterWon) {
    state.phase = 'guess';
    save();
    render();
    return;
  }
  enterResult();
}

function finishGuess(correct) {
  if (state.phase !== 'guess') return;
  state.wordGuess = correct ? 'yes' : 'no';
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
  const outcome = currentOutcome();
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
  state.boardStatus = 'readingSheet';
  ImposterSheet.read()
    .then((board) => {
      if (request !== boardRequest || state.phase !== 'board') return;
      state.remoteBoard = board;
      state.boardStatus = '';
      render();
    })
    .catch(() => {
      if (request !== boardRequest || state.phase !== 'board') return;
      state.boardStatus = 'sheetNoAnswer';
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
  state.boardStatus = 'clearing';
  render();
  ImposterSheet.send({ clear: true })
    .then(() => refreshBoard())
    .catch(() => {
      state.boardStatus = 'notCleared';
      render();
    });
}

function progressLabel() {
  return t('cardProgress', { n: state.cardIndex + 1, total: state.players.length });
}

function resultDetail(outcome) {
  if (outcome.guessed === true) return t('guessedWord');
  if (outcome.guessed === false) return t('missedWord');
  if (outcome.reason === 'tie') return t('tieResult');
  if (outcome.reason === 'miss') return t('missResult');
  if (outcome.usedTiebreak && outcome.imposterWon) return t('tieOther');
  if (outcome.usedTiebreak) return t('tieCaught');
  if (outcome.imposterWon) return t('voteOther');
  return t('voteCaught');
}

function rulesSeen() {
  try {
    return localStorage.getItem(RULES_SEEN_KEY) === '1';
  } catch (err) {
    return false;
  }
}

function markRulesSeen() {
  try {
    localStorage.setItem(RULES_SEEN_KEY, '1');
  } catch (err) {
    // The rules still show if the phone cannot store the flag.
  }
}

function toggleRules() {
  rulesOpen = !rulesOpen;
  render();
}

function renderRulesToggle() {
  if (rulesOpen) markRulesSeen();
  return h('div', { class: 'rules-wrap' },
    h('button', {
      class: 'rules-toggle',
      type: 'button',
      'aria-expanded': rulesOpen ? 'true' : 'false',
      onClick: act(toggleRules),
    }, t('rulesToggle'), h('span', { class: 'arrow', 'aria-hidden': 'true' }, rulesOpen ? '↑' : '↓')),
    rulesOpen
      ? h('div', { class: 'rules' }, RULES.map((rule, index) => h('p', { class: 'rule' },
        h('span', { class: 'n', 'aria-hidden': 'true' }, String(index + 1)),
        h('span', null, t(rule)),
      )))
      : null,
  );
}

function renderSetup() {
  ensureWords();
  const input = h('input', {
    type: 'text',
    maxlength: '20',
    placeholder: t('namePlaceholder'),
    value: state.draft,
    autocomplete: 'off',
    autocapitalize: 'words',
    spellcheck: 'false',
    class: 'name-field',
    'aria-label': t('nameLabel'),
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
    }, t('add')),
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
      'aria-label': t('moveEarlier', { name: player.name }),
      onClick: act(() => movePlayer(index, -1)),
    }, '↑'),
    h('button', {
      class: 'btn tiny',
      type: 'button',
      disabled: index === state.players.length - 1,
      'aria-label': t('moveLater', { name: player.name }),
      onClick: act(() => movePlayer(index, 1)),
    }, '↓'),
    h('button', {
      class: 'btn tiny',
      type: 'button',
      'aria-label': t('removePlayer', { name: player.name }),
      onClick: act(() => removePlayer(player.id)),
    }, '×'),
  ));
  return screen('setup-screen',
    h('h1', { class: 'title' }, t('brand')),
    h('p', { class: 'lede' }, t('lede')),
    renderRulesToggle(),
    renderPackPicker(),
    state.players.length
      ? h('div', { class: 'roster', role: 'list', 'aria-label': t('playersLabel') }, roster)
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
      }, t('deal')),
      linkRow(),
    ),
  );
}

function linkRow() {
  return h('div', { class: 'action-row' },
    h('button', { class: 'btn text', type: 'button', onClick: act(openBoard) }, t('leaderboard')),
    h('button', { class: 'btn text', type: 'button', onClick: act(openFeedback) }, t('feedback')),
  );
}

function openFeedback() {
  state.feedbackReturn = state.phase === 'result' ? 'result' : 'setup';
  state.phase = 'feedback';
  state.feedbackStatus = '';
  state.feedbackSending = false;
  if (state.feedbackKind !== 'idea') state.feedbackKind = 'note';
  if (typeof state.feedbackText !== 'string') state.feedbackText = '';
  if (typeof state.feedbackName !== 'string') state.feedbackName = '';
  if (typeof state.feedbackPart !== 'string') state.feedbackPart = '';
  if (typeof state.feedbackCurrent !== 'string') state.feedbackCurrent = '';
  if (typeof state.feedbackWanted !== 'string') state.feedbackWanted = '';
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
  const kind = state.feedbackKind === 'idea' ? 'idea' : 'note';
  const text = String(state.feedbackText || '').trim();
  const name = String(state.feedbackName || '').trim();
  const part = String(state.feedbackPart || '').trim();
  const current = String(state.feedbackCurrent || '').trim();
  const wanted = String(state.feedbackWanted || '').trim();
  if (state.feedbackSending) return;
  if (kind === 'idea' ? (!name || !part || !current || !wanted) : !text) {
    state.feedbackStatus = kind === 'idea' ? 'feedbackNeed' : '';
    if (kind === 'note') return;
    render();
    return;
  }
  state.feedbackSending = true;
  state.feedbackStatus = 'sending';
  render();
  ImposterSheet.sendFeedback({
    kind: kind,
    text: text,
    name: name,
    part: part,
    current: current,
    wanted: wanted,
  })
    .then((result) => {
      if (state.phase !== 'feedback') return;
      state.feedbackSending = false;
      if (result && result.ok) {
        state.feedbackText = '';
        state.feedbackName = '';
        state.feedbackPart = '';
        state.feedbackCurrent = '';
        state.feedbackWanted = '';
        state.feedbackStatus = 'sent';
      } else if (result && result.error === 'feedback') {
        state.feedbackStatus = 'feedbackMissing';
      } else if (result && result.error === 'improvement') {
        state.feedbackStatus = 'improvementMissing';
      } else if (result && result.error) {
        state.feedbackStatus = String(result.error);
      } else {
        state.feedbackStatus = 'feedbackScript';
      }
      render();
    })
    .catch((err) => {
      if (state.phase !== 'feedback') return;
      state.feedbackSending = false;
      state.feedbackStatus = err && err.detail ? err.detail : 'feedbackFailed';
      render();
    });
}

function feedbackField(stateKey, labelKey, placeholderKey, short) {
  const field = h(short ? 'input' : 'textarea', {
    class: short ? 'feedback-field is-short' : 'feedback-field',
    type: short ? 'text' : null,
    maxlength: short ? '40' : '500',
    placeholder: t(placeholderKey),
    'aria-label': t(labelKey),
  });
  field.value = state[stateKey] || '';
  field.addEventListener('input', () => {
    state[stateKey] = field.value;
  });
  return h('label', { class: 'feedback-block' },
    h('span', { class: 'eyebrow' }, t(labelKey)),
    field,
  );
}

function feedbackKindButton(kind, labelKey) {
  const selected = state.feedbackKind === kind;
  return h('button', {
    type: 'button',
    class: selected ? 'btn choice selected' : 'btn choice',
    'aria-pressed': selected ? 'true' : 'false',
    onClick: act(() => {
      if (state.feedbackKind === kind) return;
      state.feedbackKind = kind;
      state.feedbackStatus = '';
      render();
    }),
  }, t(labelKey));
}

function renderFeedback() {
  const idea = state.feedbackKind === 'idea';
  const noteField = h('textarea', {
    class: 'feedback-field',
    maxlength: '500',
    placeholder: t('writeNote'),
    'aria-label': t('feedbackLabel'),
  });
  noteField.value = state.feedbackText || '';
  noteField.addEventListener('input', () => {
    state.feedbackText = noteField.value;
  });
  return screen('feedback-screen',
    h('p', { class: 'brand' }, t('brand')),
    h('h1', { class: 'headline' }, t('feedbackTitle')),
    h('div', { class: 'pack-list' },
      feedbackKindButton('note', 'kindNote'),
      feedbackKindButton('idea', 'kindIdea'),
    ),
    h('p', { class: 'note' }, idea ? t('ideaNote') : t('feedbackNote')),
    idea
      ? h('div', { class: 'fields' },
        feedbackField('feedbackName', 'senderLabel', 'senderPlaceholder', true),
        feedbackField('feedbackPart', 'partLabel', 'partPlaceholder'),
        feedbackField('feedbackCurrent', 'currentLabel', 'currentPlaceholder'),
        feedbackField('feedbackWanted', 'wantedLabel', 'wantedPlaceholder'),
      )
      : noteField,
    state.feedbackStatus
      ? h('p', { class: state.feedbackStatus === 'sent' ? 'status' : 'status alert', role: 'status' }, t(state.feedbackStatus))
      : null,
    h('div', { class: 'actions' },
      h('button', {
        class: 'btn primary',
        type: 'button',
        disabled: state.feedbackSending,
        onClick: act(sendFeedback),
      }, t('send')),
      h('button', { class: 'btn text', type: 'button', onClick: act(closeFeedback) }, t('back')),
    ),
  );
}

function blankHint() {
  return { hint: '', words: [''] };
}

function blankPairs() {
  const pairs = [];
  for (let i = 0; i < MIN_PAIRS; i++) pairs.push(blankHint());
  return pairs;
}

function hintWordList(pair) {
  if (pair && Array.isArray(pair.words) && pair.words.length) return pair.words.slice(0, MAX_WORDS);
  if (pair && typeof pair.word === 'string') return [pair.word];
  return [''];
}

function filledPairCount() {
  return (state.wordSetPairs || []).filter((pair) => {
    const hint = String(pair.hint || '').trim();
    const words = hintWordList(pair).some((word) => String(word || '').trim());
    return hint && words;
  }).length;
}

function wordSetReady() {
  return String(state.wordSetName || '').trim()
    && String(state.wordSetCreator || '').trim()
    && filledPairCount() >= MIN_PAIRS;
}

function pairCountText() {
  return t('pairCount', { n: filledPairCount(), min: MIN_PAIRS });
}

function refreshWordSetApply() {
  const count = document.getElementById('pair-count');
  if (count) count.textContent = pairCountText();
  const button = document.getElementById('save-pack');
  if (button) button.disabled = state.wordSetSending || !wordSetReady();
  if (!state.wordSetStatus || state.wordSetStatus === 'sending') return;
  state.wordSetStatus = '';
  const alert = document.querySelector('.word-set-screen .status');
  if (alert) alert.remove();
}

function openWordSet() {
  state.phase = 'word-set';
  state.wordSetStatus = '';
  state.wordSetSending = false;
  if (typeof state.wordSetName !== 'string') state.wordSetName = '';
  if (typeof state.wordSetCreator !== 'string') state.wordSetCreator = '';
  if (!Array.isArray(state.wordSetPairs) || state.wordSetPairs.length < 1) {
    state.wordSetPairs = blankPairs();
  }
  save();
  render();
}

function closeWordSet() {
  state.phase = 'setup';
  state.wordSetStatus = '';
  state.wordSetSending = false;
  save();
  render();
}

function addWordPair() {
  if (!Array.isArray(state.wordSetPairs)) state.wordSetPairs = blankPairs();
  if (state.wordSetPairs.length >= MAX_PAIRS) return;
  state.wordSetPairs.push(blankHint());
  state.wordSetStatus = '';
  render();
}

function removeWordPair(index) {
  if (!Array.isArray(state.wordSetPairs)) return;
  if (state.wordSetPairs.length <= 1) {
    state.wordSetPairs[0] = blankHint();
  } else {
    state.wordSetPairs.splice(index, 1);
  }
  state.wordSetStatus = '';
  render();
}

function saveWordSet() {
  const name = String(state.wordSetName || '').trim();
  const creator = String(state.wordSetCreator || '').trim();
  const pairs = (state.wordSetPairs || []).map((pair) => ({
    hint: String(pair.hint || '').trim(),
    words: hintWordList(pair).map((word) => String(word || '').trim()).filter(Boolean).slice(0, MAX_WORDS),
  })).filter((pair) => pair.hint && pair.words.length);
  if (state.wordSetSending) return;
  if (!name || !creator || pairs.length < MIN_PAIRS) {
    state.wordSetStatus = 'wordSetNeed';
    render();
    return;
  }
  state.wordSetSending = true;
  state.wordSetStatus = 'sending';
  render();
  ImposterSheet.sendWordPack({ name: name, creator: creator, pairs: pairs })
    .then((result) => {
      if (state.phase !== 'word-set') return;
      state.wordSetSending = false;
      if (result && result.ok && result.id) {
        state.wordSetName = '';
        state.wordSetCreator = '';
        state.wordSetPairs = blankPairs();
        state.wordSetStatus = '';
        state.wordPackId = result.id;
        state.phase = 'setup';
        save();
        refreshWords();
        return;
      }
      const detail = result && result.error ? String(result.error) : '';
      state.wordSetStatus = detail === 'packExists'
        ? 'packExists'
        : detail.indexOf(' ') === -1
          ? 'wordSetFailed'
          : detail;
      render();
    })
    .catch((err) => {
      if (state.phase !== 'word-set') return;
      state.wordSetSending = false;
      state.wordSetStatus = err && err.detail ? err.detail : 'wordSetFailed';
      render();
    });
}

function wordSetField(stateKey, labelKey, placeholderKey) {
  const field = h('input', {
    type: 'text',
    class: 'pair-field',
    maxlength: '40',
    placeholder: t(placeholderKey),
    'aria-label': t(labelKey),
    autocomplete: 'off',
    autocapitalize: 'words',
  });
  field.value = state[stateKey] || '';
  field.addEventListener('input', () => {
    state[stateKey] = field.value;
    refreshWordSetApply();
  });
  return h('label', { class: 'feedback-block' },
    h('span', { class: 'eyebrow' }, t(labelKey)),
    field,
  );
}

function hintField(pair, index) {
  const field = h('input', {
    type: 'text',
    class: 'pair-field',
    maxlength: '40',
    placeholder: t('hintPlaceholder'),
    'aria-label': t('hintLabel') + ' ' + (index + 1),
    autocomplete: 'off',
    autocapitalize: 'words',
  });
  field.value = pair.hint || '';
  field.addEventListener('input', () => {
    pair.hint = field.value;
    refreshWordSetApply();
  });
  return field;
}

function wordField(pair, wordIndex, hintIndex) {
  const words = hintWordList(pair);
  const field = h('input', {
    type: 'text',
    class: 'pair-field',
    maxlength: '40',
    placeholder: t('wordPlaceholder'),
    'aria-label': t('hintLabel') + ' ' + (hintIndex + 1) + ', ' + t('wordLabel').toLowerCase() + ' ' + (wordIndex + 1),
    autocomplete: 'off',
    autocapitalize: 'words',
  });
  field.value = words[wordIndex] || '';
  field.addEventListener('input', () => {
    const list = hintWordList(pair);
    list[wordIndex] = field.value;
    pair.words = list;
    refreshWordSetApply();
  });
  return field;
}

function addHintWord(index) {
  const pair = state.wordSetPairs && state.wordSetPairs[index];
  if (!pair) return;
  const words = hintWordList(pair);
  if (words.length >= MAX_WORDS) return;
  pair.words = words.concat('');
  state.wordSetStatus = '';
  render();
}

function removeHintWord(index, wordIndex) {
  const pair = state.wordSetPairs && state.wordSetPairs[index];
  if (!pair) return;
  const words = hintWordList(pair).slice();
  if (words.length <= 1) return;
  words.splice(wordIndex, 1);
  pair.words = words;
  state.wordSetStatus = '';
  render();
}

function renderWordSet() {
  const pairs = Array.isArray(state.wordSetPairs) ? state.wordSetPairs : [];
  return screen('word-set-screen',
    h('p', { class: 'brand' }, t('brand')),
    h('h1', { class: 'headline' }, t('setTitle')),
    h('p', { class: 'note' }, t('setNote')),
    wordSetField('wordSetName', 'setNameLabel', 'setNamePlaceholder'),
    wordSetField('wordSetCreator', 'creatorLabel', 'creatorPlaceholder'),
    h('div', { class: 'pairs' }, pairs.map((pair, index) => {
      const words = hintWordList(pair);
      return h('div', { class: 'hint-block' },
        h('div', { class: 'hint-line' },
          hintField(pair, index),
          h('button', {
            class: 'btn tiny',
            type: 'button',
            'aria-label': t('removePair'),
            onClick: act(() => removeWordPair(index)),
          }, '×'),
        ),
        h('div', { class: 'pairs' }, words.map((word, wordIndex) => h('div', { class: 'hint-line' },
          wordField(pair, wordIndex, index),
          words.length > 1
            ? h('button', {
              class: 'btn tiny',
              type: 'button',
              'aria-label': t('removeWord'),
              onClick: act(() => removeHintWord(index, wordIndex)),
            }, '×')
            : h('span', { class: 'spacer', 'aria-hidden': 'true' }, ''),
        ))),
        words.length < MAX_WORDS
          ? h('button', {
            class: 'btn text',
            type: 'button',
            onClick: act(() => addHintWord(index)),
          }, t('addWord'))
          : null,
      );
    })),
    pairs.length < MAX_PAIRS
      ? h('button', { class: 'btn text', type: 'button', onClick: act(addWordPair) }, t('addPair'))
      : null,
    h('p', { id: 'pair-count', class: 'note' }, pairCountText()),
    state.wordSetStatus
      ? h('p', {
        class: state.wordSetStatus === 'sending' ? 'status' : 'status alert',
        role: 'status',
      }, t(state.wordSetStatus))
      : null,
    h('div', { class: 'actions' },
      h('button', {
        id: 'save-pack',
        class: 'btn primary',
        type: 'button',
        disabled: state.wordSetSending || !wordSetReady(),
        onClick: act(saveWordSet),
      }, t('saveSet')),
      h('button', { class: 'btn text', type: 'button', onClick: act(closeWordSet) }, t('back')),
    ),
  );
}

function renderPackPicker() {
  const packs = state.wordPacks || [];
  if (!ImposterSheet.url()) {
    return h('p', { class: 'note' }, t('builtinWords'));
  }
  const selected = packs.some((pack) => pack.id === state.wordPackId)
    ? state.wordPackId
    : (packs[0] && packs[0].id);
  return h('div', { class: 'packs' },
    h('p', { class: 'eyebrow' }, t('words')),
    state.wordsStatus ? h('p', { class: 'note' }, t(state.wordsStatus)) : null,
    h('div', { class: 'pack-list' },
      packs.map((pack) => h('button', {
        type: 'button',
        class: pack.id === selected ? 'btn choice selected' : 'btn choice',
        'aria-pressed': pack.id === selected ? 'true' : 'false',
        onClick: act(() => choosePack(pack.id)),
      }, pack.label)),
      h('button', {
        type: 'button',
        class: 'btn choice pack-add',
        'aria-label': t('newSet'),
        onClick: act(openWordSet),
      }, '+'),
    ),
  );
}

function renderPass() {
  const player = requirePlayer();
  return screen('pass-screen',
    h('p', { class: 'brand' }, t('brand')),
    h('p', { class: 'eyebrow' }, t('passPhone')),
    h('h1', { class: 'pass-name', translate: 'no' }, player.name),
    h('p', { class: 'progress' }, progressLabel()),
    h('p', { class: 'note' }, t('lookOnly')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(openCard) }, t('imName', { name: player.name })),
      h('button', {
        class: 'btn text',
        type: 'button',
        onClick: act(() => arm('end', endGame)),
      }, state.confirm === 'end' ? t('endConfirm') : t('endGame')),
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
    h('p', { class: 'eyebrow' }, t('hint')),
    h('p', {
      class: showHint ? 'hint' : 'hint is-masked',
      translate: 'no',
      'aria-label': showHint ? null : t('hintHidden'),
    }, showHint ? state.hint : '***'),
    isImposter
      ? h('p', { class: 'stamp' }, t('brand'))
      : h('p', { class: 'word', translate: 'no' }, state.word),
    h('p', { class: 'note' }, isImposter
      ? t('imposterNote')
      : t('playerNote')),
  );
  return screen('card-screen',
    h('p', { class: 'brand' }, t('brand')),
    secret,
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(hideCard) },
        last ? t('hideVotes') : t('hidePass')),
    ),
  );
}

function votesLeftLabel(left) {
  if (left === 1) return t('votesLeftOne');
  return t('votesLeft', { n: left });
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
    h('p', { class: 'brand' }, t('brand')),
    h('p', { class: 'guide' }, t('voteGuide')),
    h('p', { class: 'eyebrow' }, tie ? t('voteAgain') : t('nowVoting')),
    h('h1', { class: 'headline', translate: 'no' }, voter.name),
    h('p', { class: 'note' }, tie
      ? t('tieNote', { names: joinNames(ids) })
      : t('voteNote')),
    h('div', { class: 'counters' }, ids.map((id, index) => h('div', { class: 'counter' },
      h('span', { class: 'who', translate: 'no' }, nameOf(id)),
      pointsLabel(nameOf(id)),
      h('button', {
        class: 'btn step',
        type: 'button',
        disabled: id !== lastId,
        'aria-label': t('undoVote', { name: nameOf(id) }),
        onClick: act(() => changeCount(id, -1)),
      }, '−'),
      h('span', { class: 'n' }, String(counts[index])),
      h('button', {
        class: 'btn step plus',
        type: 'button',
        'aria-label': t('addVote', { voter: voter.name, name: nameOf(id) }),
        onClick: act(() => changeCount(id, 1)),
      }, '+'),
    ))),
    h('p', { class: 'progress' }, votesLeftLabel(left)),
    h('div', { class: 'actions' },
      tie
        ? null
        : h('button', { class: 'btn text', type: 'button', onClick: act(passCardsAgain) }, t('passAgain')),
      h('button', {
        class: 'btn text',
        type: 'button',
        onClick: act(() => arm('end', endGame)),
      }, state.confirm === 'end' ? t('endConfirm') : t('endGame')),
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
      isImposter ? h('span', { class: 'tag' }, t('brand')) : null,
    ),
    h('span', { class: 'count' }, String(row.votes)),
    h('div', { class: 'track', 'aria-hidden': 'true' }, fill),
  );
}

function svgNode(name, attrs) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  Object.keys(attrs || {}).forEach((key) => node.setAttribute(key, String(attrs[key])));
  for (let i = 2; i < arguments.length; i += 1) {
    if (arguments[i]) node.append(arguments[i]);
  }
  return node;
}

function snowScene(mode) {
  const crew = state.players.filter((player) => player.id !== state.imposterId);
  const count = Math.max(crew.length, 1);
  const scale = count > 6 ? 0.7 : 1;
  const scene = h('div', { class: 'snow-scene is-' + mode, 'aria-hidden': 'true' });
  const sky = svgNode('rect', { class: 'sky', x: 0, y: 0, width: 360, height: 210 });
  const ground = svgNode('rect', { class: 'ground', x: 0, y: 176, width: 360, height: 34 });
  const beam = svgNode('rect', { class: 'beam', x: 0, y: 58, width: 248, height: 14 });
  const lip = svgNode('g', { class: 'roof-snow' });
  for (let i = 0; i < 7; i += 1) {
    lip.append(svgNode('ellipse', { cx: 22 + i * 34, cy: 50, rx: 22, ry: 14 }));
    lip.append(svgNode('circle', { class: 'flake', cx: 30 + i * 32, cy: 74, r: i % 2 ? 4 : 5 }));
  }
  const drift = svgNode('ellipse', { class: 'drift', cx: 124, cy: 156, rx: 118, ry: 28 });
  const drawing = svgNode('svg', { viewBox: '0 0 360 210', role: 'img' }, sky, ground, beam, lip);
  const aimX = 304;
  const aimY = 118;
  crew.forEach((player, index) => {
    const x = count === 1 ? 124 : 52 + (index * 156) / (count - 1);
    const group = svgNode('g', { class: 'figure crew', transform: 'translate(' + x + ' 96) scale(' + scale + ')' });
    group.append(
      svgNode('circle', { class: 'head tone-' + (index % 3), cx: 0, cy: 16, r: 14 }),
      svgNode('rect', { class: 'body', x: -15, y: 28, width: 30, height: 40, rx: 10 }),
      svgNode('line', { class: 'arm', x1: 8, y1: 36, x2: 26, y2: 22 }),
    );
    drawing.append(group);
    const handX = x + 26 * scale;
    const handY = 96 + 22 * scale;
    const ball = svgNode('circle', { class: 'ball', cx: handX, cy: handY, r: 7 * scale });
    ball.style.setProperty('--tx', (aimX - handX) + 'px');
    ball.style.setProperty('--ty', (aimY - handY) + 'px');
    drawing.append(ball);
  });
  const imposter = svgNode('g', { class: 'figure imposter', transform: 'translate(304 92)' });
  imposter.append(
    svgNode('polygon', { class: 'hat', points: '-16,18 0,-6 16,18' }),
    svgNode('circle', { class: 'head', cx: 0, cy: 24, r: 15 }),
    svgNode('rect', { class: 'body', x: -16, y: 36, width: 32, height: 42, rx: 10 }),
  );
  drawing.append(imposter, drift);
  scene.append(drawing);
  return scene;
}

function renderGuess() {
  const imposterName = nameOf(state.imposterId);
  return screen('guess-screen',
    h('p', { class: 'brand' }, t('brand')),
    snowScene('ready'),
    h('h1', { class: 'headline' }, t('guessTitle')),
    h('p', { class: 'reveal-who' }, t('revealWho'), h('strong', { translate: 'no' }, imposterName), '.'),
    h('p', { class: 'note' }, t('guessNote', { name: imposterName })),
    h('p', { class: 'note' }, t('guessPrompt')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(() => finishGuess(true)) }, t('guessYes')),
      h('button', { class: 'btn ghost', type: 'button', onClick: act(() => finishGuess(false)) }, t('guessNo')),
    ),
  );
}

function renderResult() {
  const outcome = currentOutcome();
  const sceneMode = outcome.guessed === true ? 'fall' : outcome.guessed === false ? 'throw' : '';
  const ballots = outcome.usedTiebreak ? state.tieBallots : state.ballots;
  const maxVotes = outcome.counts.reduce((max, row) => Math.max(max, row.votes), 0) || 1;
  const rows = outcome.counts.slice().sort((left, right) => right.votes - left.votes || seatOf(left.id) - seatOf(right.id));
  const imposterName = nameOf(state.imposterId);
  return screen(outcome.imposterWon ? 'result-screen escaped' : 'result-screen caught',
    h('p', { class: 'brand' }, t('brand')),
    sceneMode ? snowScene(sceneMode) : null,
    h('h1', { class: outcome.imposterWon ? 'headline escaped' : 'headline caught' },
      outcome.imposterWon ? t('imposterWins') : t('playersWin')),
    h('p', { class: 'note' }, resultDetail(outcome)),
    h('p', { class: 'reveal-who' }, t('revealWho'), h('strong', { translate: 'no' }, imposterName), '.'),
    h('article', { class: 'secret-card reveal' },
      h('p', { class: 'eyebrow' }, t('theWord')),
      h('p', { class: 'hint', translate: 'no' }, state.hint),
      h('p', { class: 'word', translate: 'no' }, state.word),
    ),
    h('h2', { class: 'tally-title' }, t('points')),
    h('p', { class: 'note' }, t('pointsNote')),
    renderScoreboard(ballots),
    h('h2', { class: 'tally-title' }, outcome.usedTiebreak ? t('secondVote') : t('votes')),
    h('div', { class: 'tally-list' }, rows.map((row) => renderTally(row, maxVotes))),
    renderResultActions(),
  );
}

function renderResultActions() {
  const more = h('div', { id: 'result-more', class: 'more-actions' },
    h('button', { class: 'btn ghost', type: 'button', onClick: act(endGame) }, t('editPlayers')),
    linkRow(),
  );
  const handle = h('button', {
    class: 'drawer-handle',
    type: 'button',
    'aria-expanded': 'false',
    'aria-controls': 'result-more',
    'aria-label': t('showMore'),
  }, h('span', { class: 'grab', 'aria-hidden': 'true' }));
  const drawer = h('div', { class: 'actions actions-drawer' },
    handle,
    more,
    h('button', { class: 'btn primary', type: 'button', onClick: act(startRound) }, t('nextRound')),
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
    handle.setAttribute('aria-label', open ? t('hideMore') : t('showMore'));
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
      h('span', null, t('name')),
      h('span', null, t('round')),
      h('span', null, t('session')),
    ),
    rows.map((player) => {
      const gained = roundTenths(state.roundPoints[scoreKey(player.name)] || 0);
      const seat = state.players.findIndex((item) => item.id === player.id);
      const choice = ballots[seat];
      return h('div', { class: 'score-row' },
        h('span', { class: 'who', translate: 'no' },
          player.name,
          choice == null ? null : h('span', { class: 'voted' }, t('voted', { name: nameOf(choice) })),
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
  state.boardStatus = 'readingSheet';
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
    h('p', { class: 'brand' }, t('brand')),
    h('h1', { class: 'headline' }, t('leaderboard')),
    h('p', { class: 'note' }, t('boardNote')),
    state.boardStatus ? h('p', { class: 'status alert', role: 'status' }, t(state.boardStatus)) : null,
    leaders.length
      ? h('div', { class: 'scoreboard' }, leaders.map((player, index) => h('div', { class: 'score-row board-row' },
        h('span', { class: 'who', translate: 'no' }, (index + 1) + '. ' + player.name),
        h('span', { class: 'num' }, formatPoints(player.points)),
      )))
      : null,
    !leaders.length && !state.boardStatus
      ? h('p', { class: 'note' }, t('noRounds'))
      : null,
    board.history.length
      ? h('h2', { class: 'tally-title' }, t('recent'))
      : null,
    h('div', { class: 'history' }, board.history.map((item) => h('div', { class: 'history-item' },
      h('p', { class: 'history-title' }, item.imposterWon ? t('gotAway') : t('caught')),
      h('p', { class: 'note' }, (item.scores || []).map((score) => score.name + ' +' + formatPoints(score.points)).join(' · ')),
    ))),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(endGame) }, t('backPlayers')),
      leaders.length
        ? h('button', {
          class: 'btn text',
          type: 'button',
          onClick: act(clearBoard),
        }, state.confirm === 'clear-board' ? t('clearConfirm') : t('clearHistory'))
        : null,
    ),
  );
}

function renderError() {
  return screen('error-screen',
    h('p', { class: 'brand' }, t('brand')),
    h('h1', { class: 'headline' }, t('broke')),
    h('p', { class: 'note' }, t('roundProblem')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(endGame) }, t('endGame')),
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
    case 'guess': return renderGuess();
    case 'result': return renderResult();
    case 'board': return renderBoard();
    case 'feedback': return renderFeedback();
    case 'word-set': return renderWordSet();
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
  if (!window.ImposterLogic || !window.ImposterSheet || !window.STRINGS || !Array.isArray(window.WORD_PACK)) {
    document.getElementById('app').replaceChildren(
      Object.assign(document.createElement('p'), { textContent: 'The game files did not load.' }),
    );
    return;
  }
  document.documentElement.lang = LANGUAGE;
  const saved = loadRaw();
  if (saved) state = applySaved(saved);
  if (state.phase === 'board') state.boardStatus = 'readingSheet';
  render();
  if (state.phase === 'board') refreshBoard();
  if (ImposterSheet.url()) refreshWords();
}

boot();
