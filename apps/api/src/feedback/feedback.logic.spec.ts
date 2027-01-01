import { describe, expect, it } from 'vitest';
import {
  checkFeedback,
  checkFeedbackQuery,
  checkStatusChange,
  decodeCursor,
  encodeCursor,
  feedbackHourKey,
} from './feedback.logic.js';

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

describe('cursor', () => {
  const cursor = {
    createdAt: '2026-12-31 18:00:00.123456+00',
    id: '0b6f1d2e-3c4a-4b5c-8d9e-0f1a2b3c4d5e',
  };

  it('comes back exactly as it went out, microseconds included', () => {
    expect(decodeCursor(encodeCursor(cursor))).toEqual(cursor);
  });

  it.each([
    ['not base64 at all!'],
    [Buffer.from('2026-12-31|not-a-uuid').toString('base64url')],
    [Buffer.from(`yesterday|${cursor.id}`).toString('base64url')],
    [Buffer.from(`${cursor.createdAt}|${cursor.id}|x`).toString('base64url')],
  ])('refuses %s', (value) => {
    expect(decodeCursor(value)).toBeNull();
  });
});

describe('checkFeedbackQuery', () => {
  it('defaults to 100 newest of every status', () => {
    expect(checkFeedbackQuery({})).toEqual({ ok: true, value: { limit: 100 } });
  });

  it('takes status, line, cursor and limit', () => {
    const before = encodeCursor({
      createdAt: '2026-12-31 18:00:00+00',
      id: '0b6f1d2e-3c4a-4b5c-8d9e-0f1a2b3c4d5e',
    });
    const result = checkFeedbackQuery({ status: 'open', routeId: 'r96', before, limit: '20' });
    expect(result.ok && result.value).toMatchObject({ status: 'open', routeId: 'r96', limit: 20 });
  });

  it.each([
    [{ status: 'done' }, 'status must be one of open, in_review, resolved'],
    [{ routeId: '' }, 'routeId must be text of 1-100 characters'],
    [{ before: 'abc' }, 'before must be a nextBefore value from an earlier page'],
    [{ limit: '0' }, 'limit must be a whole number from 1 to 100'],
    [{ limit: '101' }, 'limit must be a whole number from 1 to 100'],
    [{ limit: '2.5' }, 'limit must be a whole number from 1 to 100'],
    [{ status: ['open', 'resolved'] }, 'status must be one of open, in_review, resolved'],
  ])('refuses %j', (query, message) => {
    const result = checkFeedbackQuery(query);
    expect(!result.ok && result.errors).toEqual([message]);
  });
});

describe('checkStatusChange', () => {
  it('accepts each status and nothing else', () => {
    for (const status of ['open', 'in_review', 'resolved']) {
      expect(checkStatusChange({ status }).ok).toBe(true);
    }
    expect(checkStatusChange({ status: 'closed' }).ok).toBe(false);
    expect(checkStatusChange({}).ok).toBe(false);
    expect(checkStatusChange({ status: 'open', comment: 'edited' }).ok).toBe(false);
  });
});
