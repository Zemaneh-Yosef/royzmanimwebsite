// @ts-check
/**
 * event-spots.js — which of an area's spots a visible sunrise or sunset is looked for from: those the server keeps for
 * that event (their `wins`), not the ones it keeps only for the other. Its shortlist can be split that way since its
 * algorithm 8, which chooses each event's spots for any refraction and counts their position; before, a spot kept for
 * sunset alone could still see the Sun rise first.
 */

/** The server's first algorithm (terrain.algo) whose spots can be split by event */
const SPLIT_ALGO = 8;

/**
 * The points of a set to trace for an event: every point with a profile for it, unless the server says which it needs.
 * @template {{ sunrise?: any[], sunset?: any[], wins?: Record<string, any[]> }} P
 * @param {{ points: P[], fullHorizons?: boolean, terrain?: any }} set @param {'sunrise' | 'sunset'} event
 * @returns {P[]}
 */
export function eventSpots(set, event) {
	const points = set.points.filter(p => p[event]?.length);
	if (!set.fullHorizons || !((set.terrain?.algo ?? 1) >= SPLIT_ALGO)) return points;
	const needed = points.filter(p => p.wins?.[event]?.length);
	return needed.length ? needed : points;
}
