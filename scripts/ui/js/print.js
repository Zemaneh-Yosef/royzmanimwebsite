// @ts-check
// Printing: folds marked data-print-open (<details data-print-open>) that are closed open for the print and close
// again after it, so the sheet shows what they hold. Only those: a page's other folds (each of the calendar's times
// holds a long explanation) print as they are. An <img data-print-src> (in a .print-only part) is fetched only then:
// nothing is downloaded for a print on a visit that doesn't print. media.css does the rest. Not on pages with a look of their own (data-fixed-look).

export function startPrint() {
	if (document.documentElement.hasAttribute("data-fixed-look")) return;
	/** @type {HTMLDetailsElement[]} */
	let opened = [];
	window.addEventListener("beforeprint", () => {
		document.querySelectorAll("img[data-print-src]:not([src])").forEach((img) => {
			img.setAttribute("src", img.getAttribute("data-print-src") ?? "");
		});
		opened = [...document.querySelectorAll("details[data-print-open]:not([open])")].map((el) => /** @type {HTMLDetailsElement} */ (el));
		opened.forEach((el) => { el.open = true; });
	});
	window.addEventListener("afterprint", () => {
		opened.forEach((el) => { el.open = false; });
		opened = [];
	});
}
