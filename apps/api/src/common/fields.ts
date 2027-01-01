/**
 * Shared checks for JSON bodies from clients: one rule per field, unknown fields refused, text
 * trimmed. Used by the admin (vehicles, routes) and by passenger feedback.
 */

export type Checked<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export type Rule = (value: unknown) => string | null; // null = fine

export const text =
  (max: number, pattern?: RegExp, hint?: string): Rule =>
  (v) => {
    if (typeof v !== 'string' || v.trim() === '' || v.trim().length > max) {
      return `must be text of 1-${max} characters`;
    }
    return pattern && !pattern.test(v.trim())
      ? (hint ?? 'has characters that are not allowed')
      : null;
  };

export const orNull =
  (rule: Rule): Rule =>
  (v) =>
    v === null ? null : rule(v);

/**
 * Runs `rules` over a JSON object: refuses unknown fields, names missing `required` ones, trims
 * text. With no required fields it is a change, so it needs at least one field.
 */
export function checkFields(
  body: unknown,
  rules: Record<string, Rule>,
  required: string[],
  noun: string,
): Checked<Record<string, unknown>> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { ok: false, errors: ['send a JSON object'] };
  }
  const input = body as Record<string, unknown>;
  const errors: string[] = [];
  const value: Record<string, unknown> = {};

  for (const key of Object.keys(input)) {
    if (!(key in rules)) errors.push(`${key} is not a ${noun} field`);
  }
  for (const [key, rule] of Object.entries(rules)) {
    const v = input[key];
    if (v === undefined) {
      if (required.includes(key)) errors.push(`${key} is required`);
      continue;
    }
    const problem = rule(v);
    if (problem) errors.push(`${key} ${problem}`);
    else value[key] = typeof v === 'string' ? v.trim() : v;
  }
  if (!required.length && errors.length === 0 && Object.keys(value).length === 0) {
    errors.push('send at least one field to change');
  }
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

/** The Postgres error behind a failed query; Drizzle wraps it in `cause`. */
export function pgError(err: unknown): { code?: string; constraint?: string } {
  const e = err as { code?: string; constraint?: string; cause?: unknown };
  return e?.code ? e : ((e?.cause as { code?: string; constraint?: string }) ?? {});
}
