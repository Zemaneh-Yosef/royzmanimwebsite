// @ts-check

/**
 * Starts one of the site's module workers. Browsers without module workers (Chrome < 80,
 * Firefox < 114, Safari < 15) get the self-contained classic copy the build writes next to it
 * ("name.classic.js", see scripts/legacy/config.mjs) — so add new workers to WORKERS there.
 * So do browsers without a native Temporal (_includes/polyfills.html marks the page): the module
 * workers import kosher-zmanim.js, which uses Temporal as it loads, before they can polyfill it.
 *
 * A browser only reads the `type` option if it knows about module workers, which is how this tells
 * them apart without a test worker.
 * @param {string | URL} url
 */
export function spawnWorker(url) {
	if (!("Temporal" in globalThis) || "temporalPolyfilled" in globalThis)
		return new Worker(String(url).replace(/\.js$/, ".classic.js"));
	let readsType = false;
	try {
		const worker = new Worker(url, { get type() { readsType = true; return /** @type {const} */ ("module"); } });
		if (readsType)
			return worker;
		worker.terminate();
	} catch {
		// Knows the option but can't run module workers
	}
	return new Worker(String(url).replace(/\.js$/, ".classic.js"));
}

/**
 * What the copies of the horizons held by one print's or export's workers may take together, bytes (about): 64 MB per GB
 * of the device's memory, at most 1 GB (512 MB where the browser doesn't tell). Tracing them takes the workers several
 * times that: a weekly print of Borough Park (161 MB a copy) took 5.3 GB on 6 workers, and on 22 crashed the tab at 8.5 GB.
 */
export const HORIZON_COPIES_BUDGET = Math.min(16, /** @type {any} */ (globalThis.navigator)?.deviceMemory || 8) * 2 ** 26;
/** A copy's size per horizon entry and candidate pair, measured in V8 (a 58-point area: 353,000 of them, about 60 MB) */
const BYTES_PER_HORIZON_ITEM = 180;

/**
 * About how much memory one worker's copy of these horizons takes (postMessage copies them whole to each worker).
 * @param {(Record<string, any> | null | undefined)[]} horizons
 */
export function horizonBytes(horizons) {
	let items = 0;
	for (const horizon of horizons)
		for (const point of horizon?.points ?? [])
			for (const entries of [point.sunrise, point.sunset])
				for (const e of entries ?? [])
					items += 1 + (e.alternates?.length ?? 0) + (e.baseCandidates?.length ?? 0);
	return items * BYTES_PER_HORIZON_ITEM;
}

/** What tracing one point's profile adds to a worker, bytes (about): 8 workers on 106 points took 2.4 GB in all, copies included */
const TRACING_BYTES_PER_PROFILE = 2 * 2 ** 20;
/** What workers may take together with their tracing (workingBytes), bytes: 2 GB, less on a device with less memory */
export const WORKING_BUDGET = HORIZON_COPIES_BUDGET * 2;

/**
 * About how much memory one worker takes for these horizons: its copy, and what tracing it adds. For a copy with only what
 * is traced (horizonForWorker), which is small beside the tracing.
 * @param {(Record<string, any> | null | undefined)[]} horizons
 */
export function workingBytes(horizons) {
	let profiles = 0;
	for (const horizon of horizons)
		for (const point of horizon?.points ?? [])
			for (const entries of [point.sunrise, point.sunset])
				if (entries?.length) profiles++;
	return horizonBytes(horizons) + profiles * TRACING_BYTES_PER_PROFILE;
}

/**
 * How many workers may each hold `bytes` within the budget: always at least one, no limit for nothing to hold.
 * @param {number} bytes @param {number} [budget]
 */
export const workersWithin = (bytes, budget = HORIZON_COPIES_BUDGET) => bytes > 0 ? Math.max(1, Math.floor(budget / bytes)) : Infinity;

/**
 * A pool of module workers sharing one task queue (the pattern of the monthly print, see
 * print/monthly/export.js). Create it as soon as the task count is known so the workers' module loading
 * overlaps whatever the page still has to fetch, then call run() once the data is ready.
 *
 * The pool is one core short of the machine's (this thread keeps one) and never larger than the number
 * of tasks. Worker errors before run() are kept and rethrown by it.
 * @param {string | URL} url the worker script (see spawnWorker)
 * @param {number} taskCount
 */
export function createPool(url, taskCount) {
	const size = Math.max(1, Math.min(taskCount, (navigator.hardwareConcurrency || 4) - 1));
	const workers = Array.from({ length: size }, () => spawnWorker(url));
	/** @type {ErrorEvent | null} */
	let earlyError = null;
	const recordEarlyError = (/** @type {ErrorEvent} */ e) => { earlyError ??= e; };
	workers.forEach(worker => worker.addEventListener("error", recordEarlyError));

	const terminate = () => workers.forEach(worker => worker.terminate());

	return {
		size,
		/** Stops every worker. Safe to call at any time, any number of times. */
		terminate,
		/**
		 * Posts `init` to each worker once (in order, before any task), then hands the tasks out: a worker
		 * gets the next one as soon as it answers and is terminated when the queue is empty. A worker
		 * that answers `{ error }`, or fails, terminates all and rejects. The pool is spent afterwards.
		 * @param {any[]} init messages every worker needs before its first task
		 * @param {any[]} tasks one message each
		 * @param {(completed: number, total: number) => void} [onProgress] called with (0, total) when the run starts, then after each answered task
		 * @param {number} [maxWorkers] use no more of the workers than this (see workersWithin)
		 * @returns {Promise<any[]>} the answers, in task order
		 */
		run(init, tasks, onProgress, maxWorkers = Infinity) {
			workers.splice(maxWorkers).forEach(worker => worker.terminate());
			return new Promise((resolve, reject) => {
				/** @type {any[]} */
				const results = new Array(tasks.length);
				let next = 0, completed = 0, failed = false;

				const failAll = (/** @type {any} */ err) => {
					if (failed) return;
					failed = true;
					terminate();
					reject(err);
				};

				if (earlyError)
					return failAll(earlyError);
				onProgress?.(0, tasks.length);
				if (!tasks.length) {
					terminate();
					return resolve(results);
				}

				for (const worker of workers) {
					worker.removeEventListener("error", recordEarlyError);
					worker.addEventListener("error", failAll);
					worker.addEventListener("messageerror", failAll);
					for (const message of init)
						worker.postMessage(message);

					/** index of the task the worker is on */
					let current = -1;
					const dispatch = () => {
						if (next < tasks.length) {
							current = next++;
							worker.postMessage(tasks[current]);
						} else
							worker.terminate();
					};

					worker.addEventListener("message", (/** @type {MessageEvent} */ message) => {
						if (failed) return;
						if (message.data?.error)
							return failAll(new Error(message.data.error));
						results[current] = message.data;
						completed++;
						try { onProgress?.(completed, tasks.length); } catch (e) { console.error(e); }
						if (completed === tasks.length) {
							terminate();
							return resolve(results);
						}
						dispatch();
					});
					dispatch();
				}
			});
		}
	};
}
