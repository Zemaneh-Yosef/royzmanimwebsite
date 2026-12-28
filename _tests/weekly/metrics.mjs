export function sunriseStatus(messages) {
	if (messages.some(m => m.includes('could not be traced ahead'))) return 'failed';
	const match = messages.join('\n').match(/Visible sunrises: (\d+) of (\d+) days traced/);
	if (!match || !Number(match[2])) return 'unverified';
	return Number(match[1]) ? 'traced' : 'reused';
}

export function summarize(runs) {
	const times = runs.map(r => r.ms).sort((a, b) => a - b);
	const mid = Math.floor(times.length / 2);
	const peaks = runs.map(r => r.peakMiB).filter(Number.isFinite);
	return {
		medianMs: times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2,
		maxPeakMiB: peaks.length ? Math.max(...peaks) : null
	};
}

export function comparePages(a, b) {
	return ['layout', 'digest', 'pages', 'hiloulot', 'extra'].every(k => a[k] === b[k]);
}
