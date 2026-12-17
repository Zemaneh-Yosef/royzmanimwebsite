// @ts-check
// A menu: <button data-menu="#m">…</button><div class="menu" id="m" hidden><button class="menu-item">…
// A popover, a menu holding text and links: <button data-popover="#p" aria-label="…">…</button>
//   <div class="menu popover" id="p" role="dialog" hidden><p>…</p><a href="#" data-dialog="#more">…</a></div>
//   a link or button in it closes it as it does its own work
// Suggestions under a search box: new Suggest(input, menu, { onPick })
import { emit, focusable, hit, place, target } from "./util.js";

/** @type {{ menu: HTMLElement, trigger: HTMLElement } | null} */
let current = null;

/** @param {boolean} [refocus] */
export function closeMenu(refocus = false) {
	if (!current) return;
	const { menu, trigger } = current;
	current = null;
	menu.hidden = true;
	trigger.setAttribute("aria-expanded", "false");
	if (refocus) trigger.focus();
	emit(menu, "hidden");
}

/** @param {HTMLElement} trigger */
function openMenu(trigger) {
	const menu = target(trigger, trigger.hasAttribute("data-popover") ? "data-popover" : "data-menu");
	if (!menu) return;
	closeMenu();
	// a popover sits in the page's text, where a container (container-type) would hold it in place
	if (menu.classList.contains("popover") && menu.parentElement !== document.body) document.body.append(menu);
	current = { menu, trigger };
	menu.hidden = false;
	trigger.setAttribute("aria-expanded", "true");
	place(menu, trigger, { fit: true });
	focusable(menu)[0]?.focus({ preventScroll: true });
	emit(menu, "shown");
}

export function startMenus() {
	document.addEventListener("click", (e) => {
		const trigger = hit(e, "[data-menu], [data-popover]");
		if (trigger) {
			e.preventDefault();
			current?.trigger === trigger ? closeMenu() : openMenu(trigger);
		} else if (current && (hit(e, ".menu-item, .popover a, .popover button") || !current.menu.contains(/** @type {Node} */ (e.target)))) closeMenu();
	});
	document.addEventListener("keydown", (e) => {
		if (!current) return;
		const items = focusable(current.menu), at = items.indexOf(/** @type {HTMLElement} */ (document.activeElement));
		const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
		if (e.key === "Escape") { e.preventDefault(); closeMenu(true); }
		else if (e.key === "Tab") closeMenu(true);
		else if (to !== undefined && items.length) { e.preventDefault(); items[(to + items.length) % items.length].focus(); }
	}, true); // before a dialog sees the Escape
	const follow = () => { if (current) place(current.menu, current.trigger, { fit: true }); };
	window.addEventListener("resize", follow);
	document.addEventListener("scroll", (e) => { if (e.target !== current?.menu) follow(); }, { capture: true, passive: true });
}

let ids = 0;

/** A search box's suggestions: the focus stays in the box, the arrows move through the list */
export class Suggest {
	/** @type {{ label: string, value: any }[]} */
	items = [];
	at = -1;

	/** @param {HTMLInputElement} input @param {HTMLElement} menu @param {{ onPick: (value: any, label: string) => void }} options */
	constructor(input, menu, { onPick }) {
		this.input = input;
		this.menu = menu;
		this.onPick = onPick;
		menu.id ||= `ui-suggest-${++ids}`;
		menu.setAttribute("role", "listbox");
		for (const [name, value] of Object.entries({ role: "combobox", "aria-autocomplete": "list", "aria-expanded": "false", "aria-controls": menu.id, autocomplete: "off" }))
			input.setAttribute(name, value);

		input.addEventListener("keydown", (e) => {
			if (menu.hidden) return;
			if (e.key === "ArrowDown" || e.key === "ArrowUp") {
				e.preventDefault();
				const count = this.items.length, step = e.key === "ArrowDown" ? 1 : -1;
				this.mark(this.at < 0 ? (step > 0 ? 0 : count - 1) : (this.at + step + count) % count);
			} else if (e.key === "Enter" && this.at >= 0) { e.preventDefault(); this.pick(this.at); }
			else if (e.key === "Escape") { e.preventDefault(); this.hide(); }
		});
		input.addEventListener("blur", () => this.hide());
		menu.addEventListener("mousedown", (e) => e.preventDefault()); // keeps the focus in the box
		menu.addEventListener("click", (e) => {
			const option = hit(e, '[role="option"]');
			if (option) this.pick([...menu.children].indexOf(option));
		});
		const follow = () => { if (!menu.hidden) place(menu, input, { matchWidth: true, fit: true }); };
		window.addEventListener("resize", follow);
		document.addEventListener("scroll", (e) => { if (e.target !== menu) follow(); }, { capture: true, passive: true });
	}

	/** @param {{ label: string, value: any }[]} items none hides the list */
	show(items) {
		this.items = items;
		this.menu.textContent = "";
		this.menu.append(...items.map(({ label }, i) => {
			const option = document.createElement("div");
			option.className = "menu-item";
			option.id = `${this.menu.id}-${i}`;
			option.setAttribute("role", "option");
			option.textContent = label;
			return option;
		}));
		this.mark(-1);
		this.menu.hidden = !items.length;
		this.input.setAttribute("aria-expanded", String(items.length > 0));
		if (items.length) place(this.menu, this.input, { matchWidth: true, fit: true });
	}

	hide() { this.show([]); }

	/** @param {number} at */
	mark(at) {
		this.at = at;
		[...this.menu.children].forEach((option, i) => {
			option.classList.toggle("is-current", i === at);
			option.setAttribute("aria-selected", String(i === at));
			if (i === at) option.scrollIntoView({ block: "nearest" });
		});
		if (at < 0) this.input.removeAttribute("aria-activedescendant");
		else this.input.setAttribute("aria-activedescendant", this.menu.children[at].id);
	}

	/** @param {number} at */
	pick(at) {
		const { label, value } = this.items[at];
		this.hide();
		this.onPick(value, label);
	}
}
