const test = require('node:test');
const assert = require('node:assert/strict');
const { imposterLimits, resolveVotes, scoreRound, drawWord } = require('../logic.js');

const seats = n => Array.from({ length: n }, (_, i) => i + 1);
const votes = (n, id) => Array(n).fill(id);

function finish(n, imposters, ballots, guess) {
  const ids = seats(n);
  const outcome = resolveVotes(ids, imposters, ballots, guess);
  const { points } = scoreRound(ids, imposters, outcome);
  return { ...outcome, points };
}

test('five and six players can choose two imposters; three are available from eight', () => {
  for (let n = 3; n <= 10; n++) {
    const { max, defaultCount } = imposterLimits(n);
    assert.equal(max, [1, 1, 2, 2, 2, 3, 3, 3][n - 3]);
    assert.equal(defaultCount, n < 8 ? 1 : 2);
    for (let count = 1; count <= max; count++) {
      assert.equal(resolveVotes(seats(n), seats(count), []).phase, 'tally');
    }
    assert.throws(() => resolveVotes(seats(n), seats(max + 1), []));
  }
  assert.throws(() => resolveVotes(seats(8), [1, 1], []));
  assert.throws(() => resolveVotes(seats(8), [2, 9], []));
});

test('seven players, one imposter: all four outcomes and wrong votes', () => {
  const perfect = finish(7, [7], votes(7, 2));
  assert.deepEqual(perfect.perfect, [7]);
  assert.equal(perfect.points.get(7), 2);
  assert.equal(perfect.points.get(1), 0);

  const escape = finish(7, [7], [7, ...votes(6, 2)]);
  assert.deepEqual(escape.perfect, []);
  assert.equal(escape.points.get(7), 1.8);
  assert.equal(escape.points.get(1), 1.2);
  assert.equal(escape.points.get(2), 0);

  const caught = [7, 3, ...votes(5, 7)];
  for (const [guess, imposter, voter] of [['yes', 1.6, 1.8], ['no', 0, 2.4]]) {
    const result = finish(7, [7], caught, guess);
    assert.equal(result.imposterWon, guess === 'yes');
    assert.equal(result.points.get(7), imposter);
    assert.equal(result.points.get(1), voter);
    assert.equal(result.points.get(2), 0);
    assert.deepEqual(result.perfect, []);
  }
});

test('base points scale with regular players per imposter, not total group size', () => {
  for (const [n, count, imposter, voter] of [
    [3, 1, 2.6, 1.6], [5, 1, 2.2, 2], [5, 2, 2.8, 1.5],
    [6, 2, 2.6, 1.6], [8, 2, 2.4, 1.8], [10, 2, 2.2, 2], [8, 3, 2.7, 1.5],
  ]) {
    const imposters = seats(count);
    const escape = finish(n, imposters, [1, ...votes(n - 1, n)]);
    assert.equal(escape.points.get(1), imposter);
    const catches = imposters.flatMap((id, i) => {
      const choices = votes(n - i, id);
      choices[count - i] = n; // One regular player dissents, so the base rate applies.
      return choices;
    });
    const miss = finish(n, imposters, catches, 'no');
    assert.equal(miss.points.get(n), voter);
  }
});

test('unanimous regular voters earn 75% of their normal points, regardless of the imposter vote', () => {
  for (const target of [1, 7]) {
    const choices = [...votes(6, 7), target];
    const miss = finish(7, [7], choices, 'no');
    const guess = finish(7, [7], choices, 'yes');
    for (const id of seats(6)) {
      assert.equal(miss.points.get(id), 1.8);
      assert.equal(guess.points.get(id), 1.4);
    }
    assert.equal(miss.points.get(7), 0);
    assert.equal(guess.points.get(7), 1.6);
  }
});

test('votes split between imposters are not unanimous; only the second stage gets the reduction', () => {
  const first = [8, 8, 8, 8, 7, 7, 1, 1];
  const second = [...votes(6, 7), 1];
  const result = finish(8, [7, 8], [...first, ...second], 'no');
  assert.deepEqual(result.decisions.map(vote => vote.easyTarget), [false, true]);
  for (const id of seats(6)) assert.equal(result.points.get(id), 1.6);
});

test('a unanimous runoff gets the reduction even if the first ballot was split', () => {
  const result = finish(5, [5], [5, 5, 2, 2, 1, 5, 5, 5, 5, 2], 'no');
  assert.equal(result.decisions[0].easyTarget, true);
  assert.equal(result.points.get(1), 1.5);
});

test('only an imposter with zero votes across all stages gets the bonus', () => {
  const result = finish(8, [8, 7], [...votes(8, 8), ...votes(7, 2)]);
  assert.deepEqual(result.perfect, [7]);
  assert.equal(result.points.get(8), 1.1);
  assert.equal(result.points.get(7), 2.8);
  assert.equal(result.points.get(1), 0.3);
  const earlierVote = finish(8, [8, 7], [7, ...votes(7, 8), ...votes(7, 2)]);
  assert.deepEqual(earlierVote.perfect, []);
  assert.equal(earlierVote.points.get(8), 1.1);
  assert.equal(earlierVote.points.get(7), 2.4);
});

