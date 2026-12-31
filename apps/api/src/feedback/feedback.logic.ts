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

// ---------- admin review (FR8, UC007) ----------

export const FEEDBACK_STATUSES = ['open', 'in_review', 'resolved'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const PAGE_MAX = 100;

/** Where the next page starts: just after this row, in (created_at, id) order. */
export interface Cursor {
  createdAt: string; // as Postgres prints it, so no microseconds are lost
  id: string;
}

export interface FeedbackQuery {
  status?: FeedbackStatus;
  routeId?: string;
  before?: Cursor;
  limit: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** timestamptz as Postgres prints it, e.g. 2026-12-31 18:00:00.123456+00 */
const PG_TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/;

/** Opaque to the client; only this API reads it back. */
export const encodeCursor = (c: Cursor) =>
  Buffer.from(`${c.createdAt}|${c.id}`).toString('base64url');

export function decodeCursor(value: string): Cursor | null {
  const [createdAt, id, extra] = Buffer.from(value, 'base64url').toString().split('|');
  if (extra !== undefined || !id || !UUID.test(id)) return null;
  if (!PG_TIMESTAMP.test(createdAt)) return null;
  return { createdAt, id };
}

/** Checks the list's query string: ?status=&routeId=&before=&limit= */
export function checkFeedbackQuery(query: Record<string, unknown>): Checked<FeedbackQuery> {
  const errors: string[] = [];
  const value: FeedbackQuery = { limit: PAGE_MAX };
  const { status, routeId, before, limit } = query;

  if (status !== undefined) {
    if (FEEDBACK_STATUSES.includes(status as FeedbackStatus)) {
      value.status = status as FeedbackStatus;
    } else errors.push(`status must be one of ${FEEDBACK_STATUSES.join(', ')}`);
  }
  if (routeId !== undefined) {
    if (typeof routeId === 'string' && routeId !== '' && routeId.length <= 100) {
      value.routeId = routeId;
    } else errors.push('routeId must be text of 1-100 characters');
  }
  if (before !== undefined) {
    const cursor = typeof before === 'string' ? decodeCursor(before) : null;
    if (cursor) value.before = cursor;
    else errors.push('before must be a nextBefore value from an earlier page');
  }
  if (limit !== undefined) {
    const n = Number(limit);
    if (typeof limit === 'string' && Number.isInteger(n) && n >= 1 && n <= PAGE_MAX)
      value.limit = n;
    else errors.push(`limit must be a whole number from 1 to ${PAGE_MAX}`);
  }
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

const STATUS_RULES: Record<'status', Rule> = {
  status: (v) =>
    FEEDBACK_STATUSES.includes(v as FeedbackStatus)
      ? null
      : `must be one of ${FEEDBACK_STATUSES.join(', ')}`,
};

/** PATCH body: { status }. Any status may follow any other, so an item can be reopened. */
export function checkStatusChange(body: unknown): Checked<{ status: FeedbackStatus }> {
  return checkFields(body, STATUS_RULES, ['status'], 'feedback') as Checked<{
    status: FeedbackStatus;
  }>;
}
