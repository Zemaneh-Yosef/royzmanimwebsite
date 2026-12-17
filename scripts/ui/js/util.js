// @ts-check

/** Tells the page what a component does: "ui:show", "ui:shown", "ui:hide", "ui:hidden". They bubble.
 * @param {Element} el @param {string} name @param {object} [detail] */
export const emit = (el, name, detail) => el.dispatchEvent(new CustomEvent(`ui:${name}`, { bubbles: true, detail }));

/** The element a trigger's attribute names ("#id")
 * @param {Element} trigger @param {string} attr @returns {HTMLElement | null} */
export function target(trigger, attr) {
	const selector = trigger.getAttribute(attr);
	return selector ? document.querySelector(selector) : null;
}

/** The closest match above an event's target @param {Event} e @param {string} selector @returns {HTMLElement | null} */
export const hit = (e, selector) => e.target instanceof Element ? e.target.closest(selector) : null;

/** @param {Element} el */
export const isRTL = (el) => getComputedStyle(el).direction === "rtl";

/** @param {Element} root @returns {HTMLElement[]} */
export const focusable = (root) => /** @type {HTMLElement[]} */ ([...root.querySelectorAll(
	'a[href], button, input, select, textarea, summary, iframe, [tabindex]')])
	.filter((el) => !el.matches(':disabled, [tabindex="-1"]') && el.getClientRects().length > 0);

/** A length in rem, in pixels @param {number} n */
export const rem = (n) => n * parseFloat(getComputedStyle(document.documentElement).fontSize);

/**
 * Puts a fixed popup by its anchor, on the other side where there is no room
 * @param {HTMLElement} popup @param {Element} anchor
 * @param {{ side?: string, matchWidth?: boolean, fit?: boolean }} [options] fit: scroll inside the room there is
 */
export function place(popup, anchor, { side = "bottom", matchWidth = false, fit = false } = {}) {
	const a = anchor.getBoundingClientRect(), edge = rem(.5), gap = rem(.375);
	const width = document.documentElement.clientWidth, height = window.innerHeight;
	if (matchWidth) popup.style.width = `${a.width}px`;
	if (fit) popup.style.maxHeight = "";
	if (isRTL(anchor)) side = side === "start" ? "end" : side === "end" ? "start" : side;

	let p = popup.getBoundingClientRect();
	let x, y;
	if (side === "start" || side === "end") {
		x = side === "end" ? a.right + gap : a.left - gap - p.width;
		if (x + p.width > width - edge) x = a.left - gap - p.width;
		if (x < edge) x = a.right + gap;
		y = a.top + (a.height - p.height) / 2;
	} else {
		const below = height - a.bottom - gap - edge, above = a.top - gap - edge;
		const onTop = side === "top" ? above >= p.height || above > below : below < p.height && above > below;
		if (fit) {
			popup.style.maxHeight = `${Math.max(rem(7.5), onTop ? above : below)}px`;
			p = popup.getBoundingClientRect();
		}
		y = onTop ? a.top - gap - p.height : a.bottom + gap;
		x = popup.classList.contains("tooltip") ? a.left + (a.width - p.width) / 2 : isRTL(anchor) ? a.right - p.width : a.left;
	}
	popup.style.left = `${Math.max(edge, Math.min(x, width - edge - p.width))}px`;
	popup.style.top = `${Math.max(edge, Math.min(y, height - edge - p.height))}px`;
}
