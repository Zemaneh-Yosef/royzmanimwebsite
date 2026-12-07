// @ts-check
/**
 * visible-sunrise-store.js — the visible sunrises the calendar computed, kept in IndexedDB so the next visit shows them
 * at once instead of an estimate (or sea level) while they are ray traced again. The apps keep the same store
 * (Android RefractionSupport.VisibleSunriseStore, iOS VisibleSunriseStore.swift).
 *
 * Entries are keyed place|visible options|date and carry the fingerprint of the data they were computed from
 * (ROYZmanim.js persistVisibleSunrises): an entry is final only while that fingerprint still matches. Only yesterday
 * onward is kept, at most MAX_ENTRIES. Reads are synchronous from memory once loadVisibleSunriseStore() has finished;
 * before that (and where there is no IndexedDB: workers that never load it, the notification server under Deno)
 * nothing is found and nothing is written.
 */

const DB_NAME = "royzmanim-visible-sunrises";
const DB_VERSION = 1;
const STORE = "sunrises";
const MAX_ENTRIES = 400;
/** one write for the several days the worker answers in a row */
const WRITE_DELAY_MS = 500;

/** @typedef {{ f: string, ms: number }} StoredVisibleSunrise ms: epoch ms, NaN = the Sun isn't seen to rise */

/** In write order (oldest first; a rewrite moves a key to the end). null until loaded. @type {Map<string, StoredVisibleSunrise> | null} */
let entries = null;
/** @type {Promise<boolean> | null} */
let loading = null;
/** @type {Promise<IDBDatabase | null> | null} */
let dbPromise = null;
/** keys written or removed since the last flush @type {Set<string>} */
const dirty = new Set();
/** @type {ReturnType<typeof setTimeout> | null} */
let flushTimer = null;

/** Whether this environment can keep visible sunrises between visits. */
export const visibleSunriseStoreAvailable = () => typeof indexedDB !== "undefined";

/** @returns {Promise<IDBDatabase | null>} */
function openDB() {
	if (!dbPromise) dbPromise = new Promise((resolve) => {
		/** @type {IDBOpenDBRequest} */
		let req;
		try {
			req = indexedDB.open(DB_NAME, DB_VERSION);
		} catch {
			return resolve(null);
		}
		req.onupgradeneeded = () => {
			if (!req.result.objectStoreNames.contains(STORE))
				req.result.createObjectStore(STORE);
		};
		req.onsuccess = () => {
			const db = req.result;
			db.onversionchange = () => { db.close(); dbPromise = null; };
			resolve(db);
		};
		req.onerror = () => resolve(null);
		req.onblocked = () => resolve(null);
	});
	return dbPromise;
}

/** The date a key ends with (YYYY-MM-DD) @param {string} key */
const dateOf = (key) => key.slice(key.lastIndexOf("|") + 1);

/** Yesterday in UTC (YYYY-MM-DD): the place's time zone may be a day behind. */
function yesterday() {
	return new Date(Date.now() - 86400000).toISOString().slice(0, 10);
}

/** Drop what is before yesterday, then the oldest past MAX_ENTRIES (marked dirty, deleted at the next flush). */
function prune() {
	if (!entries) return;
	const from = yesterday();
	for (const key of entries.keys())
		if (dateOf(key) < from) { entries.delete(key); dirty.add(key); }
	for (const key of entries.keys()) {
		if (entries.size <= MAX_ENTRIES) break;
		entries.delete(key);
		dirty.add(key);
	}
}

/**
 * Read the stored visible sunrises into memory (once). Resolves whether the store is usable.
 * @returns {Promise<boolean>}
 */
export function loadVisibleSunriseStore() {
	if (!loading) loading = (async () => {
		if (!visibleSunriseStoreAvailable()) return false;
		const db = await openDB();
		if (!db) return false;
		/** @type {[string, StoredVisibleSunrise][]} */
		const read = await new Promise((resolve) => {
			/** @type {[string, StoredVisibleSunrise][]} */
			const out = [];
			try {
				const req = db.transaction(STORE, "readonly").objectStore(STORE).openCursor();
				req.onsuccess = () => {
					const cursor = req.result;
					if (!cursor) return resolve(out);
					const v = cursor.value;
					if (v && typeof v.f === "string")
						out.push([String(cursor.key), { f: v.f, ms: typeof v.ms === "number" ? v.ms : NaN }]);
					cursor.continue();
				};
				req.onerror = () => resolve(out);
			} catch {
				resolve(out);
			}
		});
		// oldest dates first, so the cap drops those
		read.sort((a, b) => dateOf(a[0]) < dateOf(b[0]) ? -1 : dateOf(a[0]) > dateOf(b[0]) ? 1 : 0);
		entries = new Map(read);
		prune();
		if (dirty.size) scheduleFlush();
		return true;
	})().catch((e) => {
		console.warn("Stored visible sunrises could not be read", e);
		return false;
	});
	return loading;
}

/** Whether loadVisibleSunriseStore() has finished (lookups before then find nothing). */
export const visibleSunriseStoreLoaded = () => entries !== null;

/**
 * The stored entry for a key, whatever its fingerprint (undefined: none, or not loaded yet).
 * @param {string} key @returns {StoredVisibleSunrise | undefined}
 */
export function storedVisibleSunrise(key) {
	return entries?.get(key);
}

/**
 * Keep a visible sunrise computed from data with this fingerprint (once the store is loaded; ignored where it
 * was never asked to load, or could not).
 * @param {string} key @param {string} fingerprint @param {number} ms epoch ms, NaN = not seen to rise
 */
export function storeVisibleSunrise(key, fingerprint, ms) {
	if (!entries) {
		loading?.then((ok) => { if (ok) storeVisibleSunrise(key, fingerprint, ms); });
		return;
	}
	const old = entries.get(key);
	if (old && old.f === fingerprint && (old.ms === ms || (Number.isNaN(old.ms) && Number.isNaN(ms))))
		return;
	entries.delete(key);
	entries.set(key, { f: fingerprint, ms });
	dirty.add(key);
	scheduleFlush();
}

function scheduleFlush() {
	if (flushTimer === null)
		flushTimer = setTimeout(flush, WRITE_DELAY_MS);
}

async function flush() {
	flushTimer = null;
	prune();
	if (!entries || !dirty.size) return;
	const keys = [...dirty];
	dirty.clear();
	const db = await openDB();
	if (!db) return;
	try {
		const store = db.transaction(STORE, "readwrite").objectStore(STORE);
		for (const key of keys) {
			const e = entries.get(key);
			if (e) store.put({ f: e.f, ms: Number.isFinite(e.ms) ? e.ms : null }, key);
			else store.delete(key);
		}
	} catch (e) {
		console.warn("Visible sunrises could not be stored", e);
	}
}
