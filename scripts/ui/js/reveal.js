// @ts-check
// The faint light on the borders of controls near the pointer, from the design guidelines. Areas with their own
// look opt out with data-no-reveal; a group's items join in with data-reveal.

import { rem } from "./util.js";

const TARGETS = ".btn, summary, .field, [data-reveal] > *";

export function startReveal() {
	const still = matchMedia("(prefers-reduced-motion: reduce)");
	let frame = 0, x = 0, y = 0;
	/** @type {Set<Element>} */
	let lit = new Set();

	const dim = () => {
		cancelAnimationFrame(frame);
		frame = 0;
		lit.forEach((el) => el.removeAttribute("data-lit"));
		lit = new Set();
	};

	const draw = () => {
		frame = 0;
		// with a dialog open, only what's in it lights up
		const covers = document.querySelectorAll(".dialog:not([hidden])");
		/** @type {[HTMLElement, DOMRect][]} */
		const near = [];
		const reach = rem(parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--reach")));
		for (const el of (covers[covers.length - 1] ?? document).querySelectorAll(TARGETS)) {
			if (el.matches(':disabled, [aria-disabled="true"]') || el.closest("[data-no-reveal]")) continue;
			if (el.parentElement?.closest("[data-reveal] > *")) continue;
			const r = el.getBoundingClientRect();
			if (!r.width || !r.height) continue;
			const dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom);
			if (dx * dx + dy * dy < reach * reach) near.push([/** @type {HTMLElement} */ (el), r]);
		}
		const next = new Set(near.map(([el]) => el));
		lit.forEach((el) => { if (!next.has(/** @type {HTMLElement} */ (el))) el.removeAttribute("data-lit"); });
		for (const [el, r] of near) {
			el.style.setProperty("--rx", `${x - r.left}px`);
			el.style.setProperty("--ry", `${y - r.top}px`);
			el.setAttribute("data-lit", "");
		}
		lit = next;
	};

	document.addEventListener("pointermove", (e) => {
		if (e.pointerType === "touch" || still.matches) return;
		x = e.clientX; y = e.clientY;
		frame ||= requestAnimationFrame(draw);
	}, { passive: true });
	document.addEventListener("pointerout", (e) => { if (!e.relatedTarget) dim(); }, { passive: true });
	document.addEventListener("scroll", () => { if (lit.size) frame ||= requestAnimationFrame(draw); }, { capture: true, passive: true });
}
