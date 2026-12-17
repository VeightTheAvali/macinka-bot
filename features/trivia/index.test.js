import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTriviaFeature } from './index.js';
import { answerRound, fromOpenTdb, leaderboard, makeRound } from './trivia.js';

const QUESTION = { category: 'Animals', difficulty: 'medium', question: 'Hearts of an octopus?', correct: '3', incorrect: ['1', '2', '8'] };

test('decodes Open Trivia DB questions', () => {
  const question = fromOpenTdb({
    category: 'Science%3A%20Computers', difficulty: 'easy', question: 'What%20does%20%22CPU%22%20stand%20for%3F',
    correct_answer: 'Central%20Processing%20Unit', incorrect_answers: ['A', 'B', 'C'],
  });
  assert.equal(question.question, 'What does "CPU" stand for?');
  assert.equal(question.category, 'Science: Computers');
});

test('scores answers once per person, with a first bonus and day streaks', () => {
  const scores = {};
  const day1 = makeRound(QUESTION, '2026-12-14', () => 0.5);
  const right = day1.correctIndex;
  const wrong = (right + 1) % 4;
  assert.equal(day1.choices[right], '3');
  assert.deepEqual(answerRound(day1, scores, 'a', right), { status: 'correct', points: 3, first: true, streak: 1 });
  assert.deepEqual(answerRound(day1, scores, 'a', right), { status: 'already' });
  assert.equal(answerRound(day1, scores, 'b', right).points, 2);
  assert.equal(answerRound(day1, scores, 'c', wrong).status, 'wrong');

  const day2 = makeRound(QUESTION, '2026-12-15', () => 0.5);
  assert.equal(answerRound(day2, scores, 'b', day2.correctIndex).streak, 2);
  const day4 = makeRound(QUESTION, '2026-12-17', () => 0.5);
  assert.equal(answerRound(day4, scores, 'b', day4.correctIndex).streak, 1, 'a missed day restarts the streak');
  assert.deepEqual(leaderboard(scores).map(([id]) => id), ['b', 'a', 'c']);
  assert.equal(scores.b.bestStreak, 2);
});

test('posts once a day after the post time and accepts button answers', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'trivia-'));
  try {
    const sent = [];
    const channel = {
      id: 'home',
      name: 'wordle',
      isTextBased: () => true,
      send: async payload => { sent.push(payload); return { id: `m${sent.length}` }; },
      messages: { fetch: async () => ({ edit: async () => {} }) },
      guild: { channels: { cache: { find: () => undefined } } },
    };
    let clock = new Date('2026-12-14T10:00:00Z'); // 11:00 in Prague
    const feature = await createTriviaFeature({ channels: { fetch: async () => channel } }, {
      statePath: path.join(dir, 's.json'), channelId: '', postTime: '12:00', random: () => 0.5,
      getQuestion: async () => QUESTION, now: () => clock,
    });
    await feature.checkSchedule();
    assert.equal(sent.length, 0);
    clock = new Date('2026-12-14T11:30:00Z');
    await feature.checkSchedule();
    await feature.checkSchedule();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].components[0].components.length, 4);

    const replies = [];
    const click = (userId, index, date = '2026-12-14') => feature.handleInteraction({
      isButton: () => true,
      customId: `trivia:${date}:${index}`,
      user: { id: userId },
      message: { id: 'm1', edit: async () => {} },
      reply: async payload => replies.push(payload.content),
    });
    click('a', feature.state.current.correctIndex);
    await new Promise(resolve => setTimeout(resolve, 10));
    click('a', 0);
    await new Promise(resolve => setTimeout(resolve, 10));
    click('b', 0, '2026-12-13');
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.match(replies[0], /Correct! \+3 pt \(first!\)/);
    assert.match(replies[1], /already answered/);
    assert.match(replies[2], /closed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a correct answer also earns Fur Points once', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'trivia-'));
  try {
    const channel = {
      id: 'home', name: 'wordle', isTextBased: () => true,
      send: async () => ({ id: 'm1' }),
      messages: { fetch: async () => ({ edit: async () => {} }) },
      guild: { channels: { cache: { find: () => undefined } } },
    };
    const awards = [];
    const furPoints = { award: async (...args) => (awards.push(args), 5) };
    const feature = await createTriviaFeature({ channels: { fetch: async () => channel } }, {
      statePath: path.join(dir, 's.json'), channelId: '', postTime: '12:00', random: () => 0.5,
      getQuestion: async () => QUESTION, now: () => new Date('2026-12-14T11:30:00Z'), furPoints,
    });
    await feature.checkSchedule();
    const replies = [];
    const click = (userId, index) => feature.handleInteraction({
      isButton: () => true,
      customId: `trivia:2026-12-14:${index}`,
      user: { id: userId },
      message: { id: 'm1', edit: async () => {} },
      reply: async payload => replies.push(payload.content),
    });
    const right = feature.state.current.correctIndex;
    click('a', right);
    await new Promise(resolve => setTimeout(resolve, 10));
    click('b', (right + 1) % 4);
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(awards, [['trivia', '2026-12-14', 'a']]);
    assert.match(replies[0], /\+5 Fur Points/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
