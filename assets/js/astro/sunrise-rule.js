// @ts-check
// Locked sunrise-rule-test/final/angles.mjs and eval.py. Times here are epoch milliseconds.
/** @typedef {import('./royzmanim-spa-corrections.js').ProfileLevel} Level */
/** @typedef {{path:import('./royzmanim-spa-corrections.js').PathProfile[], key?:string}} Air */
/** @typedef {{ms:number,held?:boolean,eye?:number,angle?:number}} Reading */
/** @typedef {{spec?:Air,average?:boolean}} Request */
const SCALE_MS = 3 * 1000; // selected three-second candidate
const SENSOR = 2, SNAP = 1, EFFECTIVE_RADIUS = 7400000; // metres, locked average-ray model
export const GROUND_LIMIT = SENSOR + SNAP;
const STEPS = 8, MIN_GAP = .01; // locked parabolic rounding and duplicate-node tolerance (m)
const DRY = 77.6e-6, KELVIN = 273.15; // dry refractivity per hPa times absolute temperature
// Largest tested decade that stayed within 10 ms of the reference (1e-6)
// across 77,728 views. 1e-3 missed by 16 ms. This is empirical, not a global bound.
// A terminal held reading may leave up to one part per thousand (reference comb).
const STOP = 1e-4, MAX_RESIDUAL = 1e-3;
// Frozen cumulative curve from final/blend.json, independent of the blend's error scales.
const HEIGHT = [2,30,60,100,150,200,300,450,650,900,1300,2000];
const CDF = [0,.20589,.20598,.20602,.52635,.72475,.74359,.99965,.99966,.99966,1,1];

/** @param {number} eye @param {number} angle */
export function low(eye, angle) {
	return angle >= 0 ? eye : Math.max(SENSOR, eye - EFFECTIVE_RADIUS * (angle * Math.PI / 180) ** 2 / 2);
}
/** @param {number} m */
export function weight(m) {
	if (m <= HEIGHT[0]) return 0;
	const i = HEIGHT.findIndex(h => h >= m);
	if (i < 0) return 1;
	return CDF[i-1] + (CDF[i]-CDF[i-1]) * (m-HEIGHT[i-1]) / (HEIGHT[i]-HEIGHT[i-1]);
}

/** @param {Level} a @param {Level} b @param {number} h */
function between(a,b,h) {
	const f = (h-a.h)/(b.h-a.h);
	const l = { h, t:a.t+f*(b.t-a.t), p:a.p*(b.p/a.p)**f };
	for (const k of /** @type {const} */ (['td','rh'])) {
		if (a[k] != null && b[k] != null) Object.assign(l,{[k]:a[k]+f*(b[k]-a[k])});
	}
	return l;
}

/** @param {Level[]} levels @param {number} m */
function anchor(levels,m) {
	if (m <= GROUND_LIMIT) return {levels, index:0};
	const h = levels[0].h-SENSOR+m;
	const index = levels.findIndex(l => l.h > h-SNAP);
	if (index < 0) return {levels, index:levels.length-1};
	if (levels[index].h <= h+SNAP) return {levels,index};
	const inserted = between(levels[index-1],levels[index],h);
	return {levels:[...levels.slice(0,index),inserted,...levels.slice(index)],index};
}

/** @param {Level[]} levels */
function round(levels) {
	const out = [levels[0]];
	for (let i=1;i<levels.length-1;i++) {
		const a=levels[i-1], b=levels[i], c=levels[i+1];
		const w=Math.min(b.h-a.h,c.h-b.h)/2;
		const left=(b.t-a.t)/(b.h-a.h), right=(c.t-b.t)/(c.h-b.h);
		for (let j=0;j<=STEPS;j++) {
			const u=2*w*j/STEPS, h=b.h-w+u;
			if (h-out[out.length-1].h < MIN_GAP) continue;
			const node=h<b.h ? between(a,b,h) : between(b,c,h);
			node.t=b.t-left*w+left*u+(right-left)*u*u/(4*w);
			out.push(node);
		}
	}
	return [...out,levels[levels.length-1]];
}

/** @param {Level} l */
const refractivity = l => DRY*l.p/(l.t+KELVIN);
/** @param {Level[]} levels @param {number} index */
function drop(levels,index) {
	let top=index+1, largest=-Infinity;
	for (let i=top;i<levels.length;i++) {
		const a=levels[i-1], b=levels[i];
		const bend=(refractivity(a)-refractivity(b))/(b.h-a.h);
		if (bend>largest) { largest=bend; top=i; }
	}
	return levels.filter((_,i)=>i!==top);
}

/**
 * Each yield asks for ONE whole-place reading, even when workers split the set.
 * @param {Air} air @param {boolean} high
 * @returns {Generator<Request,number,Reading>}
 */
export function* sunriseRule(air, high) {
	const first = yield {};
	if (!Number.isFinite(first.ms) && !first.held) return NaN;
	/** @type {Reading | undefined} */
	let average;
	let m=0;
	if (high) {
		average = yield {average:true};
		const winner = Number.isFinite(average.ms) && Number.isFinite(average.angle) ? average : first;
		m = low(winner.eye ?? 0,winner.angle ?? 0);
	}
	/** @param {number} floor @returns {Generator<Request,number,Reading>} */
	function* chain(floor) {
		const columns=air.path.map(col=>col.water ? null : anchor(col.levels,floor));
		let left=1, sum=0;
		// Use offsets so that tiny weights do not amplify epoch rounding.
		let origin=NaN;
		for (let step=0;;step++) {
			const last=columns.every(c=>!c || c.levels.length<=c.index+2);
			/** @param {boolean} rounded */
			const version = rounded => ({
				...air, key:air.key ? air.key+'|w3|'+floor+'|'+step+'|'+rounded : undefined,
				path:air.path.map((col,i)=>{
					const c=columns[i];
					return c ? {...col,levels:rounded ? round(c.levels) : c.levels} : col;
				})
			});
			const p = step===0 && floor===0 ? first : yield {spec:version(false)};
			if (Number.isFinite(p.ms)) {
				if (!Number.isFinite(origin)) origin=p.ms;
				const r=last ? p : yield {spec:version(true)};
				const w=Number.isFinite(r.ms) ? SCALE_MS**2/(SCALE_MS**2+(p.ms-r.ms)**2) : 0;
				sum+=left*w*(p.ms-origin);
				left*=1-w;
				// The locked comb treats the last visited finite reading as terminal.
				if (left<STOP) return origin+sum+left*(p.ms-origin);
			}
			if (last) break;
			for (const c of columns) if (c && c.levels.length>c.index+2) c.levels=drop(c.levels,c.index);
		}
		if (left<=MAX_RESIDUAL) return origin+sum/(1-left);
		average ??= yield {average:true};
		return average.ms;
	}
	const ground=yield* chain(0);
	if (m<=GROUND_LIMIT) return ground;
	const raised=yield* chain(m), w=weight(m);
	return w===1 ? raised : ground+w*(raised-ground);
}
