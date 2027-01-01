import { useEffect, useState } from 'react';
import { LineBadge } from '../components/LineBadge';
import {
  type AdminFeedback,
  type AdminRequest,
  type AdminRoute,
  categoryWords,
  FEEDBACK_STATUSES,
  type FeedbackFilters,
  type FeedbackPage,
  feedbackPath,
  type FeedbackStatus,
  feedbackTime,
} from './adminApi';
import { Problems } from './Problems';

const STATUS_WORDS = Object.fromEntries(FEEDBACK_STATUSES.map((s) => [s.value, s.label])) as Record<
  FeedbackStatus,
  string
>;

/** Passenger feedback (FR8, UC007): read it, filter it, move it to in review or resolved. */
export function FeedbackScreen({ request }: { request: AdminRequest }) {
  const [filters, setFilters] = useState<FeedbackFilters>({ status: 'open', routeId: '' });
  const [items, setItems] = useState<AdminFeedback[] | null>(null);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [lines, setLines] = useState<AdminRoute[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    void request<AdminRoute[]>('GET', 'routes').then((r) => r.ok && setLines(r.data));
  }, [request]);

  // First page again whenever a filter changes; an older answer arriving late is ignored
  useEffect(() => {
    let current = true;
    setItems(null);
    void request<FeedbackPage>('GET', feedbackPath(filters)).then((result) => {
      if (!current) return;
      if (result.ok) {
        setItems(result.data.items);
        setNextBefore(result.data.nextBefore);
        setProblems([]);
      } else {
        setItems([]);
        setProblems(result.messages);
      }
    });
    return () => {
      current = false;
    };
  }, [request, filters]);

  const loadMore = async () => {
    setLoadingMore(true);
    const result = await request<FeedbackPage>('GET', feedbackPath(filters, nextBefore));
    setLoadingMore(false);
    if (!result.ok) return setProblems(result.messages);
    setItems((list) => [...(list ?? []), ...result.data.items]);
    setNextBefore(result.data.nextBefore);
  };

  const changeStatus = async (item: AdminFeedback, status: FeedbackStatus) => {
    setProblems([]);
    setNotice('');
    const result = await request<Pick<AdminFeedback, 'status' | 'updatedAt'>>(
      'PATCH',
      `feedback/${item.id}`,
      { status },
    );
    if (!result.ok) return setProblems(result.messages);
    // Stays in the list until the next reload, even if the filter no longer matches: less jumpy
    setItems((list) => (list ?? []).map((f) => (f.id === item.id ? { ...f, ...result.data } : f)));
    setNotice(
      `Message from ${feedbackTime(item.createdAt)} marked as ${STATUS_WORDS[status].toLowerCase()}.`,
    );
  };

  const lineById = new Map(lines.map((l) => [l.id, l]));
  const statusWord = filters.status ? STATUS_WORDS[filters.status].toLowerCase() + ' ' : '';

  return (
    <section aria-labelledby="feedback-title" className="admin__screen">
      <div className="admin__screen-head">
        <h2 id="feedback-title">Feedback</h2>
      </div>

      <div className="admin__filters">
        <label className="admin__field">
          <span>Status</span>
          <select
            value={filters.status}
            onChange={(e) =>
              setFilters((f) => ({ ...f, status: e.target.value as FeedbackFilters['status'] }))
            }
          >
            <option value="">All</option>
            {FEEDBACK_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="admin__field">
          <span>Line</span>
          <select
            value={filters.routeId}
            onChange={(e) => setFilters((f) => ({ ...f, routeId: e.target.value }))}
          >
            <option value="">All lines</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.shortName}
                {l.longName ? ` ${l.longName}` : ''}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p className="admin__notice" role="status">
        {notice}
      </p>
      <Problems messages={problems} />

      {items === null ? (
        <p className="admin__note">Loading feedback…</p>
      ) : items.length === 0 ? (
        <p className="admin__note">
          No {statusWord}feedback{filters.routeId ? ' for this line' : ''}. Messages passengers send
          from the live map appear here.
        </p>
      ) : (
        <ul className="feedback-list" aria-label="Feedback messages, newest first">
          {items.map((f) => {
            const line = f.routeId ? lineById.get(f.routeId) : undefined;
            return (
              <li key={f.id} className={`feedback-item feedback-item--${f.status}`}>
                <div className="feedback-item__head">
                  <span className="feedback-item__category">{categoryWords(f.category)}</span>
                  {line ? (
                    <LineBadge route={line} />
                  ) : (
                    f.routeShortName && <span>Line {f.routeShortName}</span>
                  )}
                  {f.stopName && <span>Stop {f.stopName}</span>}
                  <time className="feedback-item__time" dateTime={f.createdAt}>
                    {feedbackTime(f.createdAt)}
                  </time>
                </div>
                <p className="feedback-item__comment">{f.comment}</p>
                <label className="feedback-item__status">
                  <span>Status</span>
                  <select
                    value={f.status}
                    aria-label={`Status of the message from ${feedbackTime(f.createdAt)}`}
                    onChange={(e) => void changeStatus(f, e.target.value as FeedbackStatus)}
                  >
                    {FEEDBACK_STATUSES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            );
          })}
        </ul>
      )}

      {nextBefore && items && items.length > 0 && (
        <button
          type="button"
          className="admin__button admin__button--quiet"
          onClick={() => void loadMore()}
          disabled={loadingMore}
        >
          {loadingMore ? 'Loading…' : 'Show older messages'}
        </button>
      )}
      <p className="admin__hint">
        Feedback is anonymous: passengers cannot be answered, and no address or account is stored.
      </p>
    </section>
  );
}
