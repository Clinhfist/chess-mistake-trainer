// Планувальник SM-2
export const DAY = 864e5;
export function newCardFields() { return { ease: 2.5, interval: 0, reps: 0, due: 0, lapses: 0, reviews: 0 }; }
// q: 0-5 (5 — з першої спроби, 4 — з підказкою, 1 — помилка)
export function review(card, q, now = Date.now()) {
  const c = { ...card, reviews: (card.reviews || 0) + 1 };
  if (q < 3) { c.reps = 0; c.interval = 0; c.lapses = (c.lapses || 0) + 1; c.due = now; }
  else {
    c.reps = (card.reps || 0) + 1;
    c.interval = c.reps === 1 ? 1 : c.reps === 2 ? 6 : Math.round((card.interval || 1) * card.ease);
    c.due = now + c.interval * DAY;
  }
  c.ease = Math.max(1.3, card.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  return c;
}
export const statusOf = c => !c.reviews ? 'new' : c.interval >= 21 ? 'learned' : 'learning';
export const isDue = (c, now = Date.now()) => !c.reviews || c.due <= now;
