// @ts-check
// <div class="tabs" role="tablist"><button role="tab" data-tab="#pane" aria-selected="true">…
import { emit, hit, isRTL, target } from "./util.js";

/** @param {Element} tab @returns {HTMLElement[]} */
const siblings = (tab) => [...(tab.closest('[role="tablist"]')?.querySelectorAll("[data-tab]") ?? [])].map((t) => /** @type {HTMLElement} */ (t));

/** @param {HTMLElement} tab @param {boolean} [quiet] no events: the first showing */
export function showTab(tab, quiet = false) {
	const changed = tab.getAttribute("aria-selected") !== "true";
	for (const other of siblings(tab)) {
		const on = other === tab, pane = target(other, "data-tab");
		other.setAttribute("aria-selected", String(on));
		other.tabIndex = on ? 0 : -1;
		if (!pane) continue;
		pane.hidden = !on;
		pane.setAttribute("role", "tabpanel");
		other.setAttribute("aria-controls", pane.id);
		if (other.id) pane.setAttribute("aria-labelledby", other.id);
	}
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
