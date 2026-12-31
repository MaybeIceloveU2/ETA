import { useCrowdingHistory } from '../api';
import { CROWDING_TEXT, crowdingSummary, hourLabel, localHour } from '../lib/format';

interface Props {
  routeId: string | null;
  direction: 0 | 1 | null;
  now: number;
}

const AXIS_HOURS = [0, 6, 12, 18];

/** How full this line usually is at each hour of the day (UC003 history). */
export function CrowdingHistory({ routeId, direction, now }: Props) {
  const history = useCrowdingHistory(routeId, direction);
  if (!routeId) return null;

  if (history.status !== 'ready') {
    return (
      <p className="history__note">
        {history.status === 'loading'
          ? 'Loading crowding history…'
          : 'Crowding history could not be loaded.'}
      </p>
    );
  }

  const { hours, days, timezone } = history.data;
  const current = localHour(now, timezone);

  return (
    <figure className="history">
      <figcaption className="history__title">Usually on this line</figcaption>
      <p className="history__summary">{crowdingSummary(hours, current)}</p>
      <ol className="history__bars" aria-label={`Typical crowding per hour, last ${days} days`}>
        {hours.map((h) => {
          const text =
            h.occupancy === null
              ? `${hourLabel(h.hour)}: not enough data`
              : `${hourLabel(h.hour)}: ${CROWDING_TEXT[h.level]}, ${Math.round(h.occupancy * 100)} % full`;
          return (
            <li
              key={h.hour}
              className={`history__hour ${h.hour === current ? 'is-now' : ''}`}
              title={text}
            >
              <span
                className={`history__bar history__bar--${h.level}`}
                style={
                  h.occupancy === null
                    ? undefined
                    : { height: `${Math.max(6, Math.min(h.occupancy, 1) * 100)}%` }
                }
                aria-hidden="true"
              />
              <span className="visually-hidden">{text}</span>
            </li>
          );
        })}
      </ol>
      <div className="history__axis" aria-hidden="true">
        {AXIS_HOURS.map((hour) => (
          <span key={hour} style={{ left: `${(hour / 24) * 100}%` }}>
            {hourLabel(hour)}
          </span>
        ))}
      </div>
    </figure>
  );
}
