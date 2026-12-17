// @ts-check
// Tooltip (data-tip="text", data-tip-side="end"; data-tip-off silences it), collapse (data-collapse="#id"),
// toast, carousel (data-go="prev|next|0…" inside .carousel), the menu link of the section in view, and the
// ripple of a flat button (.btn-flat).
import { emit, hit, place, target } from "./util.js";

export function startTooltips() {
	const tip = document.createElement("div");
	tip.className = "tooltip";
	tip.id = "ui-tooltip";
	tip.setAttribute("role", "tooltip");
	tip.hidden = true;
	/** @type {HTMLElement | null} */
	let on = null;
	const hide = () => {
		on?.removeAttribute("aria-describedby");
		on = null;
		tip.hidden = true;
	};
	/** @param {HTMLElement | null} el */
	const show = (el) => {
		if (el === on) return;
		hide();
		if (!el || el.hasAttribute("data-tip-off") || !el.dataset.tip) return;
		on = el;
		tip.textContent = el.dataset.tip;
		document.body.appendChild(tip);
		tip.hidden = false;
		el.setAttribute("aria-describedby", tip.id);
		place(tip, el, { side: el.dataset.tipSide ?? "top" });
	};
	document.addEventListener("pointerover", (e) => { if (e.pointerType !== "touch") show(hit(e, "[data-tip]")); });
	document.addEventListener("focusin", (e) => {
		// a browser without :focus-visible throws on it: the tip then shows on every focus
		let visible = true;
		try { visible = /** @type {Element} */ (e.target).matches(":focus-visible"); } catch (_) { /* shown */ }
		show(visible ? hit(e, "[data-tip]") : null);
	});
	document.addEventListener("focusout", hide);
	document.addEventListener("click", hide);
	document.addEventListener("scroll", hide, { capture: true, passive: true });
	document.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
}

export function startCollapses() {
	document.addEventListener("click", (e) => {
		const trigger = hit(e, "[data-collapse]"), el = trigger && target(trigger, "data-collapse");
		if (!trigger || !el) return;
		const open = el.classList.toggle("is-open");
		trigger.setAttribute("aria-expanded", String(open));
		emit(el, open ? "shown" : "hidden");
	});
}

/** A short message at the bottom of the screen, read out by screen readers
 * @param {string} text @param {{ ms?: number, closeLabel?: string }} [options] ms 0: until it's closed */
export function toast(text, { ms = 6000, closeLabel = "Close" } = {}) {
	let host = document.querySelector(".toasts");
	if (!host) {
		host = document.createElement("div");
		host.className = "toasts";
		host.setAttribute("role", "status");
		document.body.appendChild(host);
	}
	const el = document.createElement("div"), message = document.createElement("span"), close = document.createElement("button");
	el.className = "toast floating";
	message.className = "flex-fill";
	message.textContent = text;
	close.type = "button";
	close.className = "btn btn-close btn-sm";
	close.setAttribute("aria-label", closeLabel);
	close.innerHTML = '<i class="bi bi-x-lg" aria-hidden="true"></i>';
	close.addEventListener("click", () => el.remove());
	el.append(message, close);
	host.appendChild(el);
	if (ms) setTimeout(() => el.remove(), ms);
	return el;
}

/** @param {Element} carousel */
const slidesOf = (carousel) => {
	const track = /** @type {HTMLElement} */ (carousel.querySelector(".carousel-track"));
	const slides = [...track.children].map((s) => /** @type {HTMLElement} */ (s));
	return { track, slides, at: Math.round(Math.abs(track.scrollLeft) / (track.clientWidth || 1)) };
};

export function startCarousels() {
	document.addEventListener("click", (e) => {
		const button = hit(e, "[data-go]"), carousel = button?.closest(".carousel");
		if (!button || !carousel) return;
		const { track, slides, at } = slidesOf(carousel), go = button.dataset.go;
		const to = go === "prev" ? at - 1 : go === "next" ? at + 1 : Number(go);
		// counted from the first slide, so it also works right to left (where it goes below 0)
		track.scrollLeft = slides[(to + slides.length) % slides.length].offsetLeft - slides[0].offsetLeft;
	});
	document.addEventListener("scroll", (e) => {
		if (!(e.target instanceof Element) || !e.target.matches(".carousel-track")) return;
		const carousel = e.target.closest(".carousel");
		if (!carousel) return;
		const { at } = slidesOf(carousel);
		carousel.querySelectorAll(".carousel-dot").forEach((dot, i) => dot.setAttribute("aria-current", String(i === at)));
	}, { capture: true, passive: true });
}

/** Marks the link (href="#id") of the section in view with aria-current @param {Element} nav */
export function watchSections(nav) {
	const links = /** @type {HTMLAnchorElement[]} */ ([...nav.querySelectorAll('a[href^="#"]')]);
	const observer = new IntersectionObserver((entries) => {
		for (const entry of entries) {
			if (!entry.isIntersecting) continue;
			for (const link of links)
				link.hash === `#${entry.target.id}` ? link.setAttribute("aria-current", "true") : link.removeAttribute("aria-current");
		}
	}, { rootMargin: "-40% 0px -55%" });
	for (const link of links) {
		const section = document.getElementById(link.hash.slice(1));
		if (section) observer.observe(section);
	}
	return observer;
}

/** A ripple from where a flat button (.btn-flat) is pressed; it fades once the press ends. The stylesheet hides it
 * with reduced motion. */
export function startRipples() {
	document.addEventListener("pointerdown", (e) => {
		const button = /** @type {HTMLElement | null} */ (hit(e, ".btn-flat"));
		if (!button || button.matches(":disabled") || e.button !== 0) return;
		const box = button.getBoundingClientRect();
		// big enough to cover the button from the farthest corner
		const size = 2 * Math.hypot(Math.max(e.clientX - box.left, box.right - e.clientX), Math.max(e.clientY - box.top, box.bottom - e.clientY));
		const ripple = document.createElement("span");
		ripple.className = "ripple";
		ripple.setAttribute("aria-hidden", "true");
		Object.assign(ripple.style, {
			width: `${size}px`, height: `${size}px`,
			left: `${e.clientX - box.left - size / 2}px`, top: `${e.clientY - box.top - size / 2}px`
		});
		button.appendChild(ripple);
		const fade = () => {
			removeEventListener("pointerup", fade);
			removeEventListener("pointercancel", fade);
			ripple.classList.add("is-fading");
			setTimeout(() => ripple.remove(), 300);
		};
		addEventListener("pointerup", fade);
		addEventListener("pointercancel", fade);
	});
}
