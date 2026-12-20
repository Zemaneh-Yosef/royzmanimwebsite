// @ts-check
/**
 * visible-horizon-client.js — the page's side of the shared worker (visible-horizon-worker.js, see there for why
 * it exists and the protocol), shared by every job:
 *   - sunrise: VisibleSunriseClient (visible-sunrise-client.js) registers a slot and sends its messages through here
 *   - moon: requestMoon() (used by the Birkat Halevana card, features/levanaWeb.js)
 * One worker runs both; a sunrise from a vantage set (every point's whole horizon: fullHorizons) is shared out among
 * more, up to a core each but the page's own, as the apps share each sunrise's rays out among the cores (workers share
 * no memory, so here whole vantage points): each traces every k-th point and answers its best, and the page takes the
 * best of the answers, the time tracing every point gives. Each worker takes the day on screen first, as before.
 *
 * The workers start on the first use and are terminated after IDLE_MS with nothing queued or running. That loses
 * nothing: answers are already cached on the main thread (setCachedVisibleSunrise for sunrise, LevanaCard.results
 * for the moon). The next request starts a new worker, which first gets the latest config of every sunrise slot
 * again (the moon needs none: each moon request carries its own refraction data).
 *
 * No settings or storage in here: pages that must never follow visitor settings (the Hazon Yosef calendar) use it.
 */

import { spawnWorker } from "../misc/worker.js";

/** @typedef {import("./visible-horizon-worker.js").HorizonAnswer} HorizonAnswer */
/** @typedef {import("./visible-horizon-worker.js").MoonMessage} MoonMessage */
/** @typedef {import("./visible-sunrise-worker.js").SunriseAnswer} SunriseAnswer */
/** @typedef {import("../print/weekly/moon-birkat-worker.js").MonthResult} MonthResult */

/** How long the worker may sit with nothing to do before it is terminated */
export const IDLE_MS = 30_000;
/** After the worker crashed, starting another is refused for this long (so a render loop can't spawn crash after crash) */
const RETRY_AFTER_CRASH_MS = 60_000;

/**
 * A sunrise client's registration.
 * @typedef {Object} Slot
 * @property {Record<string, any> | null} init its latest init message, re-sent to every new worker
 * @property {(answer: SunriseAnswer) => void} onAnswer
 * @property {() => number} pendingCount how many dates it is waiting for
 * @property {() => void} onWorkerLost the worker crashed: forget what was pending
 */

/**
 * The workers: the first runs the moon and sunrise jobs; the rest, started with the first sunrise from a vantage set,
 * a share of each such sunrise (see the header). `sunrise`: how many sunrise answers it owes.
 * @type {{ w: Worker, sunrise: number }[]}
 */
let workers = [];
/**
 * The sunrises waiting ("slot:gen:date"): the workers asked, how many answers are still due, and the best so far
 * @type {Map<string, { to: Worker[], left: number, ms: number }>}
 */
const waiting = new Map();
/** @type {ReturnType<typeof setTimeout> | undefined} */
let idleTimer;
let crashedAt = -Infinity;
let nextSlot = 1;
let nextMoonId = 1;
/** @type {Map<number, Slot>} */
const slots = new Map();
/** @type {Map<number, { resolve: (result: MonthResult) => void, reject: (error: Error) => void }>} */
const moonPending = new Map();

/** @type {() => Worker} replaceable for tests */
let createWorker = () => spawnWorker(new URL("./visible-horizon-worker.js", import.meta.url));

/** How many workers sunrise days may be spread over: a core each, but the page's own (replaceable for tests) */
let maxWorkers = () => Math.max(1, ((typeof navigator !== "undefined" && navigator.hardwareConcurrency) || 1) - 1);

/** @param {() => Worker} factory @param {number} [most] how many workers at most (default: the cores but one) */
export function setWorkerFactory(factory, most) {
	createWorker = factory;
	if (most !== undefined) maxWorkers = () => most;
}

/** Whether a worker is running (for tests / diagnostics). */
export function isWorkerRunning() {
	return workers.length > 0;
}

/** How many workers are running (for tests / diagnostics). */
export function workerCount() {
	return workers.length;
}

function outstanding() {
	let n = moonPending.size;
	for (const slot of slots.values()) n += slot.pendingCount();
	return n;
}

/** Called whenever something was answered or abandoned: starts the idle countdown when nothing is left */
function checkIdle() {
	clearTimeout(idleTimer);
	if (!workers.length || outstanding() > 0)
		return;
	idleTimer = setTimeout(() => {
		if (workers.length && outstanding() === 0)
			stopWorkers();
	}, IDLE_MS);
}

function stopWorkers() {
	clearTimeout(idleTimer);
	for (const { w } of workers) w.terminate();
	workers = [];
	waiting.clear();
}

/** @param {unknown} reason */
function workerLost(reason) {
	console.error("Visible horizon worker failed", reason);
	stopWorkers();
	crashedAt = Date.now();
	const error = reason instanceof Error ? reason : new Error("The visible horizon worker failed");
	for (const { reject } of [...moonPending.values()]) reject(error);
	moonPending.clear();
	for (const slot of slots.values()) slot.onWorkerLost();
}

/**
 * Starts a worker and gives it every sunrise slot's latest config. Throws where workers can't be started.
 * @returns {{ w: Worker, sunrise: number }}
 */
