// @ts-check
/**
 * print/sunrises.js — the visible sunrises of a print, traced before its pages and kept between prints, as the
 * calendar does with its own (visible-sunrise-client.js, visible-sunrise-store.js).
 *
 * Tracing them is most of a print's work. Done here, each day is traced once (the pages' workers and the moon's ask for
 * many of the same days), and only these workers trace the terrain, one place at a time, so memory doesn't grow with the
 * number of places. The pages' workers get the results (RefractionInit.sunrises, seedVisibleSunrises); a day that isn't
 * among them they trace themselves, with the same result.
 *
 * Kept in IndexedDB, one record per place and data (visibleSunriseFingerprint): printing it again, in another size or
 * language, traces nothing. Every read and write is best-effort.
 */

import { visibleSunriseFingerprint, sunriseKey } from "../core/ROYZmanim.js";
import { horizonForWorker } from "../core/refraction-snapshot.js";
import { zemanimConfigFrom } from "../core/zmanimSettings.js";
import { WORKING_BUDGET, createPool, workersWithin, workingBytes } from "../misc/worker.js";

/** @typedef {import("../core/ROYZmanim.js").Sunrises} Sunrises */
/**
 * @typedef {Object} PrintPlace
 * @property {import("../../libraries/kosherZmanim/kosher-zmanim.js").GeoLocation} geo
 * @property {import("../core/zmanimSettings.js").ZemanimOptions} zemanim
 * @property {import("../core/refraction-snapshot.js").Horizon | null | undefined} horizon the whole one
 * @property {string} tableJson the air of the printed range (snapshotProvider), as JSON
 * @property {import("../core/refraction-snapshot.js").Normals | null} normals
 * @property {Temporal.PlainDate[]} dates the days the print shows a sunrise of
 * @property {boolean} [full] also the sunrise of the whole disk (testSunriseHBWorking)
 */

const WORKER_URL = "/assets/js/print/sunrise-worker.js";
/** Few enough that the workers finish together, enough that a day starts from the one before (its vantage point is tried first) */
const DAYS_PER_TASK = 4;

/**
 * @param {PrintPlace[]} places
 * @param {(done: number, total: number) => void} [onProgress] days, over all places
 * @returns {Promise<Sunrises[]>} per place, in order. Never rejects: what could not be had is left out
 */
export async function printSunrises(places, onProgress) {
	const started = performance.now();
	const work = await Promise.all(places.map(async place => {
		if (!place.horizon?.points?.length)
			return { place, key: "", known: /** @type {Sunrises} */ ({}), missing: /** @type {string[]} */ ([]) };
		const key = visibleSunriseFingerprint(zemanimConfigFrom(place.zemanim, { horizon: place.horizon }), place.geo,
			place.tableJson + JSON.stringify(place.normals));
		const known = await readSunrises(key);
		const missing = place.dates.filter(date => !(sunriseKey(date) in known && (!place.full || sunriseKey(date, true) in known)))
			.map(date => sunriseKey(date));
		return { place, key, known, missing };
	}));

	const total = work.reduce((sum, { missing }) => sum + missing.length, 0);
	let before = 0, most = 0;
	for (const { place, key, known, missing } of work) {
		if (!missing.length) continue;
		const { geo } = place;
		const tasks = Array.from({ length: Math.ceil(missing.length / DAYS_PER_TASK) }, (_, i) =>
			missing.slice(i * DAYS_PER_TASK, (i + 1) * DAYS_PER_TASK));
		/** @type {ReturnType<typeof createPool> | undefined} */
		let pool;
		try {
			const horizon = horizonForWorker(place.horizon, { events: new Set(["sunrise"]), base: false, moon: false, geo });
			/** @type {import("./sunrise-worker.js").PlaceMessage} */
			const message = {
				type: "place",
				geo: [geo.getLocationName() ?? "", geo.getLatitude(), geo.getLongitude(), geo.getElevation(), geo.getTimeZone()],
				zemanim: place.zemanim, tableJson: place.tableJson, normals: place.normals, horizon, full: !!place.full
			};
			const workers = workersWithin(workingBytes([horizon]), WORKING_BUDGET);
			pool = createPool(WORKER_URL, Math.min(tasks.length, workers));
			most = Math.max(most, pool.size);
			const answers = await pool.run([message], tasks,
				done => onProgress?.(before + Math.min(done * DAYS_PER_TASK, missing.length), total));
			for (const { sunrises } of answers) Object.assign(known, sunrises);
			writeSunrises(key, known);
		} catch (e) {
			console.warn("The visible sunrises could not be traced ahead; the pages' workers trace them", e);
		} finally {
			pool?.terminate();
		}
		before += missing.length;
	}
	const days = places.reduce((sum, { dates, horizon }) => sum + (horizon ? dates.length : 0), 0);
	if (days)
		console.info(`Visible sunrises: ${total} of ${days} days traced in ${((performance.now() - started) / 1000).toFixed(1)} s on ${most} worker(s)`);
	return work.map(({ known }) => known);
}

/** Every day from one date to another, both included, ISO. @param {Temporal.PlainDate} from @param {Temporal.PlainDate} to */
export function daysBetween(from, to) {
	const first = from.withCalendar("iso8601");
	return Array.from({ length: first.until(to.withCalendar("iso8601"), { largestUnit: "day" }).days + 1 }, (_, days) => first.add({ days }));
}

// ─── Kept between prints ─────────────────────────────────────────────────────

const DB_NAME = "royzmanim-print-sunrises";
const STORE = "places";
/** Places (and years) kept: about 10 KB each */
const MAX_RECORDS = 40;
/** Give up on IndexedDB if opening it takes longer than this (an old Safari bug can leave it hanging). */
const DB_OPEN_TIMEOUT_MS = 3000;

/** @type {Promise<IDBDatabase | null> | null} */
let dbPromise = null;
const openDB = () => dbPromise ??= new Promise(resolve => {
	setTimeout(() => resolve(null), DB_OPEN_TIMEOUT_MS);
	try {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => request.result.createObjectStore(STORE);
		request.onsuccess = () => {
			request.result.onversionchange = () => request.result.close();
			resolve(request.result);
		};
		request.onerror = () => resolve(null);
	} catch {
		resolve(null);                                        // no IndexedDB here
	}
});

/** @param {string} key @returns {Promise<Sunrises>} a copy the caller may add to; empty when none are kept */
async function readSunrises(key) {
	const db = await openDB();
	if (!db) return {};
	return new Promise(resolve => {
		try {
			const request = db.transaction(STORE).objectStore(STORE).get(key);
			request.onsuccess = () => resolve(request.result?.sunrises ?? {});
			request.onerror = () => resolve({});
		} catch {
			resolve({});
		}
	});
}

/** Keeps a place's sunrises, and drops the records written longest ago past MAX_RECORDS. @param {string} key @param {Sunrises} sunrises */
async function writeSunrises(key, sunrises) {
	const db = await openDB();
	if (!db) return;
	try {
		const store = db.transaction(STORE, "readwrite").objectStore(STORE);
		store.put({ at: Date.now(), sunrises }, key);
		/** @type {{ key: IDBValidKey, at: number }[]} */
		const records = [];
		const request = store.openCursor();
		request.onsuccess = () => {
			const cursor = request.result;
			if (cursor) {
				records.push({ key: cursor.key, at: cursor.value.at });
				cursor.continue();
			} else
				records.sort((a, b) => b.at - a.at).slice(MAX_RECORDS).forEach(record => store.delete(record.key));
		};
	} catch (e) {
		console.warn("The visible sunrises could not be kept", e);
	}
}
