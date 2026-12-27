// Where an area's netz and visible sunset are seen from each day: off the main thread (a horizon is ~20 MB of JSON, each point ~0.1 s).
import { horizonStamp } from "../../assets/js/astro/netz-air.js";
import { netzPoints } from "../../assets/js/astro/netz-points.js";

self.onmessage = async ({ data: { url, lat, lon, dates, waitMs } }) => {
	try {
		const r = await fetch(url, { signal: AbortSignal.timeout(waitMs) });
		if (!r.ok) throw new Error(`horizon: HTTP ${r.status}`);
		const h = await r.json();
		const points = await netzPoints(h, lat, lon, dates);
		self.postMessage({ area: h.area ?? null, known: { horizon: horizonStamp(h), through: dates[dates.length - 1], points } });
	} catch (e) {
		self.postMessage({ error: String(e?.message ?? e) });
	}
};
