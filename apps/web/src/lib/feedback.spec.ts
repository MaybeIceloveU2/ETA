import { describe, expect, it } from 'vitest';
import {
  draftProblem,
  EMPTY_DRAFT,
  feedbackErrorText,
  feedbackPayload,
  type FeedbackDraft,
} from './feedback';

const draft = (change: Partial<FeedbackDraft>): FeedbackDraft => ({ ...EMPTY_DRAFT, ...change });

describe('draftProblem', () => {
  it('asks for a category first, then enough text', () => {
    expect(draftProblem(draft({ comment: 'Bus was late' }))).toBe(
      'Choose what your message is about.',
    );
    expect(draftProblem(draft({ category: 'service', comment: '  ok  ' }))).toBe(
      'Write at least 3 characters.',
    );
    expect(draftProblem(draft({ category: 'service', comment: 'x'.repeat(1001) }))).toBe(
      'Shorten your message to 1000 characters.',
    );
    expect(draftProblem(draft({ category: 'service', comment: 'Bus was late' }))).toBeNull();
  });
});

describe('feedbackPayload', () => {
  const about = { routeId: 'r96', stopId: 's1' };

  it('trims the comment and attaches the selected line and stop', () => {
    expect(feedbackPayload(draft({ category: 'service', comment: ' Late \n' }), about)).toEqual({
      category: 'service',
      comment: 'Late',
      routeId: 'r96',
      stopId: 's1',
    });
  });

  it('leaves out what the passenger unticked or nothing is selected', () => {
    expect(
      feedbackPayload(draft({ category: 'bug', comment: 'Blank', withRoute: false }), about),
    ).toEqual({ category: 'bug', comment: 'Blank', stopId: 's1' });
    expect(feedbackPayload(draft({ category: 'bug', comment: 'Blank' }), {})).toEqual({
      category: 'bug',
      comment: 'Blank',
    });
  });
});

describe('feedbackErrorText', () => {
  it('passes on the limit message and explains a removed line or stop', () => {
    expect(feedbackErrorText(429, { message: 'Try again in 10 minutes.' })).toBe(
      'Try again in 10 minutes.',
    );
    expect(feedbackErrorText(429, null)).toBe('Too many messages. Try again later.');
    expect(feedbackErrorText(400, { message: ['routeId is not a known line'] })).toMatch(
      /line is no longer in the timetable/,
    );
    expect(feedbackErrorText(400, { message: ['stopId is not a known stop'] })).toMatch(
      /stop is no longer in the timetable/,
    );
    expect(feedbackErrorText(500, {})).toBe(
      'Sending failed: the server answered 500. Try again in a moment.',
    );
  });
});
