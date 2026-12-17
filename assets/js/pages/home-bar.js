// @ts-check
// The home page's bar and logo (pages/home-preview.html, assets/css/home.css), on the site's UI library: what
// landing.js does for the old home page with Bootstrap. The logo shrinks as the page scrolls; the bar turns solid
// once the page has scrolled; the menu (phones) closes when one of its links is used; the link of the section in
// view is marked; the big logo steps aside while a dialog is open.

import { watchSections } from "../../libraries/ui/ui.js";

const bar = /** @type {HTMLElement} */ (document.getElementById("mainNav"));
const links = /** @type {HTMLElement} */ (document.getElementById("navbarResponsive"));
const toggle = /** @type {HTMLElement} */ (bar.querySelector("[data-collapse]"));
const logo = /** @type {HTMLImageElement} */ (document.getElementById("logo"));

// The logo shrinks by transform only (home.css); it needs the end size as a scale of the start size.
function setLogoEndScale() {
	if (logo.classList.contains("nav-open")) return;
	const style = getComputedStyle(logo);
	const endWidth = style.getPropertyValue("--logo-end-width").trim(); // "16em"
	const endPx = parseFloat(endWidth) * (endWidth.endsWith("rem")
		? parseFloat(getComputedStyle(document.documentElement).fontSize)
		: endWidth.endsWith("em") ? parseFloat(style.fontSize) : 1);
	if (logo.offsetWidth && endPx)
		logo.style.setProperty("--logo-end-scale", (endPx / logo.offsetWidth).toString());
}
setLogoEndScale();
logo.addEventListener("load", setLogoEndScale);
window.addEventListener("resize", setLogoEndScale, { passive: true });

// Browsers without scroll-driven animations (Safari): --scroll-ratio while scrolling
if (!CSS.supports("animation-timeline", "scroll()"))
	window.addEventListener("scroll", () => {
		document.documentElement.style.setProperty("--scroll-ratio", Math.min(window.scrollY / 400, 1).toString());
	}, { passive: true });

const updateBar = () => bar.classList.toggle("is-solid", window.scrollY > 80 || links.classList.contains("is-open"));
window.addEventListener("scroll", updateBar, { passive: true });
updateBar();

// The menu on phones: a small logo at the top while it is open; it closes once a link is used
links.addEventListener("ui:shown", () => { logo.classList.add("nav-open"); updateBar(); });
links.addEventListener("ui:hidden", () => { logo.classList.remove("nav-open"); setLogoEndScale(); updateBar(); });
links.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => {
	if (links.classList.contains("is-open")) toggle.click();
}));

watchSections(bar);

// The big logo sits above the page; it steps aside while a dialog is open
document.addEventListener("ui:show", (e) => { if (/** @type {Element} */ (e.target).matches(".dialog")) logo.style.display = "none"; });
document.addEventListener("ui:hidden", (e) => { if (/** @type {Element} */ (e.target).matches(".dialog")) logo.style.removeProperty("display"); });
