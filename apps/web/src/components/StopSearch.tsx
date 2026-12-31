import { useId, useState } from 'react';
import type { Stop } from '../types';

const MAX_RESULTS = 6;

/** Find a stop by name, so arrivals work by keyboard and without the map. */
export function StopSearch({ stops, onSelect }: { stops: Stop[]; onSelect: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const inputId = useId();
  const q = query.trim().toLocaleLowerCase();
  const matches = q ? stops.filter((s) => s.name.toLocaleLowerCase().includes(q)) : [];

  return (
    <div className="stop-search">
      <label className="visually-hidden" htmlFor={inputId}>
        Find a stop
      </label>
      <input
        id={inputId}
        className="stop-search__input"
        type="search"
        placeholder="Find a stop"
        autoComplete="off"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {q && (
        <ul className="stop-search__results" aria-label="Matching stops">
          {matches.length === 0 && <li className="stop-search__none">No stop matches “{query}”</li>}
          {matches.slice(0, MAX_RESULTS).map((s) => (
            <li key={s.id}>
              <button
                className="stop-search__result"
                onClick={() => {
                  onSelect(s.id);
                  setQuery('');
                }}
              >
                <span className="stop-sign stop-sign--small" aria-hidden="true">
                  H
                </span>
                {s.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
