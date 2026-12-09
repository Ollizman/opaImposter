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
    return Math.round(((playerCount - 1) / 2) * 10) / 10;
  }

  function playerRoundPoints(playerCount, isImposter, imposterWon) {
    if (imposterWon) return isImposter ? escapePoints(playerCount) : 0;
    return isImposter ? 0 : 1;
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
    pickEntry: pickEntry,
    judgeCounts: judgeCounts,
    settleCounts: settleCounts,
    escapePoints: escapePoints,
    playerRoundPoints: playerRoundPoints,
    publicPhase: publicPhase,
  };
});
