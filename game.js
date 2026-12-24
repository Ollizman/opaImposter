'use strict';

const ImposterLogic = window.ImposterLogic;
const ImposterSheet = window.ImposterSheet;
const STORAGE_KEY = 'opa-imposter-v2';
const PACK_GAME_KEY = 'opa-imposter-pack-games';
const USED_WORDS_KEY = 'opa-imposter-used-words';
const PACK_PLAY_KEY = 'opa-imposter-pack-play';
const OWN_PACKS_KEY = 'opa-imposter-own-packs';
const RULES_SEEN_KEY = 'opa-imposter-rules-seen';
const MAX_PLAYERS = 10;
const MIN_PAIRS = 5;
const MAX_PAIRS = 40;
const MAX_WORDS = 5;
const LANGUAGE = 'fi';
const PLAYING = new Set(['pass-card', 'tally', 'tally-tie', 'guess', 'result']);
const RULES = ['rule1', 'rule2', 'rule3', 'rule4', 'rule5'];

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
let openingTimer;
let scoreWrite = Promise.resolve();

function blank(players = [], nextId = 1) {
  return {
    phase: 'setup',
    players: players,
    roundPlayers: [],
    nextId: nextId,
    imposterIds: [],
    preferredCount: null,
    word: null,
    hint: null,
    lastKey: null,
    cardIndex: 0,
    speakingOrder: [],
    ballots: [],
    wordGuess: '',
    confirm: null,
    draft: '',
    formError: '',
    sessionScores: Object.create(null),
    sessionPackId: null,
    roundPoints: {},
    roundAwarded: false,
    roundId: null,
    roundPackId: null,
    wordPackId: null,
    playedRound: false,
    orderTouched: false,
    roundOrder: 'step',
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

function screenHead(title, onBack) {
  return h('div', { class: 'screen-head' },
    h('h1', { class: 'headline' }, title),
    h('button', { class: 'btn ghost back', type: 'button', onClick: act(onBack) },
      h('span', { 'aria-hidden': 'true' }, '←'),
      t('back'),
    ),
  );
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
  return new Intl.ListFormat(LANGUAGE).format(ids.map(nameOf));
}

function roundRoster() {
  return state.roundPlayers?.length ? state.roundPlayers : state.players;
}

function requirePlayer() {
  const player = roundRoster()[state.cardIndex];
  if (!player) throw new Error('player');
  return player;
}

function playerIds() {
  return roundRoster().map((player) => player.id);
}

function scoreKey(name) {
  return String(name || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function roundTenths(value) {
  const n = Math.round(Number(value) * 10) / 10;
  return Number.isFinite(n) ? n : 0;
}

function formatPoints(value) {
  return roundTenths(value).toFixed(1);
}

function cleanScoreMap(value) {
  const scores = Object.create(null);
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

function imposterCount() {
  const limits = ImposterLogic.imposterLimits(state.players.length);
  return state.preferredCount && state.preferredCount <= limits.max ? state.preferredCount : limits.defaultCount;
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
    roundPlayers: playing ? roundRoster() : [],
    nextId: state.nextId,
    imposterIds: playing ? state.imposterIds : [],
    preferredCount: state.preferredCount,
    word: playing ? state.word : null,
    hint: playing ? state.hint : null,
    cardIndex: playing ? state.cardIndex : 0,
    speakingOrder: playing ? state.speakingOrder : [],
    ballots: playing ? state.ballots : [],
    wordGuess: playing && (state.wordGuess === 'yes' || state.wordGuess === 'no') ? state.wordGuess : '',
    sessionScores: state.sessionScores,
    sessionPackId: state.sessionPackId || null,
    roundPoints: playing ? state.roundPoints : {},
    roundAwarded: playing ? state.roundAwarded : false,
    roundId: playing ? state.roundId : null,
    roundPackId: playing ? state.roundPackId : null,
    wordPackId: state.wordPackId || null,
    playedRound: Boolean(state.playedRound),
    orderTouched: Boolean(state.orderTouched),
    roundOrder: roundOrder(),
  };
}

function packMemoryId() {
  return state.roundPackId || state.wordPackId || 'builtin';
}

function readPackGames() {
  try {
    const data = JSON.parse(localStorage.getItem(PACK_GAME_KEY));
    if (!data || typeof data !== 'object') return { active: null, games: {} };
    const games = data.games && typeof data.games === 'object' ? data.games : {};
    return { active: typeof data.active === 'string' ? data.active : null, games };
  } catch (err) {
    return { active: null, games: {} };
  }
}

function writePackGames(store) {
  localStorage.setItem(PACK_GAME_KEY, JSON.stringify(store));
}

function packHasGame(data) {
  if (!data || typeof data !== 'object') return false;
  if (Array.isArray(data.players) && data.players.length) return true;
  if (data.playedRound) return true;
  return Boolean(data.phase && data.phase !== 'setup' && data.phase !== 'board');
}

function readPackGame(packId) {
  const game = readPackGames().games[packId];
  return game && typeof game === 'object' ? game : null;
}

function forgetPackGame(packId) {
  try {
    const store = readPackGames();
    delete store.games[packId];
    if (store.active === packId) store.active = null;
    writePackGames(store);
  } catch (err) {
    // A missing save only means the next visit starts a new game.
  }
}

function save() {
  const data = snapshot();
  const packId = packMemoryId();
  data.playId = packPlayId(packId);
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch (err) {
    // The round still runs if the browser blocks storage.
  }
  try {
    const store = readPackGames();
    store.active = packId;
    store.games[packId] = data;
    writePackGames(store);
  } catch (err) {
    // The round still runs if the phone cannot keep the pack save.
  }
}

function loadRaw() {
  try {
    const store = readPackGames();
    const local = store.active && store.games[store.active];
    if (local && typeof local === 'object') return local;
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
  if (!Array.isArray(data.imposterIds) || !Array.isArray(data.ballots)) throw new Error('round');
  if (!sameMembers(data.speakingOrder, ids)) throw new Error('order');
  if (!Number.isInteger(data.cardIndex) || data.cardIndex < 0 || data.cardIndex > ids.length) throw new Error('card');
  if (phase === 'pass-card' && data.cardIndex >= ids.length) throw new Error('card');
  const vote = ImposterLogic.resolveVotes(ids, data.imposterIds, data.ballots, data.wordGuess);
  if (phase === 'pass-card') {
    if (data.ballots.length) throw new Error('votes');
    return;
  }
  if (phase !== vote.phase) throw new Error('phase');
}

function scoreState(data, keepRound) {
  return {
    sessionScores: cleanScoreMap(data && data.sessionScores),
    sessionPackId: data && typeof data.sessionPackId === 'string' ? data.sessionPackId : null,
    roundPoints: keepRound ? cleanScoreMap(data && data.roundPoints) : {},
    roundAwarded: Boolean(keepRound && data && data.roundAwarded),
    roundId: keepRound && data && typeof data.roundId === 'string' ? data.roundId : null,
    roundPackId: keepRound && data && typeof data.roundPackId === 'string' ? data.roundPackId : null,
    wordPackId: data && typeof data.wordPackId === 'string' ? data.wordPackId : null,
    preferredCount: data && [1, 2, 3].includes(data.preferredCount) ? data.preferredCount : null,
    playedRound: Boolean(data && data.playedRound),
    orderTouched: Boolean(data && data.orderTouched),
    roundOrder: data && data.roundOrder === 'random' ? 'random' : 'step',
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
  // Older one-imposter saves kept runoff ballots in a separate array.
  const saved = data.imposterIds ? data : {
    ...data, imposterIds: [data.imposterId], ballots: (data.ballots || []).concat(data.tieBallots || []),
  };
  const roundPlayers = normalizePlayers(data && data.roundPlayers);
  const roster = roundPlayers.length ? roundPlayers : players;
  try {
    validate(saved, roster, phase);
  } catch (err) {
    return Object.assign(fresh, scoreState(data, false));
  }
  return Object.assign({
    phase: phase,
    players: players,
    roundPlayers: roster,
    nextId: fresh.nextId,
    imposterIds: saved.imposterIds.slice(),
    word: data.word,
    hint: data.hint,
    lastKey: data.hint + '\n' + data.word,
    cardIndex: data.cardIndex,
    speakingOrder: data.speakingOrder.slice(),
    ballots: saved.ballots.slice(),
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
  const sessionPackId = state.sessionPackId;
  const wordPackId = state.wordPackId;
  const wordPacks = state.wordPacks;
  const wordsStatus = state.wordsStatus;
  const preferredCount = state.preferredCount;
  const playedRound = state.playedRound;
  const orderTouched = state.orderTouched;
  const savedOrder = state.roundOrder;
  state = blank(players, nextId);
  state.lastKey = lastKey;
  state.sessionScores = sessionScores || {};
  state.sessionPackId = sessionPackId || null;
  state.wordPackId = wordPackId;
  state.wordPacks = wordPacks;
  state.wordsStatus = wordsStatus;
  state.preferredCount = preferredCount;
  state.playedRound = playedRound;
  state.orderTouched = orderTouched;
  state.roundOrder = savedOrder === 'random' ? 'random' : 'step';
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
  const exists = state.players.some((player) => scoreKey(player.name) === scoreKey(name));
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
  if (state.preferredCount > ImposterLogic.imposterLimits(state.players.length).max) state.preferredCount = null;
  state.formError = '';
  state.orderTouched = true;
  save();
  render();
}

function activePack() {
  if (!state.wordPacks?.length) return { id: 'builtin', categories: window.WORD_PACK };
  return state.wordPacks.find(pack => pack.id === state.wordPackId && !pack.opensAt);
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

function ownPacks() {
  try {
    const data = JSON.parse(localStorage.getItem(OWN_PACKS_KEY));
    return data && typeof data === 'object' ? data : {};
  } catch (err) {
    return {};
  }
}

function ownPackToken(packId) {
  const token = ownPacks()[packId];
  return typeof token === 'string' && token ? token : '';
}

function rememberOwnPack(packId, token) {
  try {
    const data = ownPacks();
    data[packId] = token;
    localStorage.setItem(OWN_PACKS_KEY, JSON.stringify(data));
  } catch (err) {
    // The pack stays usable if the phone cannot store the delete token.
  }
}

function forgetOwnPack(packId) {
  try {
    const data = ownPacks();
    delete data[packId];
    localStorage.setItem(OWN_PACKS_KEY, JSON.stringify(data));
  } catch (err) {
    // A leftover token cannot delete a pack that is already gone.
  }
}

function packPlays() {
  try {
    const data = JSON.parse(localStorage.getItem(PACK_PLAY_KEY));
    return data && typeof data === 'object' ? data : {};
  } catch (err) {
    return {};
  }
}

function packPlayId(packId) {
  const playId = packPlays()[packId];
  return typeof playId === 'string' && playId ? playId : '';
}

function savePackPlay(packId, playId) {
  try {
    const data = packPlays();
    if (playId) data[packId] = playId;
    else delete data[packId];
    localStorage.setItem(PACK_PLAY_KEY, JSON.stringify(data));
  } catch (err) {
    // The round still scores if the phone cannot store the play.
  }
}

function newPlayId() {
  return window.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);
}

function forgetUsedWords(packId) {
  try {
    const raw = localStorage.getItem(USED_WORDS_KEY);
    const data = raw ? JSON.parse(raw) : {};
    if (!data || typeof data !== 'object' || !(packId in data)) return;
    delete data[packId];
    localStorage.setItem(USED_WORDS_KEY, JSON.stringify(data));
  } catch (err) {
    // Used words are only a local convenience.
  }
}

function choosePack(id) {
  const pack = state.wordPacks?.find(item => item.id === id);
  if (!pack || id === state.wordPackId) return;
  save();
  const saved = readPackGame(id);
  if (packHasGame(saved)) {
    askResumePack(pack, saved);
    return;
  }
  openFreshPack(id, state.players, state.nextId);
}

function openFreshPack(id, players, nextId) {
  const wordPacks = state.wordPacks;
  const wordsStatus = state.wordsStatus;
  const savedOrder = state.roundOrder;
  state = blank(normalizePlayers(players), nextPlayerId(normalizePlayers(players), nextId));
  state.wordPacks = wordPacks;
  state.wordsStatus = wordsStatus;
  state.roundOrder = savedOrder === 'random' ? 'random' : 'step';
  state.wordPackId = id;
  save();
  render();
}

function resumePack(saved) {
  const wordPacks = state.wordPacks;
  const wordsStatus = state.wordsStatus;
  state = applySaved(saved);
  state.wordPacks = wordPacks;
  state.wordsStatus = wordsStatus;
  if (typeof saved.playId === 'string' && saved.playId && state.wordPackId) savePackPlay(state.wordPackId, saved.playId);
  save();
  render();
}

function startNewPackGame(id) {
  const saved = readPackGame(id);
  forgetPackGame(id);
  forgetUsedWords(id);
  savePackPlay(id, '');
  openFreshPack(id, saved?.players || state.players, saved?.nextId || state.nextId);
}

function askResumePack(pack, saved) {
  const resume = h('button', { class: 'btn primary', type: 'button' }, t('resumeGame'));
  const fresh = h('button', { class: 'btn ghost', type: 'button' }, t('newGame'));
  const cancel = h('button', { class: 'btn text', type: 'button' }, t('cancel'));
  const dialog = h('dialog', { class: 'reset-dialog', 'aria-labelledby': 'resume-pack-title' },
    h('h2', { id: 'resume-pack-title' }, t('resumeTitle')),
    h('p', { class: 'note' }, t('resumeNote', { name: pack.label })),
    h('div', { class: 'actions' }, resume, fresh, cancel),
  );
  const close = () => dialog.close();
  cancel.addEventListener('click', close);
  dialog.addEventListener('close', () => dialog.remove());
  resume.addEventListener('click', () => {
    close();
    resumePack(saved);
  });
  fresh.addEventListener('click', () => {
    close();
    startNewPackGame(pack.id);
  });
  document.body.append(dialog);
  dialog.showModal();
}

function ensureWords() {
  if (!ImposterSheet.url()) return;
  if (state.wordPacks || state.wordsStatus || state.wordsPending) return;
  state.wordsPending = true;
  setTimeout(refreshWords, 0);
}

function refreshWords(background = false) {
  if (!ImposterSheet.url()) {
    state.wordsPending = false;
    return;
  }
  clearTimeout(openingTimer);
  const request = ++wordsRequest;
  state.wordsPending = false;
  if (!background) {
    state.wordsStatus = 'wordsReading';
    if (state.phase === 'setup') render();
  }
  ImposterSheet.readWords()
    .then((packs) => {
      if (request !== wordsRequest) return;
      state.wordPacks = packs;
      const available = packs.filter(pack => !pack.opensAt);
      if (!packs.some(pack => pack.id === state.wordPackId)) {
        state.wordPackId = available[0]?.id || null;
      }
      // Fetch the words from the server at opening, even if the phone clock differs.
      const delays = packs.map(pack => pack.opensIn).filter(Number.isFinite);
      if (delays.length) {
        const delay = Math.min(2147483647, Math.max(1000, Math.min(...delays)));
        openingTimer = setTimeout(() => refreshWords(true), delay);
      }
      state.wordsStatus = packs.length ? '' : 'wordsNone';
      if (state.phase === 'setup') {
        save();
        if (background) {
          if (!document.querySelector('dialog[open]')) {
            document.querySelector('.packs')?.replaceWith(renderPackPicker());
            document.getElementById('deal').disabled = !canDeal();
          }
        } else render();
      } else if ((state.phase === 'board' || state.roundPackId) && !document.querySelector('dialog[open]')) render();
    })
    .catch(() => {
      if (request !== wordsRequest) return;
      if (background) {
        openingTimer = setTimeout(() => refreshWords(true), 30000);
        return;
      }
      state.wordPacks = [];
      state.wordsStatus = 'wordsFailed';
      if (state.phase === 'setup') render();
    });
}

function roundOrder() {
  return state.roundOrder === 'random' ? 'random' : 'step';
}

function arrangePlayers() {
  if (state.players.length < 2 || !state.playedRound || state.orderTouched) return;
  const ids = ImposterLogic.nextOrder(playerIds(), roundOrder(), ImposterLogic.randomInt);
  const byId = new Map(state.players.map((player) => [player.id, player]));
  state.players = ids.map((id) => byId.get(id));
}

function usedHintCount(pack) {
  if (!pack?.categories?.length) return 0;
  const hints = new Set(pack.categories.map((group) => group.hint));
  const memory = loadUsedWords(pack.id);
  return (memory.hints || []).filter((hint) => hints.has(hint)).length;
}

function competitionRounds(pack) {
  if (!pack?.categories?.length) return 0;
  if (!pack.playWords) return pack.categories.length;
  return pack.categories.reduce((sum, group) => sum + group.words.length, 0);
}

function usedCompetitionRounds(pack) {
  if (!pack?.playWords) return usedHintCount(pack);
  const keys = new Set();
  pack.categories.forEach((group) => group.words.forEach((word) => keys.add(group.hint + '\n' + word)));
  return (loadUsedWords(pack.id).words || []).filter((key) => keys.has(key)).length;
}

function competitionProgress(pack = activePack()) {
  if (!pack?.competition || !pack.categories?.length) return null;
  return { n: usedCompetitionRounds(pack), total: competitionRounds(pack) };
}

function competitionDoneText(pack) {
  return t(pack?.playWords ? 'packDoneWords' : 'packDone', competitionProgress(pack));
}

function competitionDone(pack = activePack()) {
  const progress = competitionProgress(pack);
  return Boolean(progress && progress.n >= progress.total);
}

function wordProgressNote() {
  const pack = state.wordPacks?.find((item) => item.id === (state.roundPackId || state.wordPackId));
  const progress = competitionProgress(pack);
  if (!progress || !state.roundPackId) return null;
  return h('p', { class: 'progress' }, t('wordProgress', { n: progress.n, total: progress.total }));
}

function roundsLeftNote() {
  const pack = state.wordPacks?.find((item) => item.id === (state.roundPackId || state.wordPackId));
  const progress = competitionProgress(pack);
  if (!progress || !state.roundPackId) return null;
  return h('p', { class: 'progress' }, t('roundsLeft', {
    n: progress.n,
    total: progress.total,
    left: Math.max(0, progress.total - progress.n),
  }));
}

function canDeal() {
  return state.players.length >= 3 && !state.wordsPending && state.wordsStatus !== 'wordsReading' && Boolean(activePack());
}

function startRound() {
  const pack = activePack();
  if (state.players.length < 3 || !pack) return;
  if (pack.competition) {
    const replay = competitionDone(pack);
    if (replay) forgetUsedWords(pack.id);
    if (replay || !packPlayId(pack.id) || !competitionProgress(pack).n) savePackPlay(pack.id, newPlayId());
  }
  state.roundPlayers = [];
  arrangePlayers();
  const packId = pack.id;
  state.roundPackId = packId;
  state.scoreStatus = '';
  const pick = ImposterLogic.drawWord(
    pack.categories,
    loadUsedWords(packId),
    ImposterLogic.randomInt,
    pack.competition ? { once: true, words: Boolean(pack.playWords) } : null,
  );
  if (!pick) return;
  if (pack.competition && state.sessionPackId !== pack.id) {
    state.sessionScores = Object.create(null);
    state.sessionPackId = pack.id;
  }
  saveUsedWords(packId, pick.memory);
  const ids = state.players.map((player) => player.id);
  state.roundPlayers = state.players.map((player) => ({ id: player.id, name: player.name }));
  state.imposterIds = ImposterLogic.shuffle(ids, ImposterLogic.randomInt).slice(0, imposterCount());
  state.word = pick.word;
  state.hint = pick.hint;
  state.lastKey = pick.key;
  state.speakingOrder = ids.slice();
  state.cardIndex = 0;
  state.ballots = [];
  state.wordGuess = '';
  state.confirm = null;
  state.roundPoints = {};
  state.roundAwarded = false;
  state.roundId = window.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);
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

function unfinishedCompetition() {
  const packId = state.roundPackId;
  const pack = state.wordPacks?.find((item) => item.id === packId);
  if (!pack?.competition || competitionDone(pack) || !packPlayId(packId)) return null;
  const scored = state.roundAwarded || competitionProgress(pack).n > 1;
  return scored ? pack : null;
}

function requestEndGame() {
  const pack = unfinishedCompetition();
  if (!pack) {
    endGame();
    return;
  }
  askSavePlay(pack);
}

function closePlay(packId) {
  forgetUsedWords(packId);
  savePackPlay(packId, '');
  endGame();
}

function askSavePlay(pack) {
  const playId = packPlayId(pack.id);
  const status = h('p', { class: 'status alert', role: 'status' });
  const save = h('button', { class: 'btn primary', type: 'button' }, t('savePlay'));
  const drop = h('button', { class: 'btn ghost', type: 'button' }, t('dropPlay'));
  const cancel = h('button', { class: 'btn text', type: 'button' }, t('cancel'));
  const dialog = h('dialog', { class: 'reset-dialog', 'aria-labelledby': 'save-play-title' },
    h('h2', { id: 'save-play-title' }, t('savePlayTitle')),
    h('p', { class: 'note' }, t('savePlayNote')),
    status,
    h('div', { class: 'actions' }, save, drop, cancel),
  );
  const close = () => dialog.close();
  cancel.addEventListener('click', close);
  dialog.addEventListener('close', () => dialog.remove());
  save.addEventListener('click', () => {
    close();
    closePlay(pack.id);
  });
  drop.addEventListener('click', () => {
    save.disabled = drop.disabled = cancel.disabled = true;
    status.textContent = t('dropPending');
    scoreWrite.then(() => ImposterSheet.send({ discardPlay: true, packId: pack.id, playId }))
      .then((result) => {
        if (!result || !result.ok || result.packDiscard !== true) throw new Error('drop');
        close();
        closePlay(pack.id);
      })
      .catch(() => {
        save.disabled = drop.disabled = cancel.disabled = false;
        status.textContent = t('dropFailed');
      });
  });
  document.body.append(dialog);
  dialog.showModal();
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
  if (state.cardIndex >= roundRoster().length) {
    state.ballots = [];
    state.phase = 'tally';
  } else {
    state.phase = 'pass-card';
  }
  save();
  render();
}

function passCardsAgain() {
  if (state.phase !== 'tally' || state.ballots.length) return;
  state.confirm = null;
  state.cardIndex = 0;
  state.phase = 'pass-card';
  save();
  render();
}

function changeCount(id, delta) {
  if (state.phase !== 'tally' && state.phase !== 'tally-tie') return;
  const vote = currentOutcome();
  if (!vote.candidates.includes(id)) return;
  if (delta === -1) {
    if (vote.choices.at(-1) !== id) return;
    state.ballots.pop();
  } else if (delta === 1) {
    state.ballots.push(id);
  } else {
    return;
  }
  state.confirm = null;
  const next = currentOutcome();
  if (next.phase === 'result') return enterResult();
  state.phase = next.phase;
  save();
  render();
  if (next.caught.length > vote.caught.length) window.scrollTo(0, 0);
}

function currentOutcome() {
  return ImposterLogic.resolveVotes(playerIds(), state.imposterIds, state.ballots, state.wordGuess);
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
  const { points } = ImposterLogic.scoreRound(ids, state.imposterIds, outcome);
  const roundPoints = Object.create(null);
  ids.forEach((id) => {
    const key = scoreKey(nameOf(id));
    const gained = points.get(id);
    roundPoints[key] = gained;
    state.sessionScores[key] = roundTenths((state.sessionScores[key] || 0) + gained);
  });
  state.sessionPackId = state.roundPackId || state.sessionPackId;
  state.roundPoints = roundPoints;
  state.roundAwarded = true;
  if (!state.roundId) state.roundId = String(Date.now());
  const round = roundRecord(outcome.imposterWon, roundPoints);
  ImposterSheet.rememberLocal(round);
  postRound(round);
}

function roundRecord(imposterWon, roundPoints) {
  const round = {
    id: state.roundId,
    at: new Date().toISOString(),
    packId: state.roundPackId,
    imposterWon: Boolean(imposterWon),
    scores: roundRoster().map((player) => ({
      name: player.name,
      points: roundTenths(roundPoints[scoreKey(player.name)] || 0),
    })),
  };
  const playId = packPlayId(state.roundPackId);
  if (playId) round.playId = playId;
  return round;
}

function postRound(round) {
  if (!ImposterSheet.url()) return;
  const update = (status, names = []) => {
    if (state.roundId !== round.id) return;
    state.scoreStatus = status;
    state.skippedNames = names;
    const notice = document.getElementById('score-notice');
    if (notice) notice.replaceWith(scoreNotice());
  };
  update('savingScore');
  // Keep submission order on this phone and let the board wait for the latest write.
  scoreWrite = scoreWrite.then(() => ImposterSheet.send(round))
    .then((result) => {
      if (!result || !result.ok) return update('scoreFailed');
      if (round.packId && !Array.isArray(result.skipped)) return update('updateScoreScript');
      if (round.playId && result.packPlay !== true) return update('updateScoreScript');
      if (result.skipped?.length) return update('totalOnly', result.skipped);
      update('');
    })
    .catch(() => update('scoreFailed'));
}

function scoreNotice() {
  const status = state.scoreStatus;
  return h('div', { id: 'score-notice', role: 'status' },
    status ? h('p', { class: 'note' }, t(status, { names: (state.skippedNames || []).join(', ') })) : null,
    status === 'scoreFailed'
      ? h('button', {
        class: 'btn ghost',
        type: 'button',
        onClick: act(() => postRound(roundRecord(currentOutcome().imposterWon, state.roundPoints))),
      }, t('retryScore'))
      : null,
  );
}

function refreshBoard() {
  const request = ++boardRequest;
  if (!ImposterSheet.url()) {
    state.remoteBoard = null;
    state.boardStatus = '';
    return;
  }
  state.boardStatus = 'readingSheet';
  scoreWrite.then(() => ImposterSheet.read())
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

function progressLabel() {
  return t('cardProgress', { n: state.cardIndex + 1, total: roundRoster().length });
}

function resultDetail(outcome) {
  if (outcome.guessed === true) return t('guessedWord');
  if (outcome.guessed === false) return t('missedWord');
  if (outcome.reason === 'tie') return t('tieResult');
  if (outcome.reason === 'miss') return t('missResult');
  return t(outcome.usedTiebreak ? 'tieOther' : 'voteOther');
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

function renderOrderPicker() {
  const selected = roundOrder();
  return h('div', { class: 'order-setting', role: 'group', 'aria-label': t('orderLabel') },
    h('span', { class: 'order-label' }, t('orderLabel')),
    [['step', 'orderStep'], ['random', 'orderRandom']].map(([mode, key]) => h('button', {
      type: 'button',
      class: mode === selected ? 'btn choice selected' : 'btn choice',
      'aria-pressed': String(mode === selected),
      onClick: act(() => {
        state.roundOrder = mode;
        save();
        render();
      }),
    }, t(key))),
  );
}

function renderImposterPicker() {
  const { max } = ImposterLogic.imposterLimits(state.players.length);
  if (max === 1) return null;
  const selected = imposterCount();
  return h('div', { class: 'pack-list imposter-picker', role: 'group', 'aria-label': t('imposterCount') },
    h('span', { class: 'eyebrow' }, t('imposterCount')),
    Array.from({ length: max }, (_, index) => {
      const count = index + 1;
      return h('button', {
        type: 'button',
        class: count === selected ? 'btn choice selected' : 'btn choice',
        'aria-pressed': String(count === selected),
        onClick: act(() => {
          state.preferredCount = count;
          save();
          render();
        }),
      }, count);
    }),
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
    if (state.players.length < MAX_PLAYERS) document.querySelector('.name-field')?.focus();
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
    h('p', { class: 'lede' }, imposterCount() === 1 ? t('lede') : t('ledeMany', { n: imposterCount() })),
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
    renderOrderPicker(),
    renderImposterPicker(),
    h('div', { class: 'actions' },
      h('button', {
        id: 'deal',
        class: 'btn primary',
        type: 'button',
        disabled: !canDeal(),
        onClick: act(startRound),
      }, t('deal')),
      packHasGame(readPackGame(state.wordPackId || 'builtin'))
        ? h('button', { class: 'btn text', type: 'button', onClick: act(() => startNewPackGame(state.wordPackId || 'builtin')) }, t('newGame'))
        : null,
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
    screenHead(t('feedbackTitle'), closeFeedback),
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

function wordSetPlay() {
  return state.wordSetPlay === 'words' ? 'words' : 'hint';
}

function wordSetLength() {
  const pairs = (state.wordSetPairs || []).map((pair) => ({
    hint: String(pair.hint || '').trim(),
    words: hintWordList(pair).map((word) => String(word || '').trim()).filter(Boolean),
  })).filter((pair) => pair.hint && pair.words.length);
  if (wordSetPlay() === 'words') return pairs.reduce((sum, pair) => sum + pair.words.length, 0);
  return pairs.length;
}

function playHelpText() {
  return t(wordSetPlay() === 'words' ? 'playWordsHelp' : 'playHintHelp', { n: wordSetLength() });
}

function refreshWordSetApply() {
  const count = document.getElementById('pair-count');
  if (count) count.textContent = pairCountText();
  const help = document.getElementById('play-help');
  if (help) help.textContent = playHelpText();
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
  if (state.wordSetPlay !== 'words') state.wordSetPlay = 'hint';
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
  const competition = Boolean(state.wordSetCompetition);
  let opensAt = '';
  if (competition) {
    const field = document.getElementById('pack-opening');
    const opening = field.value ? new Date(field.value) : null;
    field.setCustomValidity(opening && !(opening.getTime() > Date.now()) ? t('invalidOpening') : '');
    if (!field.reportValidity()) return;
    if (opening) opensAt = opening.toISOString();
  }
  state.wordSetSending = true;
  state.wordSetStatus = 'sending';
  render();
  ImposterSheet.sendWordPack({ name, creator, pairs, competition, opensAt, playWords: competition && wordSetPlay() === 'words' })
    .then((result) => {
      if (state.phase !== 'word-set') return;
      state.wordSetSending = false;
      if (result && result.ok && result.id) {
        if (typeof result.deleteToken === 'string' && result.deleteToken) {
          rememberOwnPack(result.id, result.deleteToken);
        }
        state.wordSetName = '';
        state.wordSetCreator = '';
        state.wordSetCompetition = false;
        state.wordSetOpensAt = '';
        state.wordSetPlay = 'hint';
        state.wordSetPairs = blankPairs();
        state.wordSetStatus = '';
        if (!opensAt) state.wordPackId = result.id;
        state.phase = 'setup';
        save();
        refreshWords();
        return;
      }
      const detail = result && result.error ? String(result.error) : '';
      state.wordSetStatus = ['packExists', 'updateScoreScript', 'invalidOpening'].includes(detail)
        ? detail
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
    autocapitalize: 'sentences',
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
    h('label', { class: 'competition-option' },
      h('input', {
        type: 'checkbox',
        checked: Boolean(state.wordSetCompetition),
        disabled: state.wordSetSending,
        'aria-labelledby': 'competition-label',
        'aria-describedby': 'competition-help',
        onChange: (event) => {
          state.wordSetCompetition = event.target.checked;
          state.wordSetStatus = '';
          render();
        },
      }),
      h('span', null,
        h('strong', { id: 'competition-label' }, t('competition')),
        h('span', { id: 'competition-help', class: 'note' }, t('competitionHelp')),
      ),
    ),
    state.wordSetCompetition ? h('div', { class: 'play-setting', role: 'group', 'aria-label': t('playLabel') },
      h('span', { class: 'order-label' }, t('playLabel')),
      [['hint', 'playHint'], ['words', 'playWords']].map(([mode, key]) => h('button', {
        type: 'button',
        class: mode === wordSetPlay() ? 'btn choice selected' : 'btn choice',
        'aria-pressed': String(mode === wordSetPlay()),
        disabled: state.wordSetSending,
        onClick: act(() => {
          state.wordSetPlay = mode;
          state.wordSetStatus = '';
          render();
        }),
      }, t(key))),
    ) : null,
    state.wordSetCompetition ? h('p', { id: 'play-help', class: 'note' }, playHelpText()) : null,
    state.wordSetCompetition ? h('label', { class: 'feedback-block' },
      h('span', { class: 'eyebrow' }, t('openingLabel')),
      h('input', {
        id: 'pack-opening',
        type: 'datetime-local',
        class: 'pair-field',
        value: state.wordSetOpensAt || '',
        disabled: state.wordSetSending,
        'aria-describedby': 'opening-help',
        onInput: (event) => {
          event.target.setCustomValidity('');
          state.wordSetOpensAt = event.target.value;
          refreshWordSetApply();
        },
      }),
      h('span', { id: 'opening-help', class: 'note' }, t('openingHelp')),
    ) : null,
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

function packButton(pack, selected, choose) {
  const opening = pack.opensAt ? t('opensAt', {
    time: new Date(pack.opensAt).toLocaleString(LANGUAGE, { dateStyle: 'short', timeStyle: 'short' }),
  }) : '';
  const trophy = pack.competition ? svgNode('svg', {
    class: 'trophy', viewBox: '0 0 24 24', 'aria-hidden': 'true',
    fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linejoin': 'round',
  }, svgNode('path', { d: 'M6 3h12v5a6 6 0 0 1-12 0ZM6 5H2q0 7 6 7M18 5h4q0 7-6 7M12 14v6M6 21h12' })) : null;
  return h('button', {
    type: 'button',
    class: pack.id === selected ? 'btn choice selected' : 'btn choice',
    'aria-pressed': pack.id === selected ? 'true' : 'false',
    'aria-label': pack.competition ? [pack.label, t('competition'), opening].filter(Boolean).join(', ') : null,
    onClick: act(() => choose(pack.id)),
  }, trophy, pack.label, opening ? h('span', { class: 'pack-opening' }, opening) : null);
}

function renderPackPicker() {
  const packs = state.wordPacks || [];
  if (!ImposterSheet.url()) {
    return h('p', { class: 'note' }, t('builtinWords'));
  }
  const selected = packs.find(pack => pack.id === state.wordPackId) || activePack();
  return h('div', { class: 'packs' },
    h('p', { class: 'eyebrow' }, t('words')),
    state.wordsStatus ? h('p', { class: 'note' }, t(state.wordsStatus)) : null,
    h('div', { class: 'pack-list' },
      packs.map((pack) => packButton(pack, selected?.id, choosePack)),
      h('button', {
        type: 'button',
        class: 'btn choice pack-add',
        'aria-label': t('newSet'),
        onClick: act(openWordSet),
      }, '+'),
    ),
    selected?.competition && !selected.opensAt ? h('p', { class: 'note competition-note' }, t('competitionNotice')) : null,
    selected?.competition && !selected.opensAt && competitionProgress(selected)
      ? h('p', { class: 'note' }, competitionDone(selected) ? competitionDoneText(selected) : t('packProgress', competitionProgress(selected)))
      : null,
    selected?.competition && !selected.opensAt && competitionDone(selected)
      ? h('p', { class: 'note' }, t('packReplay'))
      : null,
    selected?.id?.startsWith('words_') ? renderPackDelete(selected) : null,
  );
}

function renderPackDelete(pack) {
  const token = ownPackToken(pack.id);
  const input = token ? null : h('input', {
    class: 'pair-field', type: 'password', required: true, autofocus: true,
    autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
  });
  const status = h('p', { class: 'status alert', role: 'status' });
  const cancel = h('button', { type: 'button', class: 'btn ghost' }, t('cancel'));
  const submit = h('button', { type: 'submit', class: 'btn reset-confirm' }, t('deleteConfirm'));
  const form = h('form', { class: 'choices' },
    h('h2', { id: 'delete-pack-title' }, t('deletePackTitle', { name: pack.label })),
    h('p', { class: 'note' }, t(token ? 'deletePackNote' : 'deletePackPasswordNote')),
    input ? h('label', { class: 'feedback-block' }, t('password'), input) : null,
    status,
    h('div', { class: 'action-row' }, cancel, submit),
  );
  const dialog = h('dialog', { class: 'reset-dialog', 'aria-labelledby': 'delete-pack-title' }, form);
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    form.reset();
    status.textContent = '';
  });
  dialog.addEventListener('cancel', event => {
    if (submit.disabled) event.preventDefault();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const auth = token ? { token } : { password: input.value };
    if (!token && !auth.password) return;
    if (input) input.disabled = true;
    cancel.disabled = submit.disabled = true;
    status.textContent = t('deletePending');
    let result;
    try {
      const request = ImposterSheet.deleteWordPack(pack.id, auth);
      if (input) input.value = '';
      result = await request;
    } catch {
      result = null;
    }
    if (result?.ok) {
      forgetOwnPack(pack.id);
      forgetUsedWords(pack.id);
      forgetPackGame(pack.id);
      savePackPlay(pack.id, '');
      dialog.close();
      refreshWords();
      return;
    }
    if (input) input.disabled = false;
    cancel.disabled = submit.disabled = false;
    const error = result?.error;
    status.textContent = t(error === 'wrongPassword' || error === 'resetNotConfigured' ? error : 'deleteFailed');
    if (input) input.focus();
  });
  return [
    h('button', { class: 'btn text', type: 'button', onClick: () => dialog.showModal() }, t('deletePack')),
    dialog,
  ];
}

function renderPass() {
  const player = requirePlayer();
  return screen('pass-screen',
    h('p', { class: 'brand' }, t('brand')),
    h('p', { class: 'eyebrow' }, t('passPhone')),
    h('h1', { class: 'pass-name', translate: 'no' }, player.name),
    wordProgressNote(),
    h('p', { class: 'progress' }, progressLabel()),
    h('p', { class: 'note' }, t('lookOnly')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(openCard) }, t('imName', { name: player.name })),
      h('button', {
        class: 'btn text',
        type: 'button',
        onClick: act(() => arm('end', requestEndGame)),
      }, state.confirm === 'end' ? t('endConfirm') : t('endGame')),
    ),
  );
}

function renderCard() {
  if (!state.imposterIds.length || typeof state.word !== 'string' || typeof state.hint !== 'string') {
    throw new Error('card');
  }
  const player = requirePlayer();
  const isImposter = state.imposterIds.includes(player.id);
  const last = state.cardIndex >= roundRoster().length - 1;
  const secret = h('article', { class: isImposter ? 'secret-card is-imposter' : 'secret-card' },
    isImposter ? h('p', { class: 'eyebrow' }, t('hint')) : null,
    isImposter ? h('p', { class: 'hint', translate: 'no' }, state.hint) : null,
    isImposter
      ? h('p', { class: 'stamp you-are' }, t('youAreImposter'))
      : h('p', { class: 'word', translate: 'no' }, state.word),
    h('p', { class: 'note' }, isImposter
      ? t('imposterNote')
      : t('playerNote')),
  );
  return screen('card-screen',
    h('p', { class: 'brand' }, t('brand')),
    wordProgressNote(),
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
  const { candidates: ids, voters, choices, counts, caught } = currentOutcome();
  const voterId = voters[choices.length];
  const voter = nameOf(voterId);
  const lastId = choices.at(-1);
  const left = voters.length - choices.length;
  return screen('count-screen',
    h('p', { class: 'brand' }, t('brand')),
    wordProgressNote(),
    state.imposterIds.length > 1
      ? h('p', { class: 'progress' }, t('voteStage', { n: caught.length + 1, total: state.imposterIds.length }))
      : null,
    caught.length ? h('p', { class: 'note' }, t('sittingOut', { names: joinNames(caught) })) : null,
    h('p', { class: 'guide' }, t(tie ? 'voteAgain' : 'voteGuide')),
    tie ? h('p', { class: 'note' }, t('tieNote', {
      winner: t(state.imposterIds.length > 1 ? 'impostersWin' : 'imposterWins'),
    })) : null,
    h('p', { class: 'eyebrow' }, t('nowVoting')),
    h('h1', { class: 'headline', translate: 'no' }, voter),
    tie ? null : h('p', { class: 'note' }, t('voteNote')),
    h('div', { class: 'counters' }, ids.map((id, index) => h('div', {
      class: id === voterId ? 'counter is-voting' : 'counter',
      'aria-current': id === voterId ? 'true' : null,
    },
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
        'aria-label': t('addVote', { voter, name: nameOf(id) }),
        onClick: act(() => changeCount(id, 1)),
      }, '+'),
    ))),
    h('p', { class: 'progress' }, votesLeftLabel(left)),
    h('div', { class: 'actions' },
      state.ballots.length
        ? null
        : h('button', { class: 'btn text', type: 'button', onClick: act(passCardsAgain) }, t('passAgain')),
      h('button', {
        class: 'btn text',
        type: 'button',
        onClick: act(() => arm('end', requestEndGame)),
      }, state.confirm === 'end' ? t('endConfirm') : t('endGame')),
    ),
  );
}

function renderTally(row, maxVotes) {
  const isImposter = state.imposterIds.includes(row.id);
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
  const crew = state.players.filter((player) => !state.imposterIds.includes(player.id));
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
  const targets = state.imposterIds.map((_, index) => 304 + (index - (state.imposterIds.length - 1) / 2) * 38);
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
    ball.style.setProperty('--tx', (targets[index % targets.length] - handX) + 'px');
    ball.style.setProperty('--ty', (118 - handY) + 'px');
    drawing.append(ball);
  });
  targets.forEach((x) => {
    drawing.append(svgNode('g', { class: 'figure imposter', transform: 'translate(' + x + ' 92)' },
      svgNode('polygon', { class: 'hat', points: '-16,18 0,-6 16,18' }),
      svgNode('circle', { class: 'head', cx: 0, cy: 24, r: 15 }),
      svgNode('rect', { class: 'body', x: -16, y: 36, width: 32, height: 42, rx: 10 }),
    ));
  });
  drawing.append(drift);
  scene.append(drawing);
  return scene;
}

function revealImposters() {
  return h('p', { class: 'reveal-who' }, t(state.imposterIds.length > 1 ? 'revealMany' : 'revealWho'),
    h('strong', { translate: 'no' }, joinNames(state.imposterIds)), '.');
}

function renderGuess() {
  const team = state.imposterIds.length > 1;
  return screen('guess-screen',
    h('p', { class: 'brand' }, t('brand')),
    roundsLeftNote(),
    snowScene('ready'),
    h('h1', { class: 'headline' }, t(team ? 'guessTeamTitle' : 'guessTitle')),
    revealImposters(),
    h('p', { class: 'note' }, team ? t('guessTeamNote') : t('guessNote', { name: nameOf(state.imposterIds[0]) })),
    h('p', { class: 'note' }, t('guessPrompt')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(() => finishGuess(true)) }, t('guessYes')),
      h('button', { class: 'btn ghost', type: 'button', onClick: act(() => finishGuess(false)) }, t('guessNo')),
    ),
  );
}

function renderDecision(vote, index) {
  const rows = vote.counts.slice().sort((left, right) => right.votes - left.votes || seatOf(left.id) - seatOf(right.id));
  const label = t(vote.runoff ? 'secondVote' : 'votes');
  return [
    h('h2', { class: 'tally-title' }, state.imposterIds.length > 1 ? (index + 1) + '. ' + label : label),
    vote.easyTarget ? h('p', { class: 'note' }, t('easyTarget')) : null,
    h('div', { class: 'tally-list' }, rows.map((row) => renderTally(row, rows[0].votes))),
  ];
}

function renderResult() {
  const outcome = currentOutcome();
  const sceneMode = outcome.guessed === true ? 'fall' : outcome.guessed === false ? 'throw' : '';
  const winner = state.imposterIds.length > 1 ? 'impostersWin' : 'imposterWins';
  return screen(outcome.imposterWon ? 'result-screen escaped' : 'result-screen caught',
    h('p', { class: 'brand' }, t('brand')),
    roundsLeftNote(),
    sceneMode ? snowScene(sceneMode) : null,
    h('h1', { class: outcome.imposterWon ? 'headline escaped' : 'headline caught' },
      t(outcome.imposterWon ? winner : 'playersWin')),
    h('p', { class: 'note' }, resultDetail(outcome)),
    revealImposters(),
    outcome.perfect.length ? [
      h('p', { class: 'stamp perfect' }, t('perfectEscape')),
      h('p', { class: 'bonus' }, t('perfectBonus', { names: joinNames(outcome.perfect) })),
    ] : null,
    h('article', { class: 'secret-card reveal' },
      h('p', { class: 'eyebrow' }, t('theWord')),
      h('p', { class: 'hint', translate: 'no' }, state.hint),
      h('p', { class: 'word', translate: 'no' }, state.word),
    ),
    outcome.decisions.map(renderDecision),
    h('h2', { class: 'tally-title' }, t('points')),
    renderScoreboard(outcome.decisions),
    scoreNotice(),
    renderResultActions(),
  );
}

function resultAddPlayer() {
  if (state.players.length >= MAX_PLAYERS) return h('p', { class: 'note' }, t('fullTable'));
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
  });
  input.addEventListener('input', () => {
    state.draft = input.value;
  });
  const form = h('form', { class: 'add-row' },
    input,
    h('button', { class: 'btn primary add', type: 'submit' }, t('add')),
  );
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    act(() => addPlayer(input.value))();
    if (state.players.length < MAX_PLAYERS) document.querySelector('.name-field')?.focus();
  });
  return [
    h('p', { class: 'note' }, t('addDuringGame')),
    form,
    state.formError ? h('p', { class: 'status alert', role: 'alert' }, t(state.formError)) : null,
  ];
}

function renderResultActions() {
  const pack = state.wordPacks?.find((item) => item.id === state.roundPackId);
  const done = competitionDone(pack);
  const more = h('div', { id: 'result-more', class: 'more-actions' },
    done ? h('p', { class: 'note' }, competitionDoneText(pack)) : null,
    h('button', { class: 'btn ghost', type: 'button', onClick: act(requestEndGame) }, t('editPlayers')),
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
    done
      ? h('button', { class: 'btn primary', type: 'button', onClick: act(requestEndGame) }, t('packFinished'))
      : h('button', { class: 'btn primary', type: 'button', onClick: act(startRound) }, t('nextRound')),
  );
  bindResultDrawer(drawer, handle, more);
  return [resultAddPlayer(), drawer];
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

function renderScoreboard(decisions) {
  const rows = roundRoster().slice().sort((left, right) => {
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
      const choices = decisions.map(vote => vote.choices[vote.voters.indexOf(player.id)]).filter(id => id != null);
      return h('div', { class: 'score-row' },
        h('span', { class: 'who', translate: 'no' },
          player.name,
          h('span', { class: 'voted' }, t('voted', { name: choices.map(nameOf).join(' → ') })),
        ),
        h('span', { class: gained > 0 ? 'num gain' : 'num zero' }, '+' + formatPoints(gained)),
        h('span', { class: 'num' }, formatPoints(sessionScore(player.name))),
      );
    }),
  );
}

function openBoard() {
  state.confirm = null;
  state.boardPackId = state.phase === 'result' ? state.roundPackId : null;
  state.phase = 'board';
  state.remoteBoard = null;
  state.boardStatus = 'readingSheet';
  save();
  render();
  refreshBoard();
}

function packLabel(id) {
  const pack = state.wordPacks?.find(item => item.id === id);
  if (pack) return pack.label;
  return id === 'builtin' ? t('builtinPack') : id.replace(/^words_/, '').replace(/_/g, ' ');
}

function boardPicker(packBoards, selected) {
  const packs = new Map([[null, { id: null, label: t('totalScores') }]]);
  for (const pack of state.wordPacks || []) packs.set(pack.id, pack);
  for (const id of [...Object.keys(packBoards), selected]) {
    if (packs.has(id)) continue;
    packs.set(id, { id, label: packLabel(id), competition: packBoards[id]?.competition });
  }
  function choose(id) {
    state.boardPackId = id;
    render();
  }
  return h('div', { class: 'pack-list', role: 'group', 'aria-label': t('leaderboard') },
    Array.from(packs.values(), (pack) => packButton(pack, selected, choose)),
  );
}

function renderPackReset(packId) {
  const input = h('input', {
    class: 'pair-field', type: 'password', required: true, autofocus: true,
    autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false',
  });
  const status = h('p', { class: 'status alert', role: 'status' });
  const cancel = h('button', { type: 'button', class: 'btn ghost' }, t('cancel'));
  const submit = h('button', { type: 'submit', class: 'btn reset-confirm' }, t('resetConfirm'));
  const form = h('form', { class: 'choices' },
    h('h2', { id: 'reset-title' }, t('resetPackTitle', { name: packLabel(packId) })),
    h('p', { class: 'note' }, t('resetPackNote')),
    h('label', { class: 'feedback-block' }, t('password'), input),
    status,
    h('div', { class: 'action-row' }, cancel, submit),
  );
  const dialog = h('dialog', { class: 'reset-dialog', 'aria-labelledby': 'reset-title' }, form);
  cancel.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    form.reset();
    status.textContent = '';
  });
  dialog.addEventListener('cancel', event => {
    if (submit.disabled) event.preventDefault();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    input.disabled = cancel.disabled = submit.disabled = true;
    status.textContent = t('resetPending');
    let result;
    try {
      const request = ImposterSheet.send({ resetPack: true, packId, password: input.value });
      input.value = '';
      result = await request;
    } catch {
      result = null;
    }
    if (result?.ok) {
      dialog.close();
      refreshBoard();
      render();
      return;
    }
    input.disabled = cancel.disabled = submit.disabled = false;
    const error = result?.error;
    status.textContent = t(error === 'wrongPassword' || error === 'resetNotConfigured' ? error : 'resetFailed');
    input.focus();
  });
  return [
    h('button', { class: 'btn text', type: 'button', onClick: () => dialog.showModal() }, t('resetPack')),
    dialog,
  ];
}

function renderBoard() {
  const board = state.remoteBoard || { players: {}, history: [] };
  const packs = board.packBoards;
  const selected = packs ? state.boardPackId || null : null;
  const pack = selected && (packs[selected] || state.wordPacks?.find((item) => item.id === selected));
  const competition = pack?.competition;
  const leaders = selected ? (packs[selected]?.players || []).slice() : Object.values(board.players);
  leaders.sort((left, right) => right.points - left.points || left.name.localeCompare(right.name, LANGUAGE));
  let rank = 0;
  return screen('board-screen',
    h('p', { class: 'brand' }, t('brand')),
    screenHead(t('leaderboard'), requestEndGame),
    packs ? boardPicker(packs, selected) : null,
    state.remoteBoard && !packs ? h('p', { class: 'status alert' }, t('updateScoreScript')) : null,
    h('p', { class: 'note' }, t(competition ? 'competitionBoardNote' : selected ? 'packBoardNote' : 'boardNote')),
    state.boardStatus ? h('p', { class: 'status alert', role: 'status' }, t(state.boardStatus)) : null,
    leaders.length
      ? h('div', { class: 'scoreboard' }, leaders.map((player, index) => {
        if (!index || player.points !== leaders[index - 1].points) rank = index + 1;
        return h('div', { class: competition ? 'score-row competition-row' : 'score-row board-row' },
          h('span', { class: 'who', translate: 'no' }, rank + '. ' + player.name),
          competition ? h('span', { class: 'group-size' }, player.groupSize ? t('groupSize', { n: player.groupSize }) : '') : null,
          h('span', { class: 'num' }, formatPoints(player.points)),
        );
      }))
      : null,
    !leaders.length && !state.boardStatus
      ? h('p', { class: 'note' }, t(selected ? 'noPackScores' : 'noRounds'))
      : null,
    !selected && board.history.length
      ? h('h2', { class: 'tally-title' }, t('recent'))
      : null,
    selected ? null : h('div', { class: 'history' }, board.history.map((item) => h('div', { class: 'history-item' },
      h('p', { class: 'history-title' }, item.imposterWon ? t('gotAway') : t('caught')),
      h('p', { class: 'note' }, (item.scores || []).map((score) => score.name + ' +' + formatPoints(score.points)).join(' · ')),
    ))),
    selected && leaders.length > 0 && !state.boardStatus && board.canResetPack
      ? h('div', { class: 'actions' }, renderPackReset(selected))
      : null,
  );
}

function renderError() {
  return screen('error-screen',
    h('p', { class: 'brand' }, t('brand')),
    h('h1', { class: 'headline' }, t('broke')),
    h('p', { class: 'note' }, t('roundProblem')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn primary', type: 'button', onClick: act(requestEndGame) }, t('endGame')),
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
  if (saved && typeof saved.playId === 'string' && saved.playId && state.wordPackId) {
    savePackPlay(state.wordPackId, saved.playId);
  }
  if (saved) save();
  if (state.phase === 'board') state.boardStatus = 'readingSheet';
  render();
  if (state.phase === 'board') refreshBoard();
  if (state.phase !== 'setup' && ImposterSheet.url()) refreshWords();
}

boot();
