/**
 * Pure checks for what an admin sends (FR6). No I/O, so every rule is unit-tested directly.
 * Unknown fields are refused, so a typo like `is_active` fails loudly instead of doing nothing.
 */

export const CAPACITY_MAX = 400; // a long double-articulated tram; more is a typo

export interface VehicleFields {
  label: string;
  plateNumber: string;
  capacity: number;
  trackerId: string;
  isActive: boolean;
}

export type Checked<T> = { ok: true; value: T } | { ok: false; errors: string[] };

type Rule = (value: unknown) => string | null; // null = fine

const text =
  (max: number, pattern?: RegExp, hint?: string): Rule =>
  (v) => {
    if (typeof v !== 'string' || v.trim() === '' || v.trim().length > max) {
      return `must be text of 1-${max} characters`;
    }
    return pattern && !pattern.test(v.trim())
      ? (hint ?? 'has characters that are not allowed')
      : null;
  };

const VEHICLE_RULES: Record<keyof VehicleFields, Rule> = {
  label: text(40),
  plateNumber: text(20),
  capacity: (v) =>
    Number.isInteger(v) && (v as number) >= 1 && (v as number) <= CAPACITY_MAX
      ? null
      : `must be a whole number from 1 to ${CAPACITY_MAX}`,
  trackerId: text(64, /^[A-Za-z0-9._-]+$/, 'may only use letters, digits, ".", "_" and "-"'),
  isActive: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
};

/**
 * Checks a new vehicle (`partial: false`: all fields but isActive required) or a change to one
 * (`partial: true`: at least one field). Text is trimmed.
 */
export function checkVehicle(body: unknown, partial: true): Checked<Partial<VehicleFields>>;
export function checkVehicle(body: unknown, partial: false): Checked<VehicleFields>;
export function checkVehicle(body: unknown, partial: boolean): Checked<Partial<VehicleFields>> {
  const required = partial ? [] : ['label', 'plateNumber', 'capacity', 'trackerId'];
  return checkFields(body, VEHICLE_RULES, required, 'vehicle');
}

/** What an admin may change on a route. The rest (stops, shape, type) comes from the GTFS feed. */
export interface RouteFields {
  shortName: string;
  longName: string | null;
  color: string | null;
  isActive: boolean;
}

const orNull =
  (rule: Rule): Rule =>
  (v) =>
    v === null ? null : rule(v);

const ROUTE_RULES: Record<keyof RouteFields, Rule> = {
  shortName: text(20),
  longName: orNull(text(120)),
  color: orNull(text(7, /^#[0-9a-fA-F]{6}$/, 'must look like #1a2b3c')),
  isActive: VEHICLE_RULES.isActive,
};

/** Checks a change to a route: at least one field. null clears longName or color. */
export function checkRouteChange(body: unknown): Checked<Partial<RouteFields>> {
  return checkFields(body, ROUTE_RULES, [], 'route');
}

/**
 * Runs `rules` over a JSON object: refuses unknown fields, names missing `required` ones, trims
 * text. With no required fields it is a change, so it needs at least one field.
 */
function checkFields(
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

/** Postgres unique-constraint name -> the field the admin typed, for a 409 they can act on. */
export const UNIQUE_FIELDS: Record<string, keyof VehicleFields> = {
  vehicles_label_unique: 'label',
  vehicles_plate_number_unique: 'plateNumber',
  vehicles_tracker_id_unique: 'trackerId',
};

/** The Postgres error behind a failed query; Drizzle wraps it in `cause`. */
export function pgError(err: unknown): { code?: string; constraint?: string } {
  const e = err as { code?: string; constraint?: string; cause?: unknown };
  return e?.code ? e : ((e?.cause as { code?: string; constraint?: string }) ?? {});
}
