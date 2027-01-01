/**
 * Pure helpers for the passenger feedback form (FR1). The API checks everything again; these only
 * give a clear message before sending and turn the API's answers into plain words.
 */

export type FeedbackCategory = 'service' | 'bug' | 'suggestion' | 'other';

export const CATEGORY_CHOICES: { value: FeedbackCategory; label: string; hint: string }[] = [
  { value: 'service', label: 'Bus or tram service', hint: 'Late, crowded, a missed stop' },
  { value: 'bug', label: 'Problem with this map', hint: 'Something is wrong or does not work' },
  { value: 'suggestion', label: 'Idea', hint: 'Something that could be better' },
  { value: 'other', label: 'Something else', hint: '' },
];

export const COMMENT_MIN = 3;
export const COMMENT_MAX = 1000;

export interface FeedbackDraft {
  category: FeedbackCategory | null;
  comment: string;
  /** Whether to attach the selected line and stop; the passenger can untick them */
  withRoute: boolean;
  withStop: boolean;
}

export const EMPTY_DRAFT: FeedbackDraft = {
  category: null,
  comment: '',
  withRoute: true,
  withStop: true,
};

export interface FeedbackAbout {
  routeId?: string;
  stopId?: string;
}

export interface FeedbackPayload {
  category: FeedbackCategory;
  comment: string;
  routeId?: string;
  stopId?: string;
}

export const OFFLINE_TEXT = "Can't reach the server. Check your connection and try again.";

/** What is still missing before the draft can be sent, or null. */
export function draftProblem(draft: FeedbackDraft): string | null {
  if (!draft.category) return 'Choose what your message is about.';
  const length = draft.comment.trim().length;
  if (length < COMMENT_MIN) return `Write at least ${COMMENT_MIN} characters.`;
  if (length > COMMENT_MAX) return `Shorten your message to ${COMMENT_MAX} characters.`;
  return null;
}

/** The body for POST /api/feedback. Call only when draftProblem() is null. */
export function feedbackPayload(draft: FeedbackDraft, about: FeedbackAbout): FeedbackPayload {
  return {
    category: draft.category as FeedbackCategory,
    comment: draft.comment.trim(),
    ...(draft.withRoute && about.routeId ? { routeId: about.routeId } : {}),
    ...(draft.withStop && about.stopId ? { stopId: about.stopId } : {}),
  };
}

/** API messages a passenger can act on, in their words */
const KNOWN_PROBLEMS: [string, string][] = [
  [
    'routeId is not a known line',
    'That line is no longer in the timetable. Untick it and send again.',
  ],
  [
    'stopId is not a known stop',
    'That stop is no longer in the timetable. Untick it and send again.',
  ],
  ['comment must be', `Write ${COMMENT_MIN} to ${COMMENT_MAX} characters.`],
];

/** What to tell the passenger after a refused message. */
export function feedbackErrorText(status: number, body: unknown): string {
  const message = (body as { message?: unknown } | null)?.message;
  if (status === 429) {
    return typeof message === 'string' ? message : 'Too many messages. Try again later.';
  }
  if (status === 400 && Array.isArray(message)) {
    const known = KNOWN_PROBLEMS.find(([start]) =>
      message.some((m) => typeof m === 'string' && m.startsWith(start)),
    );
    if (known) return known[1];
  }
  return `Sending failed: the server answered ${status}. Try again in a moment.`;
}
