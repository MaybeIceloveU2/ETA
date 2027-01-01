/** Calls to /api/admin (FR6-FR8) and the small conversions the screens need. */
import { CATEGORY_CHOICES, type FeedbackCategory } from '../lib/feedback';
import { FALLBACK_ROUTE_COLOR } from '../lib/format';
import type { RouteType } from '../types';
import { OFFLINE_TEXT } from './session';

export interface AdminVehicle {
  id: string;
  label: string;
  plateNumber: string;
  capacity: number;
  currentLoad: number;
  trackerId: string;
  isActive: boolean;
  createdAt: string;
}

export interface AdminRoute {
  id: string;
  shortName: string;
  longName: string | null;
  type: RouteType;
  color: string | null;
  isActive: boolean;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; messages: string[] };

export type AdminRequest = <T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: object,
) => Promise<ApiResult<T>>;

/** The API names fields as in code; the forms name them like this. */
const FIELD_WORDS: Record<string, string> = {
  label: 'Vehicle name',
  plateNumber: 'Plate number',
  trackerId: 'Tracker serial number',
  capacity: 'Seats and standing places',
  shortName: 'Line number',
  longName: 'Name',
  color: 'Colour',
  isActive: 'Status',
};

/** "capacity must be …" -> "Seats and standing places must be …", "this trackerId" likewise. */
export function inFormWords(message: string): string {
  return message
    .replace(/^(\w+)(?= (?:is|must|may|has) )/, (key: string) => FIELD_WORDS[key] ?? key)
    .replace(/(?<=this )(\w+)$/, (key: string) => FIELD_WORDS[key]?.toLowerCase() ?? key);
}

/** The API's reasons as a list: Nest sends one string, or an array of them for a 400. */
export function apiErrorMessages(status: number, body: unknown): string[] {
  const message = (body as { message?: unknown } | null)?.message;
  if (Array.isArray(message) && message.every((m) => typeof m === 'string')) {
    return message.map(inFormWords);
  }
  if (typeof message === 'string') return [inFormWords(message)];
  return [`The server answered ${status}. Try again in a moment.`];
}

/**
 * A request function for the admin screens. On 401 (session expired or ended elsewhere) it calls
 * `onExpired`, so the app can show the login again instead of a confusing error.
 */
export function adminRequester(onExpired: () => void): AdminRequest {
  return async <T>(method: string, path: string, body?: object): Promise<ApiResult<T>> => {
    let response: Response;
    try {
      response = await fetch(`/api/admin/${path}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      return { ok: false, messages: [OFFLINE_TEXT] };
    }
    if (response.status === 401) {
      onExpired();
      return { ok: false, messages: ['Your login has ended. Log in again.'] };
    }
    const data: unknown =
      response.status === 204 ? undefined : await response.json().catch(() => null);
    return response.ok
      ? { ok: true, data: data as T }
      : { ok: false, messages: apiErrorMessages(response.status, data) };
  };
}

/** What the vehicle form holds: inputs give text, so capacity is a string until sent. */
export interface VehicleDraft {
  label: string;
  plateNumber: string;
  trackerId: string;
  capacity: string;
}

export const EMPTY_VEHICLE: VehicleDraft = {
  label: '',
  plateNumber: '',
  trackerId: '',
  capacity: '',
};

export const vehicleDraft = (v: AdminVehicle): VehicleDraft => ({
  label: v.label,
  plateNumber: v.plateNumber,
  trackerId: v.trackerId,
  capacity: String(v.capacity),
});

/** The API checks every field; an empty or broken capacity goes as null and gets its message. */
export const vehiclePayload = (d: VehicleDraft) => ({
  label: d.label,
  plateNumber: d.plateNumber,
  trackerId: d.trackerId,
  capacity: d.capacity.trim() === '' ? null : Number(d.capacity),
});

export interface RouteDraft {
  shortName: string;
  longName: string;
  color: string;
}

/** A colour input always has a value, so a route without its own colour starts at the fallback. */
export const shownColor = (r: Pick<AdminRoute, 'color' | 'type'>) =>
  (r.color ?? FALLBACK_ROUTE_COLOR[r.type]).toLowerCase();

export const routeDraft = (r: AdminRoute): RouteDraft => ({
  shortName: r.shortName,
  longName: r.longName ?? '',
  color: shownColor(r),
});

/** An empty long name clears it. The colour is sent only when changed, so the fallback is not saved. */
export function routePayload(d: RouteDraft, route: AdminRoute) {
  return {
    shortName: d.shortName,
    longName: d.longName.trim() === '' ? null : d.longName,
    ...(d.color.toLowerCase() !== shownColor(route) ? { color: d.color } : {}),
  };
}

// ---------- feedback review (FR8) ----------

export type FeedbackStatus = 'open' | 'in_review' | 'resolved';

export const FEEDBACK_STATUSES: { value: FeedbackStatus; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'in_review', label: 'In review' },
  { value: 'resolved', label: 'Resolved' },
];

export interface AdminFeedback {
  id: string;
  category: FeedbackCategory;
  comment: string;
  status: FeedbackStatus;
  createdAt: string;
  updatedAt: string;
  routeId: string | null;
  routeShortName: string | null;
  stopId: string | null;
  stopName: string | null;
}

export interface FeedbackPage {
  items: AdminFeedback[];
  nextBefore: string | null;
}

export interface FeedbackFilters {
  status: FeedbackStatus | '';
  routeId: string;
}

/** The list path for the filters; empty filters are left out. `before` asks for the next page. */
export function feedbackPath(filters: FeedbackFilters, before?: string | null): string {
  const query = new URLSearchParams();
  if (filters.status) query.set('status', filters.status);
  if (filters.routeId) query.set('routeId', filters.routeId);
  if (before) query.set('before', before);
  const text = query.toString();
  return text ? `feedback?${text}` : 'feedback';
}

/** The words the passenger picked, so admin and passenger name categories the same way. */
export const categoryWords = (category: FeedbackCategory) =>
  CATEGORY_CHOICES.find((c) => c.value === category)?.label ?? category;

/** "31 Dec 2026, 18:04" in Potsdam time, whatever the admin's own time zone. */
export const feedbackTime = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Europe/Berlin',
  }).format(new Date(iso));
