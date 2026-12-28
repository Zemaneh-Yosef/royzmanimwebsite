import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { comparePages, summarize, sunriseStatus } from './metrics.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const URL_TO_PRINT = 'http://localhost:4000/print/weekly-url-params?locationName=Brooklyn%2C+NY&lat=40.609176612644774&long=-73.96828149553014&elevation=9.67&timeZone=America%2FNew_York&yearType=hebrew&year=5787&nationality=Syrian&addExtraHiloulot=2';
const TIMEOUT_MS = 10 * 60_000;
const SAMPLE_MS = 250;
const EXTRA_PAGES = 2;
const pairs = Number(process.argv[2] ?? 1);
if (!Number.isSafeInteger(pairs) || pairs < 1) throw Error('Expected a positive number of pairs');

// Injected before page scripts. Stop observing the full tree once the status appears.
function instrument(extraPages) {
	const marks = {};
	const workers = {};
	window['printBench'] = { marks, workers };
	const mark = key => { marks[key] ??= Math.round(performance.now()); };
	const NativeWorker = window.Worker;
	window.Worker = class extends NativeWorker {
		constructor(url, options) {
			super(url, options);
			const file = String(url).split('/').pop();
			const count = workers[file] ??= { started: 0, used: 0 };
			count.started++;
			const post = this.postMessage.bind(this);
			this.postMessage = (...args) => {
				count.used++;
				this.postMessage = post;
				return post(...args);
			};
		}
	};
	const info = console.info.bind(console);
	console.info = (...args) => {
		if (/^Weekly pages:/.test(args[0])) mark('weeksDone');
		if (/^Moon pages:/.test(args[0])) mark('moonDone');
		if (/^Visible sunrises:/.test(args[0])) mark('sunrisesDone');
		info(...args);
	};
	const find = new MutationObserver(() => {
		const bar = document.querySelector('[data-zyFind=printProgress]');
		if (!bar) return;
		find.disconnect();
		mark('status');
		function progress() {
			const text = bar.firstChild.textContent;
			if (text.startsWith('Calculating sunrises')) mark('sunrises');
			if (text.startsWith('Calculating weeks')) mark('weeks');
			if (text.startsWith('Finishing the moon')) mark('weeksInserted');
			if (text.startsWith('Loading the horizon')) mark('weather');
		}
		new MutationObserver(progress).observe(bar, { childList: true, subtree: true });
		progress();
		const finish = new MutationObserver(() => {
			if (bar.isConnected) return;
			mark('fitted');
			if (document.querySelectorAll('.hiloulot h1:not([data-hiloulotMonth])').length >= extraPages) {
				mark('ready');
				finish.disconnect();
			}
		});
		finish.observe(document.body, { childList: true, subtree: true });
	});
	find.observe(document, { childList: true, subtree: true });
}

// Query only the PIDs returned by this isolated browser. Keep one sampler
// alive for both navigations to avoid a Python startup per sample.
async function memorySampler(browser) {
	if (process.platform !== 'win32') return null;
	const session = await browser.newBrowserCDPSession();
	const proc = spawn('python', [fileURLToPath(new URL('./private_bytes.py', import.meta.url))], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
	const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
	async function sample() {
		const { processInfo } = await session.send('SystemInfo.getProcessInfo');
		proc.stdin.write(processInfo.map(p => p.id).join(',') + '\n');
		const { value } = await lines.next();
		if (value === undefined) throw Error('Chromium memory sampler failed');
		return Math.round(Number(value) / 2 ** 20);
	}
	return { sample, close: () => proc.stdin.end() };
}

async function measure(page, sampler, reload) {
	const messages = [], errors = [], failed = new Set(), samples = [];
	const log = m => {
		if (/^(Visible sunrises|Weekly pages|Moon pages|Refraction |print fit|The visible sunrises)/.test(m.text()))
			messages.push(m.text());
		if (/^Moon worker failed/.test(m.text())) errors.push(m.text());
	};
	const failure = r => failed.add(new URL(r.url()).pathname);
	const response = r => { if (r.status() >= 400) failure(r); };
	const error = e => errors.push(e.message);
	page.on('console', log).on('requestfailed', failure).on('response', response).on('pageerror', error);
	let stop = false;
	const sampling = (async () => {
		while (!stop && sampler) {
			const mib = await sampler.sample();
			if (mib) samples.push(mib);
			await sleep(SAMPLE_MS);
		}
	})().catch(e => errors.push(e.message));
	try {
		const options = { waitUntil: 'commit', timeout: TIMEOUT_MS };
		if (reload) await page.reload(options);
		else await page.goto(URL_TO_PRINT, options);
		await page.waitForFunction(() => window['printBench']?.marks.ready, null, { timeout: TIMEOUT_MS });
	} catch (e) {
		console.error({ errors, messages, failed: [...failed] });
		throw e;
	} finally {
		stop = true;
		page.off('console', log).off('requestfailed', failure).off('response', response).off('pageerror', error);
		await sampling;
	}
	if (errors.length) throw Error(errors.join('\n'));
	const { text, geometry, ...result } = await page.evaluate(() => {
		const pages = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('.page')]);
		return {
			...window['printBench'], cores: navigator.hardwareConcurrency,
			pages: pages.length, hiloulot: document.querySelectorAll('.page.hiloulot').length,
			extra: document.querySelectorAll('.hiloulot h1:not([data-hiloulotMonth])').length,
			geometry: pages.map(p => [p.className, p.style.getPropertyValue('--print-fit'),
				p.hasAttribute('data-print-overflow'), ...[...p.querySelectorAll('.secondPageHeader > *')]
					.map(el => getComputedStyle(el).fontSize)]),
			text: pages.filter(p => !p.matches('.hiloulot')).map(p => p.textContent)
		};
	});
	return { ...result, ms: result.marks.ready, digest: createHash('sha256').update(JSON.stringify(text)).digest('hex'),
		layout: createHash('sha256').update(JSON.stringify(geometry)).digest('hex'),
		startMiB: samples[0], endMiB: samples.at(-1), peakSample: samples.indexOf(Math.max(...samples)),
		sunrises: sunriseStatus(messages), messages, failed: [...failed].sort(),
		peakMiB: samples.length ? Math.max(...samples) : null, samples: samples.length };
}

const fresh = [], repeat = [];
for (let pair = 1; pair <= pairs; pair++) {
	const browser = await chromium.launch({ args: ['--disable-gpu', '--in-process-gpu'] });
	let sampler;
	try {
		const page = await browser.newPage();
		await page.addInitScript(instrument, EXTRA_PAGES);
		sampler = await memorySampler(browser);
		if (sampler && !await sampler.sample()) throw Error("Cannot read Chromium private bytes");
		for (const runs of [fresh, repeat]) {
			const run = await measure(page, sampler, runs === repeat);
			runs.push(run);
			const matchesFirst = comparePages(fresh[0], run);
			console.log(JSON.stringify({ pair, browser: browser.version(), reload: runs === repeat, matchesFirst, ...run }));
			if (!matchesFirst) process.exitCode = 1;
		}
	} finally {
		sampler?.close();
		await browser.close();
	}
}
console.log(JSON.stringify({ fresh: summarize(fresh), repeat: summarize(repeat) }));
