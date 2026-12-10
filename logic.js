(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.ImposterLogic = api;
})(globalThis, function () {
  'use strict';

  // Most votes names the suspect. Players win only when that person is the
  // imposter. A tie that includes the imposter is voted again. Any other tie,
  // or a second tie, means the imposter gets away.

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
  function drawWord(pack, memory, nextInt) {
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
    let fresh = entries.filter((entry) => !used.has(entry.key));
    if (!fresh.length) {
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
    return {
      hint: pick.hint,
      word: pick.word,
      key: pick.key,
      usedKeys: words,
      memory: { words: words, hints: nextHints.concat(pick.hint) },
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

  function settleCounts(playerIds, counts, tiebreakIds, tieCounts, imposterId) {
    const first = judgeCounts(playerIds, counts);
    if (first.sum !== playerIds.length) throw new Error('Vote is incomplete');
    if (first.kind === 'decided') {
      return {
        usedTiebreak: false,
        reason: 'vote',
        imposterWon: first.winnerId !== imposterId,
        counts: first.counts,
      };
    }
    if (!first.tiedIds.includes(imposterId)) {
      return {
        usedTiebreak: false,
        reason: 'miss',
        imposterWon: true,
        counts: first.counts,
      };
    }
    if (!sameSet(first.tiedIds, tiebreakIds || [])) {
      throw new Error('Tiebreak does not match');
    }
    const second = judgeCounts(tiebreakIds, tieCounts || []);
    if (second.sum !== playerIds.length) throw new Error('Vote is incomplete');
    if (second.kind === 'tie') {
      return {
        usedTiebreak: true,
        reason: 'tie',
        imposterWon: true,
        counts: second.counts,
      };
    }
    return {
      usedTiebreak: true,
      reason: 'vote',
      imposterWon: second.winnerId !== imposterId,
      counts: second.counts,
    };
  }

  function sameSet(left, right) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    const seen = new Set(right);
    return seen.size === right.length && left.every((id) => seen.has(id));
  }

  function escapePoints(playerCount) {
    if (!Number.isInteger(playerCount) || playerCount < 2) throw new Error('players');
    return Math.round((playerCount / 2) * 10) / 10;
  }

  function playerRoundPoints(playerCount, isImposter, imposterWon, votedCorrectly) {
    if (isImposter) return imposterWon ? escapePoints(playerCount) : 0;
    if (!votedCorrectly) return 0;
    return imposterWon ? 0.5 : 1;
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
    settleCounts: settleCounts,
    escapePoints: escapePoints,
    playerRoundPoints: playerRoundPoints,
    publicPhase: publicPhase,
  };
});
