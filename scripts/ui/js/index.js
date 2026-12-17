// @ts-check
// The site's UI library. Loading it is enough for everything driven by data attributes; the exports are for scripts.
import { startDialogs } from "./dialog.js";
import { startMenus } from "./menu.js";
import { startReveal } from "./reveal.js";
import { startCarousels, startCollapses, startRipples, startTooltips } from "./small.js";
import { setUpTabs, startTabs } from "./tabs.js";

export { openDialog, closeDialog } from "./dialog.js";
export { closeMenu, Suggest } from "./menu.js";
export { toast, watchSections } from "./small.js";
export { setUpTabs, showTab } from "./tabs.js";

startMenus(); // first: an open menu takes the Escape before a dialog does
startDialogs();
startTabs();
startTooltips();
startCollapses();
startCarousels();
startRipples();
startReveal();
setUpTabs(document); // a module runs once the page is parsed
