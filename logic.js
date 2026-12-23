(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.ImposterLogic = api;
})(globalThis, function () {
  'use strict';

  // Each vote must catch one imposter. A tie involving an imposter gets
  // one runoff. A miss or another tie lets the imposter team escape.

  function randomInt(n) {
    if (!Number.isInteger(n) || n <= 0 || n > 0xffffffff) {
      throw new Error('n');
    }
    if (!globalThis.crypto || !crypto.getRandomValues) {
      return Math.floor(Math.random() * n);
    }
    const limit = Math.floor(0x100000000 / n) * n;
    const buf = new Uint32Array(1);
    let value = limit;
    while (value >= limit) {
      crypto.getRandomValues(buf);
      value = buf[0];
    }
    return value % n;
  }

  function shuffle(items, nextInt) {
    const copy = items.slice();
    for (let index = copy.length - 1; index > 0; index -= 1) {
      const swap = nextInt(index + 1);
      const current = copy[index];
      copy[index] = copy[swap];
      copy[swap] = current;
    }
    return copy;
  }

  // 'random' shuffles the list and gives the start to someone else.
  // 'step' moves the first player to the end. A setting will choose later.
  function nextOrder(ids, mode, nextInt) {
    if (!Array.isArray(ids) || ids.length < 2) return Array.isArray(ids) ? ids.slice() : [];
    if (mode === 'step') return ids.slice(1).concat(ids[0]);
    const shuffled = shuffle(ids, nextInt);
    if (shuffled[0] === ids[0]) return shuffled.slice(1).concat(shuffled[0]);
    return shuffled;
  }

  function pickEntry(pack, previousKey, nextInt) {
    const entries = [];
    for (const group of pack) {
      for (const word of group.words) {
        entries.push({
          hint: group.hint,
          word: word,
          key: group.hint + '\n' + word,
        });
      }
    }
    if (!entries.length) throw new Error('No words');
    const fresh = entries.filter((entry) => entry.key !== previousKey);
    const pool = fresh.length ? fresh : entries;
    return pool[nextInt(pool.length)];
  }

  function rememberedWords(memory) {
    if (Array.isArray(memory)) {
      const words = memory.filter((key) => typeof key === 'string');
      const hints = [];
      words.forEach((key) => {
        const hint = key.split('\n')[0];
        if (hint && !hints.includes(hint)) hints.push(hint);
      });
      return { words: words, hints: hints };
    }
    if (!memory || typeof memory !== 'object') return { words: [], hints: [] };
    return {
      words: Array.isArray(memory.words) ? memory.words : [],
      hints: Array.isArray(memory.hints) ? memory.hints : [],
    };
  }

  // Unused hints come first. A hint returns with a different word only after
  // every hint that still has a word has been used. Words start over when none remain.
  // Competition once-mode plays each hint once. Word mode plays each word once and stops.
  function drawWord(pack, memory, nextInt, options) {
    const once = Boolean(options && options.once);
    const everyWord = Boolean(options && options.words);
    const entries = [];
    const seen = new Set();
    for (const group of pack) {
      if (!group || typeof group.hint !== 'string' || !Array.isArray(group.words)) continue;
      for (const word of group.words) {
        if (typeof word !== 'string' || !word) continue;
        const key = group.hint + '\n' + word;
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({ hint: group.hint, word: word, key: key });
      }
    }
    if (!entries.length) throw new Error('No words');
    const remembered = rememberedWords(memory);
    let usedWords = remembered.words.filter((key) => seen.has(key));
    let usedHints = remembered.hints.filter((hint) => typeof hint === 'string' && entries.some((entry) => entry.hint === hint));
    const used = new Set(usedWords);
    const usedWordText = new Set(usedWords.map((key) => key.split('\n').slice(1).join('\n').trim().toLowerCase()));
    let fresh = entries.filter((entry) => !used.has(entry.key));
    if (once && !everyWord) {
      fresh = fresh.filter((entry) => !usedHints.includes(entry.hint) && !usedWordText.has(entry.word.trim().toLowerCase()));
      if (!fresh.length) return null;
    } else if (once && everyWord) {
      fresh = fresh.filter((entry) => !usedWordText.has(entry.word.trim().toLowerCase()));
      if (!fresh.length) return null;
    } else if (!fresh.length) {
      fresh = entries;
      usedWords = [];
      usedHints = [];
    }
    const hintsLeft = new Set(fresh.map((entry) => entry.hint));
    usedHints = usedHints.filter((hint) => hintsLeft.has(hint));
    let pool = fresh.filter((entry) => !usedHints.includes(entry.hint));
    let nextHints = usedHints;
    if (!pool.length) {
      pool = fresh;
      nextHints = [];
    }
    const pick = pool[nextInt(pool.length)];
    const words = usedWords.concat(pick.key);
    const hints = once && !everyWord
      ? remembered.hints.filter((hint) => typeof hint === 'string').concat(pick.hint)
      : nextHints.concat(pick.hint);
    return {
      hint: pick.hint,
      word: pick.word,
      key: pick.key,
      usedKeys: words,
      memory: { words: words, hints: hints },
    };
  }

  function judgeCounts(ids, values) {
    if (!Array.isArray(ids) || !Array.isArray(values) || values.length !== ids.length) {
      throw new Error('Vote is invalid');
    }
    if (new Set(ids).size !== ids.length) throw new Error('Vote is invalid');
    const listed = [];
    const leaders = [];
    let top = -1;
    let sum = 0;
    ids.forEach((id, index) => {
      const votes = values[index];
      if (!Number.isInteger(votes) || votes < 0) throw new Error('Vote is invalid');
      sum += votes;
      listed.push({ id: id, votes: votes });
      if (votes > top) {
        top = votes;
        leaders.length = 0;
        leaders.push(id);
      } else if (votes === top) {
        leaders.push(id);
      }
    });
    if (!leaders.length) throw new Error('Vote is invalid');
    if (leaders.length === 1) {
      return { kind: 'decided', winnerId: leaders[0], counts: listed, sum: sum };
    }
    return { kind: 'tie', tiedIds: leaders.slice(), counts: listed, sum: sum };
  }

  function imposterLimits(n) {
    return { min: 1, max: n >= 8 ? 3 : n >= 5 ? 2 : 1, defaultCount: n >= 8 ? 2 : 1 };
  }

  // Replay the ordered votes so the current voter, runoff and exclusions are
  // identical during play, after undo and when restoring a saved round.
  function resolveVotes(ids, imposters, ballots, guess = '') {
    if (ids.length < 3 || !imposters.length || imposters.length > imposterLimits(ids.length).max ||
        new Set(imposters).size !== imposters.length || !imposters.every(id => ids.includes(id))) {
      throw new Error('Invalid imposters');
    }
    const caught = [];
    const decisions = [];
    let offset = 0;
    let reason = 'vote';
    while (caught.length < imposters.length) {
      const voters = ids.filter(id => !caught.includes(id));
      let candidates = voters;
      let runoff = false;
      while (true) {
        const choices = ballots.slice(offset, offset + voters.length);
        if (choices.some(id => !candidates.includes(id))) throw new Error('Invalid vote');
        const counts = candidates.map(id => choices.filter(target => target === id).length);
        if (choices.length < voters.length) {
          if (guess) throw new Error('Premature guess');
          return { phase: runoff ? 'tally-tie' : 'tally', voters, candidates, choices, counts, caught };
        }
        offset += voters.length;
        const vote = judgeCounts(candidates, counts);
        if (!runoff && vote.kind === 'tie' && vote.tiedIds.some(id => imposters.includes(id))) {
          candidates = vote.tiedIds;
          runoff = true;
          continue;
        }
        const caughtImposter = imposters.includes(vote.winnerId);
        const easyTarget = caughtImposter && voters.every((id, index) =>
          imposters.includes(id) || choices[index] === vote.winnerId);
        decisions.push({ voters, choices, counts: vote.counts, runoff, easyTarget });
        if (vote.kind === 'tie') reason = runoff ? 'tie' : 'miss';
        if (caughtImposter) caught.push(vote.winnerId);
        break;
      }
      if (caught.length < decisions.length) break;
    }
    if (offset !== ballots.length) throw new Error('Extra votes');
    const escaped = caught.length < imposters.length;
    if (guess && (escaped || !['yes', 'no'].includes(guess))) throw new Error('Invalid guess');
    if (!escaped && !guess) return { phase: 'guess', caught };
    const guessed = escaped ? null : guess === 'yes';
    const perfect = escaped ? imposters.filter(id => !ballots.includes(id)) : [];
    return {
      phase: 'result', caught, decisions, reason, guessed, perfect,
      imposterWon: escaped || guessed,
      usedTiebreak: decisions[decisions.length - 1].runoff,
    };
  }

  function scoreRound(ids, imposters, outcome) {
    if (outcome.phase !== 'result') throw new Error('Round is incomplete');
    // Base in tenths: 20 +/- 2 per regular player above/below four per imposter.
    // Keep the denominator until the end so fractional ratios round only once.
    const n = imposters.length;
    const adjustment = 2 * (ids.length - 5 * n);
    const imposterRate = outcome.guessed === null ? 110 : outcome.guessed ? 100 : 0;
    const voterRate = outcome.guessed === null ? 50 : outcome.guessed ? 75 : 100;
    const points = new Map();
    for (const id of ids) {
      if (imposters.includes(id)) {
        // A caught imposter keeps half the base when a teammate still escapes.
        const partial = outcome.guessed === null && outcome.caught.includes(id);
        const rate = partial ? 50 : outcome.perfect.includes(id) ? 125 : imposterRate;
        points.set(id, Math.round((20 * n - adjustment) * rate / (100 * n)) / 10);
      } else {
        let weightedHits = 0;
        for (const vote of outcome.decisions) {
          const choice = vote.choices[vote.voters.indexOf(id)];
          if (imposters.includes(choice)) weightedHits += vote.easyTarget ? 0.75 : 1;
        }
        const total = (20 * n + adjustment) * voterRate * weightedHits;
        points.set(id, Math.round(total / (100 * n * outcome.decisions.length)) / 10);
      }
    }
    return { points, imposterRate, voterRate };
  }

  function publicPhase(phase) {
    switch (phase) {
      case 'ready-card':
      case 'card':
        return 'pass-card';
      case 'talk':
        return 'tally';
      default:
        return phase;
    }
  }

  return {
    randomInt: randomInt,
    shuffle: shuffle,
    nextOrder: nextOrder,
    pickEntry: pickEntry,
    drawWord: drawWord,
    judgeCounts: judgeCounts,
    imposterLimits: imposterLimits,
    resolveVotes: resolveVotes,
    scoreRound: scoreRound,
    publicPhase: publicPhase,
  };
});
