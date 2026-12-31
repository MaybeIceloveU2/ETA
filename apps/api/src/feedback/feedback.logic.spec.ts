import { describe, expect, it } from 'vitest';
import { checkFeedback, feedbackHourKey } from './feedback.logic.js';

describe('checkFeedback', () => {
  it('accepts category and comment, trims, and keeps an optional line and stop', () => {
    expect(
      checkFeedback({
        category: 'service',
        comment: '  96 was 10 min late  ',
        routeId: 'r96',
        stopId: 's1',
      }),
    ).toEqual({
      ok: true,
      value: { category: 'service', comment: '96 was 10 min late', routeId: 'r96', stopId: 's1' },
    });
  });

  it('allows null for line and stop, and leaving them out', () => {
    expect(checkFeedback({ category: 'bug', comment: 'Map is blank', routeId: null }).ok).toBe(
      true,
    );
    expect(checkFeedback({ category: 'bug', comment: 'Map is blank' }).ok).toBe(true);
  });

  it('keeps line breaks inside the comment', () => {
    const result = checkFeedback({ category: 'other', comment: 'Line one\nLine two' });
    expect(result.ok && result.value.comment).toBe('Line one\nLine two');
  });

  it.each([
    [{ comment: 'Too late' }, 'category is required'],
    [{ category: 'bug' }, 'comment is required'],
    [
      { category: 'complaint', comment: 'Too late' },
      'category must be one of bug, suggestion, service, other',
    ],
    [{ category: 'bug', comment: '  ok  ' }, 'comment must be text of 3-1000 characters'],
    [{ category: 'bug', comment: 'x'.repeat(1001) }, 'comment must be text of 3-1000 characters'],
    [{ category: 'bug', comment: 42 }, 'comment must be text of 3-1000 characters'],
    [{ category: 'bug', comment: 'Late', routeId: 96 }, 'routeId must be text of 1-100 characters'],
    [{ category: 'bug', comment: 'Late', email: 'a@b.c' }, 'email is not a feedback field'],
    [{ category: 'bug', comment: 'Late', status: 'resolved' }, 'status is not a feedback field'],
  ])('refuses %j', (body, message) => {
    const result = checkFeedback(body);
    expect(!result.ok && result.errors).toEqual([message]);
  });

  it('accepts exactly 3 and 1000 characters', () => {
    expect(checkFeedback({ category: 'bug', comment: 'abc' }).ok).toBe(true);
    expect(checkFeedback({ category: 'bug', comment: 'x'.repeat(1000) }).ok).toBe(true);
  });
});

describe('feedbackHourKey', () => {
  it('is the same within a clock hour and changes at the next', () => {
    const t = Date.UTC(2026, 11, 31, 17, 0, 0);
    expect(feedbackHourKey(t)).toBe(feedbackHourKey(t + 59 * 60_000));
    expect(feedbackHourKey(t)).not.toBe(feedbackHourKey(t + 60 * 60_000));
  });
});
