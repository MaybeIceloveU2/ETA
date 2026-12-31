/**
 * Pure rules for passenger feedback (FR1, UC001). No I/O, so they are unit-tested directly.
 * Why anonymous, what is stored and how spam is limited: docs/week6-plan.md, section 2.
 */
import { type Checked, checkFields, orNull, type Rule, text } from '../common/fields.js';

export const FEEDBACK_CATEGORIES = ['bug', 'suggestion', 'service', 'other'] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const COMMENT_MIN = 3;
export const COMMENT_MAX = 1000;

/** Per address bucket (IPv6 /64): enough for a real passenger, too few for a script. */
export const FEEDBACK_PER_ADDRESS = 5;
export const FEEDBACK_ADDRESS_WINDOW_S = 10 * 60;
/** Per IPv6 /48, so one customer with 65,536 /64s cannot use up the hourly total alone. */
export const FEEDBACK_PER_WIDE_PREFIX = 20;
/** For everyone together, so many addresses at once still cannot fill the table. */
export const FEEDBACK_PER_HOUR = 300;

export interface FeedbackInput {
  category: FeedbackCategory;
  comment: string;
  routeId?: string | null;
  stopId?: string | null;
}

const RULES: Record<keyof FeedbackInput, Rule> = {
  category: (v) =>
    FEEDBACK_CATEGORIES.includes(v as FeedbackCategory)
      ? null
      : `must be one of ${FEEDBACK_CATEGORIES.join(', ')}`,
  comment: (v) => {
    const length = typeof v === 'string' ? v.trim().length : 0;
    return length >= COMMENT_MIN && length <= COMMENT_MAX
      ? null
      : `must be text of ${COMMENT_MIN}-${COMMENT_MAX} characters`;
  },
  routeId: orNull(text(100)),
  stopId: orNull(text(100)),
};

export function checkFeedback(body: unknown): Checked<FeedbackInput> {
  return checkFields(body, RULES, ['category', 'comment'], 'feedback') as Checked<FeedbackInput>;
}

/** Foreign-key name -> the answer for an id that does not exist. */
export const UNKNOWN_REFERENCE: Record<string, string> = {
  feedback_route_id_routes_id_fk: 'routeId is not a known line',
  feedback_stop_id_stops_id_fk: 'stopId is not a known stop',
};

/** The address is only in Redis, for the length of the window; the database never stores it. */
export const feedbackAddressKey = (bucket: string) => `feedback-addr:${bucket}`;

/** One counter per clock hour for all passengers together. */
export const feedbackHourKey = (nowMs: number) => `feedback-hour:${Math.floor(nowMs / 3_600_000)}`;
