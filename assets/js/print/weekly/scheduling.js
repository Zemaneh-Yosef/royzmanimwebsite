// @ts-check
const MAX_MOON_WORKERS = 4;
const MAIN_THREAD_CORES = 1;
const DEFAULT_CORES = 4;
const DEFAULT_MOON_CORES = 2;

/** @param {number | undefined} cores */
export function printWorkerBudget(cores) {
	return Math.max(1, (cores || DEFAULT_CORES) - MAIN_THREAD_CORES);
}

/** @param {number} months @param {number | undefined} cores */
export function moonWorkers(months, cores) {
	return Math.min(months, MAX_MOON_WORKERS, cores || DEFAULT_MOON_CORES);
}

/** @param {number} weeks @param {number | undefined} cores @param {number} moonMonths */
export function preloadWeeks(weeks, cores, moonMonths) {
	return Math.max(1, Math.min(weeks, printWorkerBudget(cores) - moonWorkers(moonMonths, cores)));
}
