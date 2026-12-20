// @ts-check
/**
 * visible-horizon-client.js — the page's side of the shared worker (visible-horizon-worker.js, see there for why
 * it exists and the protocol), shared by every job:
 *   - sunrise: VisibleSunriseClient (visible-sunrise-client.js) registers a slot and sends its messages through here
 *   - moon: requestMoon() (used by the Birkat Halevana card, features/levanaWeb.js)
 * One worker runs both; while it has sunrise days waiting, more are started for the days, up to a core each but the
 * page's own (see `workers`). The apps use every core too, there within each day (threads share memory; workers don't).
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
 * The workers: the first runs the moon and sunrise jobs; more are started for sunrise days, one at a time, while every
 * running one has a day waiting, up to a core each but the page's own (navigator.hardwareConcurrency - 1, as the apps
 * use every core for the same work). Each takes whole days: a day's answer is the same on any of them.
 * @type {{ w: Worker, sunrise: number }[]}
 */
let workers = [];
/** which worker each waiting sunrise day was sent to ("slot:date" -> worker) @type {Map<string, Worker>} */
const sentTo = new Map();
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
	sentTo.clear();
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
			if (sentTo.get(`${answer.slot}:${answer.date}`) === w) {
				sentTo.delete(`${answer.slot}:${answer.date}`);
				entry.sunrise = Math.max(0, entry.sunrise - 1);
			}
			slots.get(answer.slot)?.onAnswer(answer);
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
 * The worker for a new sunrise day: the one with the fewest days waiting, or a new one while every running one has
 * some and there are cores to spare (a new one that fails to start is not missed: the others take the day).
 * @returns {{ w: Worker, sunrise: number }}
 */
function workerForDay() {
	ensureWorker();
	let best = workers[0];
	for (const e of workers) if (e.sunrise < best.sunrise) best = e;
	if (best.sunrise > 0 && workers.length < maxWorkers()) {
		try {
			return startWorker();
		} catch (e) {
			console.warn("Another visible horizon worker could not start", e);
		}
	}
	return best;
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
		 * to be sent to a later one; a compute to the least busy worker; a bump to the one with that day.
		 * @param {Record<string, any>} message
		 */
		send(message) {
			const slot = slots.get(id);
			if (!slot) return;
			const out = { ...message, job: "sunrise", slot: id };
			if (message.type === "init") {
				slot.init = message;
				ensureWorker();
				// the days sent before were for the old config: the workers drop them
				for (const e of workers) e.sunrise = 0;
				for (const key of [...sentTo.keys()]) if (key.startsWith(`${id}:`)) sentTo.delete(key);
				for (const e of workers) e.w.postMessage(out);
			} else if (message.type === "compute") {
				const key = `${id}:${message.date}`;
				const known = sentTo.get(key);
				if (known && workers.some(e => e.w === known)) {
					known.postMessage(out);                 // a repeat: raises the waiting day, with its specs
				} else {
					const e = workerForDay();
					e.sunrise++;
					sentTo.set(key, e.w);
					e.w.postMessage(out);
				}
			} else if (message.type === "bump") {
				const known = sentTo.get(`${id}:${message.date}`);
				(known && workers.some(e => e.w === known) ? known : ensureWorker()).postMessage(out);
			} else {
				ensureWorker();
				for (const e of workers) e.w.postMessage(out);
			}
			checkIdle();
		},
		/** Forgets the slot (and tells the workers to drop its engine) */
		release() {
			if (!slots.delete(id)) return;
			for (const key of [...sentTo.keys()]) if (key.startsWith(`${id}:`)) sentTo.delete(key);
			for (const e of workers) { e.sunrise = 0; e.w.postMessage({ job: "sunrise", slot: id, type: "drop" }); }
			// what other slots still have waiting, per worker
			for (const w of sentTo.values()) { const e = workers.find(x => x.w === w); if (e) e.sunrise++; }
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
