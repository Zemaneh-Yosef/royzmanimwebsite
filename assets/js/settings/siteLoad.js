// @ts-check

// What every page on the new layout (_layouts/site.html) sets up once it has loaded: the language, the sidebar and
// the Settings dialog. The library (assets/libraries/ui/ui.js) runs the dialogs, menus and tips by itself.
// docLoad.js does this for the old pages, with Bootstrap and MDB.

import { handleLanguage } from "./handler.js";
import { setUpSettingsDialog } from "./settingsDialog.js";
import "../features/placesList.js";

const SIDEBAR_WIDE_KEY = "sidebarWide";

/** The sidebar, slim (icons with tips) or wide (the logo, the saved places, labels by the icons). docLoadBlock.js
 * puts the class on before the page shows, so that it doesn't jump. */
function setUpSidebar() {
	const sidebar = document.getElementById("sidebar");
	const toggle = sidebar?.querySelector("[data-sidebar-toggle]");
	if (!sidebar || !toggle) return;
	/** @param {boolean} wide */
	const show = (wide) => {
		document.documentElement.classList.toggle("sidebar-wide", wide);
		const label = wide ? "Narrower sidebar" : "Wider sidebar";
		toggle.setAttribute("aria-label", label);
		toggle.setAttribute("data-tip", label);
		// wide, the labels say it all
		sidebar.querySelectorAll("[data-tip]").forEach((el) => el.toggleAttribute("data-tip-off", wide));
	};
	show(document.documentElement.classList.contains("sidebar-wide"));
	toggle.addEventListener("click", () => {
		const wide = !document.documentElement.classList.contains("sidebar-wide");
		try { localStorage.setItem(SIDEBAR_WIDE_KEY, String(wide)); } catch (e) { /* blocked: this page only */ }
		show(wide);
	});
}

function start() {
	handleLanguage();
	setUpSidebar();
	setUpSettingsDialog();
}

// a module runs once the page is parsed, maybe after DOMContentLoaded
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
else start();
