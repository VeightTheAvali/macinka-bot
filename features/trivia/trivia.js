export const POINTS = { easy: 1, medium: 2, hard: 3 };
export const FIRST_BONUS = 1;
export const LETTERS = ['A', 'B', 'C', 'D'];

export function shuffle(items, random = Math.random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Turns an Open Trivia DB result (encode=url3986) into our question shape.
export function fromOpenTdb(result) {
  const decode = value => decodeURIComponent(value);
  return {
    category: decode(result.category),
    difficulty: decode(result.difficulty),
    question: decode(result.question),
    correct: decode(result.correct_answer),
    incorrect: result.incorrect_answers.map(decode),
  };
}

export function makeRound(question, date, random = Math.random) {
  const choices = shuffle([question.correct, ...question.incorrect], random);
  return {
    date,
    category: question.category,
    difficulty: POINTS[question.difficulty] ? question.difficulty : 'medium',
    question: question.question,
    choices,
    correctIndex: choices.indexOf(question.correct),
    answers: {},
    correctUsers: [],
    messageId: null,
    channelId: null,
  };
}

export function previousDate(date) {
  return new Date(Date.parse(`${date}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

// Records an answer and returns { status, points } with status already|correct|wrong.
export function answerRound(round, scores, userId, choice) {
  if (Object.hasOwn(round.answers, userId)) return { status: 'already' };
  round.answers[userId] = choice;
  const score = scores[userId] ||= { points: 0, correct: 0, answered: 0, streak: 0, bestStreak: 0, lastCorrectDate: null };
  score.answered += 1;
  if (choice !== round.correctIndex) {
    score.streak = 0;
    return { status: 'wrong', points: 0 };
  }
  const first = round.correctUsers.length === 0;
  round.correctUsers.push(userId);
  const points = POINTS[round.difficulty] + (first ? FIRST_BONUS : 0);
  score.points += points;
  score.correct += 1;
  score.streak = score.lastCorrectDate === previousDate(round.date) ? score.streak + 1 : 1;
  score.bestStreak = Math.max(score.bestStreak, score.streak);
  score.lastCorrectDate = round.date;
  return { status: 'correct', points, first, streak: score.streak };
}

export function leaderboard(scores, limit = 10) {
  return Object.entries(scores)
    .filter(([, score]) => score.answered > 0)
    .sort(([idA, a], [idB, b]) => b.points - a.points || b.correct - a.correct || idA.localeCompare(idB))
    .slice(0, limit);
}
