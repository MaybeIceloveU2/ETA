import { type FormEvent, useCallback, useEffect, useState } from 'react';
import {
  type AdminRequest,
  type AdminVehicle,
  EMPTY_VEHICLE,
  type VehicleDraft,
  vehicleDraft,
  vehiclePayload,
} from './adminApi';
import { Problems } from './Problems';

type Editing = { mode: 'add' } | { mode: 'edit'; vehicle: AdminVehicle } | null;

/** Fleet management (FR6, UC006): list, add, edit, switch off and on, delete. */
export function VehiclesScreen({ request }: { request: AdminRequest }) {
  const [fleet, setFleet] = useState<AdminVehicle[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<Editing>(null);

  const load = useCallback(async () => {
    const result = await request<AdminVehicle[]>('GET', 'vehicles');
    if (result.ok) setFleet(result.data);
    else setProblems(result.messages);
  }, [request]);
  useEffect(() => void load(), [load]);

  /** Runs a change, then reloads the list so it always shows what the database holds. */
  const change = async (
    method: 'PATCH' | 'DELETE',
    vehicle: AdminVehicle,
    done: string,
    body?: object,
  ) => {
    setProblems([]);
    setNotice('');
    const result = await request(method, `vehicles/${vehicle.id}`, body);
    if (!result.ok) return setProblems(result.messages);
    setNotice(done);
    await load();
  };

  const toggle = (v: AdminVehicle) =>
    change(
      'PATCH',
      v,
      v.isActive
        ? `${v.label} switched off. Its tracker is refused from now on.`
        : `${v.label} switched on again.`,
      { isActive: !v.isActive },
    );

  const remove = (v: AdminVehicle) => {
    if (window.confirm(`Delete ${v.label}? This cannot be undone.`)) {
      void change('DELETE', v, `${v.label} deleted.`);
    }
  };

  const saved = async (message: string) => {
    setEditing(null);
    setProblems([]);
    setNotice(message);
    await load();
  };

  return (
    <section aria-labelledby="vehicles-title" className="admin__screen">
      <div className="admin__screen-head">
        <h2 id="vehicles-title">Vehicles</h2>
        {!editing && (
          <button
            type="button"
            className="admin__button"
            onClick={() => setEditing({ mode: 'add' })}
          >
            Add vehicle
          </button>
        )}
      </div>

      {editing && (
        <VehicleForm
          key={editing.mode === 'edit' ? editing.vehicle.id : 'add'}
          vehicle={editing.mode === 'edit' ? editing.vehicle : undefined}
          request={request}
          onSaved={saved}
          onCancel={() => setEditing(null)}
        />
      )}

      <p className="admin__notice" role="status">
        {notice}
      </p>
      <Problems messages={problems} />

      {fleet === null ? (
        <p className="admin__note">Loading vehicles…</p>
      ) : fleet.length === 0 ? (
        <p className="admin__note">No vehicles yet. Add the first one.</p>
      ) : (
        <div className="admin__table-wrap">
          <table className="admin__table">
            <caption className="visually-hidden">Vehicles in the fleet</caption>
            <thead>
              <tr>
                <th scope="col">Vehicle</th>
                <th scope="col">Plate</th>
                <th scope="col">Tracker</th>
                <th scope="col" className="admin__num">
                  Capacity
                </th>
                <th scope="col">Status</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {fleet.map((v) => (
                <tr key={v.id} className={v.isActive ? undefined : 'is-off'}>
                  <th scope="row">{v.label}</th>
                  <td data-label="Plate">{v.plateNumber}</td>
                  <td className="admin__code" data-label="Tracker">
                    {v.trackerId}
                  </td>
                  <td className="admin__num" data-label="Capacity">
                    {v.capacity}
                  </td>
                  <td data-label="Status">
                    <span className={`admin__status admin__status--${v.isActive ? 'on' : 'off'}`}>
                      {v.isActive ? 'In service' : 'Switched off'}
                    </span>
                  </td>
                  <td className="admin__actions">
                    <button
                      type="button"
                      className="admin__link"
                      onClick={() => setEditing({ mode: 'edit', vehicle: v })}
                      aria-label={`Edit ${v.label}`}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="admin__link"
                      onClick={() => void toggle(v)}
                      aria-label={`${v.isActive ? 'Switch off' : 'Switch on'} ${v.label}`}
                    >
                      {v.isActive ? 'Switch off' : 'Switch on'}
                    </button>
                    <button
                      type="button"
                      className="admin__link admin__link--danger"
                      onClick={() => remove(v)}
                      aria-label={`Delete ${v.label}`}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="admin__hint">
        A vehicle that has already reported positions cannot be deleted, because its history feeds
        arrival times and crowding. Switch it off instead.
      </p>
    </section>
  );
}

function VehicleForm({
  vehicle,
  request,
  onSaved,
  onCancel,
}: {
  vehicle?: AdminVehicle;
  request: AdminRequest;
  onSaved: (message: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<VehicleDraft>(vehicle ? vehicleDraft(vehicle) : EMPTY_VEHICLE);
  const [problems, setProblems] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const set = (field: keyof VehicleDraft) => (e: { target: { value: string } }) =>
    setDraft((d) => ({ ...d, [field]: e.target.value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    const result = vehicle
      ? await request('PATCH', `vehicles/${vehicle.id}`, vehiclePayload(draft))
      : await request('POST', 'vehicles', vehiclePayload(draft));
    setSending(false);
    if (!result.ok) return setProblems(result.messages);
    onSaved(vehicle ? `Changes to ${draft.label.trim()} saved.` : `${draft.label.trim()} added.`);
  };

  const title = vehicle ? `Edit ${vehicle.label}` : 'Add a vehicle';
  return (
    <form className="admin__form" onSubmit={submit} aria-label={title} noValidate>
      <h3>{title}</h3>
      <div className="admin__form-grid">
        <label className="admin__field">
          <span>Vehicle name</span>
          <input
            value={draft.label}
            onChange={set('label')}
            placeholder="BUS-150"
            required
            autoFocus
          />
        </label>
        <label className="admin__field">
          <span>Plate number</span>
          <input
            value={draft.plateNumber}
            onChange={set('plateNumber')}
            placeholder="P-BU 150"
            required
          />
        </label>
        <label className="admin__field">
          <span>Tracker serial number</span>
          <input
            value={draft.trackerId}
            onChange={set('trackerId')}
            placeholder="GPS-BU-0150"
            required
            spellCheck={false}
          />
        </label>
        <label className="admin__field">
          <span>Seats and standing places</span>
          <input
            value={draft.capacity}
            onChange={set('capacity')}
            type="number"
            inputMode="numeric"
            min={1}
            max={400}
            step={1}
            required
          />
        </label>
      </div>
      <Problems messages={problems} />
      <div className="admin__form-actions">
        <button type="submit" className="admin__button" disabled={sending}>
          {sending ? 'Saving…' : vehicle ? 'Save changes' : 'Add vehicle'}
        </button>
        <button type="button" className="admin__button admin__button--quiet" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
