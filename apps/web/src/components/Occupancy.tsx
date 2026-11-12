import { CROWDING_ICONS, CROWDING_TEXT } from '../lib/format';
import type { CrowdingLevel } from '../types';

function Person({ filled }: { filled: boolean }) {
  return (
    <svg
      viewBox="0 0 10 16"
      width="9"
      height="14"
      aria-hidden="true"
      className={filled ? 'person is-filled' : 'person'}
    >
      <circle cx="5" cy="3.2" r="2.6" />
      <path d="M1 15.5V9.6C1 7.6 2.6 6.4 5 6.4s4 1.2 4 3.2v5.9z" />
    </svg>
  );
}

/** One to three people icons plus words (UC003). Colour supports the meaning, never carries it alone. */
export function Occupancy({ level, compact = false }: { level: CrowdingLevel; compact?: boolean }) {
  const filled = CROWDING_ICONS[level];
  return (
    <span className={`occupancy occupancy--${level}`} title={CROWDING_TEXT[level]}>
      <span className="occupancy__icons">
        {[0, 1, 2].map((i) => (
          <Person key={i} filled={i < filled} />
        ))}
      </span>
      <span className={compact ? 'visually-hidden' : 'occupancy__text'}>
        {CROWDING_TEXT[level]}
      </span>
    </span>
  );
}
