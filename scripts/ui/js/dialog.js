// @ts-check
// <div class="dialog" id="x" role="dialog" aria-modal="true" aria-labelledby="t" hidden><div class="dialog-box">…
// Opened by data-dialog="#x", closed by data-close, Escape or a press outside (data-static keeps those two off).
// Not the native <dialog>, which Safari only has from 15.4.
import { emit, focusable, hit, target } from "./util.js";

/** Open dialogs, the top one last @type {{ el: HTMLElement, opener: Element | null }[]} */
const open = [];

/** @param {HTMLElement | null} el @param {Element | null} [opener] gets the focus back */
export function openDialog(el, opener = document.activeElement) {
	if (!el || open.some((d) => d.el === el)) return;
	stopClosing(el);
	emit(el, "show", { opener });
	const bar = window.innerWidth - document.documentElement.clientWidth;
	if (!open.length && bar > 0) document.body.style.paddingInlineEnd = `${bar}px`;
	document.documentElement.classList.add("has-dialog");
	el.hidden = false;
	el.style.zIndex = "";
	el.style.zIndex = String(Number(getComputedStyle(el).zIndex) + open.length); // one opened from another lies over it
	open.push({ el, opener });
	const box = /** @type {HTMLElement} */ (el.querySelector(".dialog-box") ?? el);
	box.tabIndex = -1;
	/** @type {HTMLElement} */ (el.querySelector("[autofocus]") ?? box).focus({ preventScroll: true });
	emit(el, "shown", { opener });
}

/** @param {HTMLElement | null} el */
export function closeDialog(el) {
	const at = open.findIndex((d) => d.el === el);
	if (!el || at < 0) return;
	emit(el, "hide");
	const [{ opener }] = open.splice(at, 1);
	if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
	// it fades out first (surfaces.css); hidden once that ends, or at the latest after a moment, if no animation runs
	el.classList.add("is-closing");
	const done = () => {
		stopClosing(el);
		el.hidden = true;
		if (!open.length) {
			document.documentElement.classList.remove("has-dialog");
			document.body.style.paddingInlineEnd = "";
		}
		emit(el, "hidden");
	};
	/** @param {AnimationEvent} e */
	const ended = (e) => { if (e.target === el) done(); };
	el.addEventListener("animationend", ended);
	closing.set(el, { timer: setTimeout(done, 300), ended });
}

/** Dialogs fading out: the timer that hides them, and what hides them when the fade ends
 * @type {Map<HTMLElement, { timer: ReturnType<typeof setTimeout>, ended: (e: AnimationEvent) => void }>} */
const closing = new Map();

/** The fade is over, or it was opened again meanwhile and stays open @param {HTMLElement} el */
function stopClosing(el) {
	const fading = closing.get(el);
	if (!fading) return;
	clearTimeout(fading.timer);
	el.removeEventListener("animationend", fading.ended);
	closing.delete(el);
	el.classList.remove("is-closing");
}

export function startDialogs() {
	/** where the press began: a text selection dragged out of the box doesn't close it @type {EventTarget | null} */
	let pressed = null;
	document.addEventListener("mousedown", (e) => { pressed = e.target; });
	document.addEventListener("click", (e) => {
		const opener = hit(e, "[data-dialog]");
		if (opener) {
			e.preventDefault();
			openDialog(target(opener, "data-dialog"), opener);
			return;
		}
		const closer = hit(e, "[data-close]");
		const dialog = /** @type {HTMLElement | null} */ (closer?.closest(".dialog") ?? null);
		if (dialog) closeDialog(dialog);
		else if (e.target === pressed && e.target instanceof HTMLElement && e.target.matches(".dialog:not([data-static])"))
			closeDialog(e.target);
	});
	document.addEventListener("keydown", (e) => {
		const top = open[open.length - 1]?.el;
		if (!top || e.defaultPrevented) return;
		if (e.key === "Escape" && !top.hasAttribute("data-static")) closeDialog(top);
		if (e.key !== "Tab") return;
		const items = focusable(top), first = items[0], last = items[items.length - 1], now = document.activeElement;
		const outside = !top.contains(now) || now === top.querySelector(".dialog-box");
		if (!first) e.preventDefault();
		else if (e.shiftKey && (now === first || outside)) { e.preventDefault(); last.focus(); }
		else if (!e.shiftKey && (now === last || !top.contains(now))) { e.preventDefault(); first.focus(); }
	});
}