function startWorker() {
	if (Date.now() - crashedAt < RETRY_AFTER_CRASH_MS)
		throw new Error("The visible horizon worker failed recently");
	const w = createWorker();
	const entry = { w, sunrise: 0 };
	workers.push(entry);
	w.addEventListener("message", (/** @type {MessageEvent<HorizonAnswer>} */ event) => {
		if (!workers.includes(entry)) return;
		const answer = event.data;
		if (answer.job === "sunrise") {
			const key = `${answer.slot}:${answer.gen}:${answer.date}`, day = waiting.get(key);
			if (!day || !day.to.includes(w)) return;
			entry.sunrise = Math.max(0, entry.sunrise - 1);
			// the earliest sunrise any share saw (NaN: none saw it rise)
			if (Number.isFinite(answer.ms) && !(answer.ms >= day.ms)) day.ms = answer.ms;
			if (--day.left > 0) return;
			waiting.delete(key);
			slots.get(answer.slot)?.onAnswer({ job: "sunrise", slot: answer.slot, gen: answer.gen, date: answer.date, ms: day.ms });
		} else if (answer.job === "moon") {
			const pending = moonPending.get(answer.id);
			if (pending) {
				moonPending.delete(answer.id);
				if (answer.result) pending.resolve(answer.result);
				else pending.reject(Object.assign(new Error(answer.superseded ? "Replaced by a newer request" : answer.error ?? "No result"),
					{ superseded: answer.superseded === true }));
			}
		}
		checkIdle();
	});
	w.addEventListener("error", (e) => { if (workers.includes(entry)) workerLost(e); });
	for (const [slot, { init }] of slots)
		if (init) w.postMessage({ ...init, job: "sunrise", slot });
	return entry;
}

/**
 * The first worker, started if need be. Throws where workers can't be started.
 * @returns {Worker}
 */
function ensureWorker() {
	clearTimeout(idleTimer);
	return (workers[0] ?? startWorker()).w;
}

/**
 * The workers a new sunrise goes to: for a vantage set traced whole, all of them, started up to maxWorkers() (one that
 * fails to start is not missed: the day is shared among the others); else the one owing the fewest answers.
 * @param {Record<string, any> | null} init the slot's config
 * @returns {{ w: Worker, sunrise: number }[]}
 */
function workersForDay(init) {
	ensureWorker();
	const set = init?.horizon;
	if (!(set && !Array.isArray(set) && set.fullHorizons && set.points?.length > 1)) {
		let best = workers[0];
		for (const e of workers) if (e.sunrise < best.sunrise) best = e;
		return [best];
	}
	while (workers.length < Math.min(maxWorkers(), set.points.length)) {
		try {
			startWorker();
		} catch (e) {
			console.warn("Another visible horizon worker could not start", e);
			break;
		}
	}
	return workers;
}

/**
 * Forgets a slot's waiting sunrises (the workers drop them on its init or drop), and what the workers owed for them.
 * @param {number} id
 */
function forget(id) {
	for (const [key, day] of [...waiting])
		if (key.startsWith(`${id}:`)) {
			waiting.delete(key);
			for (const w of day.to) { const e = workers.find(x => x.w === w); if (e) e.sunrise = Math.max(0, e.sunrise - 1); }
		}
}

/**
 * Registers a sunrise client; returns its handle. Starts the worker if need be (throws where it can't).
 * @param {{ onAnswer: (answer: SunriseAnswer) => void, pendingCount: () => number, onWorkerLost: () => void }} handlers
 */
export function registerSunriseSlot(handlers) {
	const id = nextSlot++;
	slots.set(id, { init: null, ...handlers });
	try {
		ensureWorker();
	} catch (e) {
		slots.delete(id);
		throw e;
	}
	checkIdle();
	return {
		/**
		 * Posts a sunrise message (init, compute, bump) for this slot. An init goes to every worker and is remembered,
		 * to be sent to a later one; a compute to the workers workersForDay() picks, each with its share; a repeat
		 * compute or a bump to the ones that have that day.
		 * @param {Record<string, any>} message
		 */
		send(message) {
			const slot = slots.get(id);
			if (!slot) return;
			const out = { ...message, job: "sunrise", slot: id };
			if (message.type === "init") {
				slot.init = message;
				ensureWorker();
				forget(id);                                   // the days asked before were for the old config: the workers drop them
				for (const e of workers) e.w.postMessage(out);
			} else if (message.type === "compute" || message.type === "bump") {
				const key = `${id}:${message.gen}:${message.date}`, day = waiting.get(key);
				if (day) {
					for (const w of day.to) w.postMessage(out);   // a repeat: raises the waiting day (a compute adds its specs)
				} else if (message.type === "compute") {
					const to = workersForDay(slot.init);
					waiting.set(key, { to: to.map(e => e.w), left: to.length, ms: NaN });
					to.forEach((e, i) => {
						e.sunrise++;
						e.w.postMessage(to.length > 1 ? { ...out, share: [i, to.length] } : out);
					});
				}
			}
			checkIdle();
		},
		/** Forgets the slot (and tells the workers to drop its engine) */
		release() {
			if (!slots.delete(id)) return;
			forget(id);
			for (const e of workers) e.w.postMessage({ job: "sunrise", slot: id, type: "drop" });
			checkIdle();
		}
	};
}

/**
 * Asks for a month of Birkat Halevana (see moon-birkat-worker.js). A newer request with the same `key` replaces
 * an older one still waiting in the worker's queue; the older promise then rejects with `superseded: true`.
 * @param {string} key place + year + month
 * @param {import("../print/weekly/worker.js").RefractionInit | null} init
 * @param {import("../print/weekly/moon-birkat-worker.js").birkatWorkerParam} params
 * @returns {Promise<MonthResult>}
 */
export function requestMoon(key, init, params) {
	return new Promise((resolve, reject) => {
		const id = nextMoonId++;
		try {
			const w = ensureWorker();
			moonPending.set(id, { resolve, reject });
			/** @type {MoonMessage} */
			const message = { job: "moon", type: "compute", id, key, init, params };
			w.postMessage(message);
		} catch (e) {
			moonPending.delete(id);
			reject(e);
		}
	});
}
