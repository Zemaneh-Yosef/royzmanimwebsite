// @ts-check
// Auto-fit for the printouts (assets/css/print.css). Sizes come from the type scale, so a page normally fits as
// laid out. When one still overflows (a month with many holidays, a long location name), what is on it shrinks
// evenly by the largest factor that fits, never below MIN_FIT. A page that doesn't fit even then is left at full
// size, outlined on screen, and listed in a warning bar that doesn't print.

export const MIN_FIT = 0.9;
/** bisection stops when the factor is known to within this */
const PRECISION = 0.005;

/**
 * Whether what is on the page reaches past its edges, where printing cuts it off: one of its blocks in the flow
 * sticks out. Not scrollHeight: that also counts the spacing after the last block, which made pages showing
 * everything look too full (the Weekly's). Positioned children (artwork that bleeds off the page) don't count.
 * @param {HTMLElement} page
 */
export function overflows(page) {
	const box = page.getBoundingClientRect();
	for (const child of page.children) {
		const position = getComputedStyle(child).position;
		if (position == 'absolute' || position == 'fixed')
			continue;
		const r = child.getBoundingClientRect();
		if (r.height && (r.bottom > box.bottom + 1 || r.top < box.top - 1 || r.right > box.right + 1 || r.left < box.left - 1))
			return true;
	}
	return false;
}

/** @param {HTMLElement} page @param {number} factor */
function setFit(page, factor) {
	if (factor >= 1) {
		page.removeAttribute('data-print-fit');
		page.style.removeProperty('--print-fit');
	} else {
		page.setAttribute('data-print-fit', '');
		page.style.setProperty('--print-fit', factor.toString());
	}
}

/**
 * All pages are bisected together: every factor is written, then every overflow is read, so each round costs
 * one layout for the whole document.
 * @param {Iterable<Element>} pages each must have a fixed size (its content can overflow it)
 * @param {(page: HTMLElement, index: number) => string} [label] how the warning names a page
 * @returns {{ shrunk: HTMLElement[], overflowing: HTMLElement[] }}
 */
export function fitPages(pages, label = (_, i) => `page ${i + 1}`) {
	const all = /** @type {HTMLElement[]} */ ([...pages].filter(p => p instanceof HTMLElement));
	document.querySelector('.printFitWarning')?.remove();

	for (const page of all) {
		setFit(page, 1);
		page.removeAttribute('data-print-overflow');
	}

	const tooBig = all.filter(overflows);

	// Pages that don't fit even at the minimum stay as they are
	tooBig.forEach(page => setFit(page, MIN_FIT));
	const overflowing = tooBig.filter(overflows);
	for (const page of overflowing) {
		setFit(page, 1);
		page.setAttribute('data-print-overflow', '');
	}

	let pending = tooBig
		.filter(page => !overflowing.includes(page))
		.map(el => ({ el, lo: MIN_FIT, hi: 1, mid: 1 }));
	const shrunk = pending.map(s => s.el);

	while (pending.length) {
		for (const s of pending) { // writes
			s.mid = (s.lo + s.hi) / 2;
			setFit(s.el, s.mid);
		}
		for (const s of pending) { // reads
			if (overflows(s.el)) s.hi = s.mid;
			else s.lo = s.mid;
		}
		pending = pending.filter(s => {
			const done = s.hi - s.lo <= PRECISION;
			if (done) setFit(s.el, s.lo); // the largest factor known to fit
			return !done;
		});
	}

	if (overflowing.length) {
		const bar = document.createElement('div');
		bar.className = 'printFitWarning';
		bar.setAttribute('role', 'alert');
		bar.textContent = `Doesn't fit its page even at ${Math.round(MIN_FIT * 100)}% (outlined): `
			+ overflowing.map(page => label(page, all.indexOf(page))).join(', ');
		document.body.appendChild(bar);
	}

	return { shrunk, overflowing };
}