test('a caught imposter earns half the base when another imposter escapes', () => {
  const twoCaught = finish(8, [6, 7, 8], [...votes(8, 8), ...votes(7, 7), ...votes(6, 2)]);
  assert.deepEqual(twoCaught.caught, [8, 7]);
  assert.equal(twoCaught.imposterWon, true);
  assert.equal(twoCaught.points.get(8), 1.2);
  assert.equal(twoCaught.points.get(7), 1.2);
  assert.equal(twoCaught.points.get(6), 3.1);
  const allCaught = finish(8, [7, 8], [...votes(8, 8), ...votes(7, 7)], 'yes');
  assert.equal(allCaught.points.get(8), 2.2);
  assert.equal(allCaught.points.get(7), 2.2);
});

test('runoff replaces the scoring vote but cannot restore a lost perfect escape', () => {
  const tie = [5, 5, 2, 2, 1];
  const result = finish(5, [5], [...tie, ...votes(5, 2)]);
  assert.deepEqual(result.perfect, []);
  assert.equal(result.points.get(1), 0);
  assert.equal(result.points.get(5), 2.2);
  assert.equal(finish(5, [4], tie).reason, 'miss');
  const secondTie = finish(4, [1], [1, 1, 2, 2, 1, 2, 1, 2]);
  assert.equal(secondTie.reason, 'tie');
  assert.equal(secondTie.imposterWon, true);
});

test('three stages preserve seating order, restrict runoff, then allow just one shared guess', () => {
  const ids = [3, 1, 2, 8, 7, 6, 5, 4];
  const imposters = [1, 6, 4];
  const read = (ballots, guess) => resolveVotes(ids, imposters, ballots, guess);
  const first = votes(8, 1);
  const second = votes(7, 6);
  const tied = [...first, ...second, 4, 4, 4, 3, 3, 3];
  assert.throws(() => read([...first, 1]));
  assert.throws(() => read([...tied, 2]));
  assert.throws(() => read(tied, 'yes'));
  const runoff = read([...tied, 3]);
  assert.equal(runoff.phase, 'tally-tie');
  assert.deepEqual(runoff.voters, [3, 2, 8, 7, 5, 4]);
  assert.deepEqual(runoff.candidates, [3, 4]);
  assert.deepEqual(runoff.caught, [1, 6]);
  assert.deepEqual(read(tied).choices, []);

  const all = [...tied, 3, ...votes(5, 4)];
  assert.equal(read(all).phase, 'guess');
  assert.throws(() => read([...all, 4]));
  const result = read(all, 'yes');
  const { points } = scoreRound(ids, imposters, result);
  assert.equal(result.decisions.length, 3);
  assert.equal(points.get(3), 0.6); // Two unanimous catches, then a miss.
  assert.equal(points.get(2), 1.0); // Two unanimous catches and a correct runoff vote.
  for (const id of imposters) assert.equal(points.get(id), 2.5);
});

test('a competition pack plays each hint once and never repeats a word', () => {
  const pack = [
    { hint: 'Pää', words: ['Silmälasit', 'Lippis'] },
    { hint: 'Mielipide', words: ['Korianteri'] },
    { hint: 'Talvi', words: ['Lumisota'] },
  ];
  let memory = { words: [], hints: [] };
  const seenHints = [];
  const seenWords = [];
  for (let i = 0; i < 3; i++) {
    const pick = drawWord(pack, memory, () => 0, { once: true });
    seenHints.push(pick.hint);
    seenWords.push(pick.word);
    memory = pick.memory;
  }
  assert.equal(new Set(seenHints).size, 3);
  assert.equal(new Set(seenWords).size, 3);
  assert.equal(drawWord(pack, memory, () => 0, { once: true }), null);
  const again = drawWord(pack, memory, () => 0);
  assert.equal(typeof again.word, 'string');
});

test('a competition can play every word, returning a hint only with a new word', () => {
  const pack = [
    { hint: 'Pää', words: ['Silmälasit', 'Lippis'] },
    { hint: 'Mielipide', words: ['Korianteri', 'Ananas'] },
    { hint: 'Talvi', words: ['Lumisota', 'Pulkkamäki'] },
  ];
  let memory = { words: [], hints: [] };
  const seenHints = [];
  const seenWords = [];
  for (let i = 0; i < 6; i++) {
    const pick = drawWord(pack, memory, () => 0, { once: true, words: true });
    seenHints.push(pick.hint);
    seenWords.push(pick.word);
    memory = pick.memory;
  }
  assert.deepEqual(seenHints.slice(0, 3).sort(), ['Mielipide', 'Pää', 'Talvi']);
  assert.deepEqual(seenHints.slice(3).sort(), ['Mielipide', 'Pää', 'Talvi']);
  assert.equal(new Set(seenWords).size, 6);
  assert.equal(drawWord(pack, memory, () => 0, { once: true, words: true }), null);
});
