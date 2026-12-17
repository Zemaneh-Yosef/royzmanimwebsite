// @ts-check
// <div class="tabs" role="tablist"><button role="tab" data-tab="#pane" aria-selected="true">…
import { emit, hit, isRTL, target } from "./util.js";

/** @param {Element} tab @returns {HTMLElement[]} */
const siblings = (tab) => [...(tab.closest('[role="tablist"]')?.querySelectorAll("[data-tab]") ?? [])].map((t) => /** @type {HTMLElement} */ (t));

/** The filled pill behind the chosen tab is the tab bar's own (::before, controls.css), so that it can slide from one
 * tab to the next: it is put where the chosen tab is, and again whenever the bar's size changes (fonts, the language,
 * a dialog opening). Each tab's own fill is the fallback until then, and where the system picks the colours.
 * @param {Element | null} list */
function placePill(list) {
	const tab = /** @type {HTMLElement | null} */ (list?.querySelector('[data-tab][aria-selected="true"]'));
	if (!list || !(list instanceof HTMLElement) || !tab || !tab.offsetWidth) return;
	list.setAttribute("data-pill", ""); // first: it makes the bar the box the tab's offsets are measured from
	list.style.setProperty("--pill-x", `${tab.offsetLeft}px`);
	list.style.setProperty("--pill-y", `${tab.offsetTop}px`);
	list.style.setProperty("--pill-w", `${tab.offsetWidth}px`);
	list.style.setProperty("--pill-h", `${tab.offsetHeight}px`);
}
const watched = new WeakSet();
const resized = typeof ResizeObserver === "function" ? new ResizeObserver((entries) => entries.forEach((e) => placePill(e.target))) : null;
/** @param {Element | null} list */
function watch(list) {
	if (!list || watched.has(list)) return;
	watched.add(list);
	resized?.observe(list);
}

/** @param {HTMLElement} tab @param {boolean} [quiet] no events and no motion: the first showing */
export function showTab(tab, quiet = false) {
	const changed = tab.getAttribute("aria-selected") !== "true";
	for (const other of siblings(tab)) {
		const on = other === tab, pane = target(other, "data-tab");
		other.setAttribute("aria-selected", String(on));
		other.tabIndex = on ? 0 : -1;
		if (!pane) continue;
		if (on && pane.hidden && !quiet) { // the new view fades in (controls.css)
			pane.classList.add("tab-in");
			pane.addEventListener("animationend", () => pane.classList.remove("tab-in"), { once: true });
		}
		pane.hidden = !on;
		pane.setAttribute("role", "tabpanel");
		other.setAttribute("aria-controls", pane.id);
		if (other.id) pane.setAttribute("aria-labelledby", other.id);
	}
	const list = tab.closest('[role="tablist"]');
	watch(list);
	placePill(list);
	if (changed && !quiet) emit(tab, "shown");
}

/** @param {ParentNode} root */
export const setUpTabs = (root) => root.querySelectorAll('[data-tab][aria-selected="true"]')
	.forEach((tab) => showTab(/** @type {HTMLElement} */ (tab), true));

export function startTabs() {
	document.addEventListener("click", (e) => {
		const tab = hit(e, "[data-tab]");
		if (tab) showTab(tab);
	});
	document.addEventListener("keydown", (e) => {
		const tab = hit(e, "[data-tab]");
		if (!tab) return;
		const tabs = siblings(tab), at = tabs.indexOf(tab), forward = isRTL(tab) ? "ArrowLeft" : "ArrowRight";
		const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1
			: e.key === "ArrowLeft" || e.key === "ArrowRight" ? (at + (e.key === forward ? 1 : -1) + tabs.length) % tabs.length : -1;
		if (to < 0) return;
		e.preventDefault();
		showTab(tabs[to]);
		tabs[to].focus();
	});
}
