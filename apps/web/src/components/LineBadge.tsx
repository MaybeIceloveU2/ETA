import { badgeTextColor, routeColor } from '../lib/format';
import type { Route } from '../types';

/** Line number in the route's colour, like on a departure board. Trams square, buses rounded. */
export function LineBadge({
  route,
}: {
  route: Pick<Route, 'type' | 'shortName' | 'color'> | undefined;
}) {
  const background = routeColor(route);
  return (
    <span
      className={`line-badge line-badge--${route?.type ?? 'bus'}`}
      style={{ background, color: badgeTextColor(background) }}
      aria-label={route ? `${route.type} ${route.shortName}` : 'unknown line'}
    >
      {route?.shortName ?? '?'}
    </span>
  );
}
