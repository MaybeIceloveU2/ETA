import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { LineBadge } from '../components/LineBadge';
import {
  type AdminRequest,
  type AdminRoute,
  type RouteDraft,
  routeDraft,
  routePayload,
} from './adminApi';
import { Problems } from './Problems';

/** Route management (FR7): names, colour, and whether passengers see the line. */
export function RoutesScreen({ request }: { request: AdminRequest }) {
  const [lines, setLines] = useState<AdminRoute[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<AdminRoute | null>(null);

  const load = useCallback(async () => {
    const result = await request<AdminRoute[]>('GET', 'routes');
    if (result.ok) setLines(result.data);
    else setProblems(result.messages);
  }, [request]);
  useEffect(() => void load(), [load]);

  const toggle = async (r: AdminRoute) => {
    setProblems([]);
    setNotice('');
    const result = await request('PATCH', `routes/${encodeURIComponent(r.id)}`, {
      isActive: !r.isActive,
    });
    if (!result.ok) return setProblems(result.messages);
    setNotice(
      r.isActive
        ? `Line ${r.shortName} is hidden from passengers.`
        : `Line ${r.shortName} is shown to passengers again.`,
    );
    await load();
  };

  const saved = async (message: string) => {
    setEditing(null);
    setProblems([]);
    setNotice(message);
    await load();
  };

  return (
    <section aria-labelledby="routes-title" className="admin__screen">
      <div className="admin__screen-head">
        <h2 id="routes-title">Routes</h2>
      </div>

      {editing && (
        <RouteForm
          key={editing.id}
          route={editing}
          request={request}
          onSaved={saved}
          onCancel={() => setEditing(null)}
        />
      )}

      <p className="admin__notice" role="status">
        {notice}
      </p>
      <Problems messages={problems} />

      {lines === null ? (
        <p className="admin__note">Loading routes…</p>
      ) : lines.length === 0 ? (
        <p className="admin__note">No routes yet. Import them with npm run gtfs:import.</p>
      ) : (
        <div className="admin__table-wrap">
          <table className="admin__table">
            <caption className="visually-hidden">Bus and tram lines</caption>
            <thead>
              <tr>
                <th scope="col">Line</th>
                <th scope="col">Name</th>
                <th scope="col">Status</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {lines.map((r) => (
                <tr key={r.id} className={r.isActive ? undefined : 'is-off'}>
                  <th scope="row">
                    <LineBadge route={r} />
                  </th>
                  <td data-label="Name">
                    {r.longName ?? <span className="admin__faint">No name</span>}
                  </td>
                  <td data-label="Status">
                    <span className={`admin__status admin__status--${r.isActive ? 'on' : 'off'}`}>
                      {r.isActive ? 'Shown' : 'Hidden'}
                    </span>
                  </td>
                  <td className="admin__actions">
                    <button
                      type="button"
                      className="admin__link"
                      onClick={() => setEditing(r)}
                      aria-label={`Edit line ${r.shortName}`}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="admin__link"
                      onClick={() => void toggle(r)}
                      aria-label={`${r.isActive ? 'Hide' : 'Show'} line ${r.shortName}`}
                    >
                      {r.isActive ? 'Hide' : 'Show'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="admin__hint">
        Stops and the line's path come from the timetable data (GTFS). Importing it again puts back
        its names and colours, but keeps hidden lines hidden.
      </p>
    </section>
  );
}

function RouteForm({
  route,
  request,
  onSaved,
  onCancel,
}: {
  route: AdminRoute;
  request: AdminRequest;
  onSaved: (message: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<RouteDraft>(() => routeDraft(route));
  const [problems, setProblems] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const set = (field: keyof RouteDraft) => (e: { target: { value: string } }) =>
    setDraft((d) => ({ ...d, [field]: e.target.value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    const result = await request(
      'PATCH',
      `routes/${encodeURIComponent(route.id)}`,
      routePayload(draft, route),
    );
    setSending(false);
    if (!result.ok) return setProblems(result.messages);
    onSaved(`Changes to line ${draft.shortName.trim()} saved.`);
  };

  const title = `Edit line ${route.shortName}`;
  return (
    <form className="admin__form" onSubmit={submit} aria-label={title} noValidate>
      <h3>{title}</h3>
      <div className="admin__form-grid">
        <label className="admin__field">
          <span>Line number</span>
          <input value={draft.shortName} onChange={set('shortName')} required autoFocus />
        </label>
        <label className="admin__field admin__field--wide">
          <span>Name (optional)</span>
          <input
            value={draft.longName}
            onChange={set('longName')}
            placeholder="Hauptbahnhof - Campus"
          />
        </label>
        <label className="admin__field admin__field--colour">
          <span>Colour</span>
          <span className="admin__colour">
            <input type="color" value={draft.color} onChange={set('color')} />
            <LineBadge
              route={{ type: route.type, shortName: draft.shortName || '?', color: draft.color }}
            />
          </span>
        </label>
      </div>
      <Problems messages={problems} />
      <div className="admin__form-actions">
        <button type="submit" className="admin__button" disabled={sending}>
          {sending ? 'Saving…' : 'Save changes'}
        </button>
        <button type="button" className="admin__button admin__button--quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
