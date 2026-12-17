# Handoff: moving the site to its own UI library

State on 2026-12-16, branch `ui-library` (from `main`, pushed to `origin`). Delete this file when the branch is merged.

## Keep this file current (the user asked for this)

The user moves between computers and Claude instances, so this file has to be enough to carry on from. Whoever works
on the branch updates it **in the same commit as the work**, and at the latest before stopping:

- tick off and add to "Progress" below: what is finished, what is half done and in which files, what was checked and what wasn't;
- add every new decision of the user's to "Decisions made", and open questions to "Waiting for the user";
- correct anything here that is no longer true, including the date above.

Start by pulling the branch and reading this file. Before stopping, commit, and ask the user whether to push:
without a push the other instance won't see it.

## Progress

- [x] Library and sample page, **approved by the user on 2026-12-16**
- [ ] Shared layout and dialogs: built and **reviewed by the user on 2026-12-16**, who asked to go on with the calendar;
  dialogs now fade in and out, and the header and sidebar follow the theme.
  - New layout `_layouts/site.html` (sidebar, narrow header with its menu, About menu, the shared dialogs), its
    styles in the library (`scripts/ui/css/shell.css`, tokens `--rail`, `--rail-wide`, `--with-sidebar`), its script
    `assets/js/settings/siteLoad.js` (language, sidebar, `settingsDialog.js`).
  - New includes: `_includes/dialogs/{text,settings,mobile,places,haskamot,not-supported}.html`,
    `_includes/ui/places-list.html`, `_includes/toasts/fail-toast-ui.html` (shown by removing `hidden`; location.js
    still shows the old one with `bootstrap.Toast`: change that with the home page).
  - `_layouts/flyer.html` (frozen copy) and its `_config.yml` rule are in.
  - `docLoadBlock.js`: opens the new not-supported dialog too; the old path is unchanged.
  - Checked: every built HTML page is byte-identical to before (Hazon Yosef, flyers, printouts, shul-walls and the
    unmigrated pages included). Hazon Yosef loads none of the changed files. The flyers, printouts and shul-walls
    load `docLoadBlock.js`, whose change only acts on the new dialog, which they don't have. In the browser: wide and
    slim sidebar, About menu, every dialog, Hebrew right to left, light and dark, phone width with the menu, no
    console errors. Not checked: real old browsers, the not-supported dialog in one.
  - `landing.html` is not touched: it moves with the home page.
  - Moving a page onto it: `layout: site`, and the library's markup for the page itself. Delete `pages/layout-preview.html` at the clean-up.
- [x] Calendar, part 1 of 2 (the page): built at `/calendar-preview`, approved by the user 2026-12-16
  - `pages/calendar-preview.html` (a converted copy of `calendar.html`, made by a script, every hook kept) and
    `assets/css/calendar.css`. `calendar.html`, `calendar.js` and `zmanim-list.js` are untouched.
  - Layout: one column in the markup's order; from a 54rem-wide page (a container query: `--day` + `--times` and the
    gap) the day and its cards on one side, centred, and the tabs on the other, as `#wideGrid` did. Browsers without
    container queries get the one column.
  - Times: `.timeDisplay` of a single time is `display: contents`, so "Up next" (now `badge badge-gold`) sits beside
    the name; in a pair it sits over its own time. `leftBorderForShita` draws the line between a pair.
  - Added `calendar2-event-fill` to `icons.json`: the date buttons write it as a character (`&#xF1FD;`).
  - Checked: desktop and phone, light and dark, Hebrew, a Friday (Shabbat card), the date picker, a description
    opening, no console errors; every existing built page byte-identical. Not checked: a fast day or Yom Tov.
- [ ] Calendar, part 2 of 2 (the four dialogs): **built, waiting for the user's review** (2026-12-16)
  - The calendar's own copies, on the library: `_includes/dialogs/calendar-{location,export,notifications,seasonal-hour}.html`,
    converted by a script from `_includes/modals/*` (ids, names and `data-*` hooks kept). The old ones stay: the old
    `calendar.html` uses all four until it is replaced, and `handasi-hazeman.html` uses `modals/location.html`.
  - Scripts (none reached by Hazon Yosef: traced its 64 modules): `export.js`, `notificationsModal.js`,
    `shaah-zmanit-modal.js`, `location-modal.js`, `pages/calendar.js` listen to the library's `ui:*` events beside
    Bootstrap's (checking `event.target`, as the events bubble from tabs inside); "is it open" reads `hidden` on a
    `.dialog`. `solar-icons.js` adds `data-dialog` to its "More details" link. `places.js`' `calendarLocation()` also
    accepts `/calendar-preview` (delete that with the preview).
  - The scripts still write a few Bootstrap names (`text-body-secondary`, `alert-success`, `table`, `spinner-border`,
    `bg-success`...): `calendar.css` gives them the library's look inside `.dialog`. Rename them in the scripts once
    `calendar.html` is gone, and drop those rules.
  - The date picker (`misc/date-picker.js`) styles itself with `--bs-*` variables: `calendar.css` sets them on
    `.zy-datepicker` to the library's tokens; the seasonal-hour graphic's `--bs-primary` likewise.
  - Tabs in the dialogs, on phones (under 36em): circles, all one size, icon over label. The user found the wrapped
    tabs uneven, chose icon over label, then asked (2026-12-16) that a shape be a circle or a pill, never "almost a
    circle": measure width against height and pick. Measured: the location and export tabs were 0.97 to 1.6 wide per
    tall across phone widths, so circles; from 600px up they are 3.2 and over, so pills. The page's own pills
    (Times/Learning, the action buttons) are 2.8 to 3.6, pills. Apply the same test to new rounded things. The export dialog's third pane had the wrong
    `aria-labelledby`; the library's tabs set it now.
  - Checked: all four open and fill in with their scripts, desktop and phone, light and dark, Hebrew (location),
    the date picker inside export, switching location tabs doesn't redraw the map; the old `/calendar` still opens its
    Bootstrap dialogs; every existing built page byte-identical. Not checked: a real export download, turning a
    notification on (the browser pane blocks notifications).
  - Once the user approves: the preview's content replaces `pages/calendar.html` (permalink `/calendar`), its old
    dialog includes go if nothing else uses them, and the Bootstrap-event listeners can go from the calendar-only scripts.
- [ ] Home page
- [ ] Simpler pages
- [ ] Clean-up, and comparison of Hazon Yosef, flyers, shul-walls and printouts with `main`

## Waiting for the user

- Other choices in the layout the user has seen but not commented on: the sidebar's rows box-shaped without the lines between them, the About menu as a glass menu,
  the settings' choices as segmented switches, and the dialogs' section headings one size larger (h3 under the
  dialog's h2). Also added to the library: a `.d-none` helper (placesList.js and pwa.js use it), the `list` icon, and
  `data-theme="dark"` now works on any element, not only the root.

## Where things stand

- The library is built (`scripts/ui/`, outputs in `assets/libraries/ui/`) and every component is on `/ui-sample`.
- **No page of the site uses it yet.** The new layout `site.html` is ready for them; only `/layout-preview` uses it.
- `/applecal` was deleted at the user's request, with no redirect.

## The goal

Apply the user's "Blended UI" design guidelines (full copy in [GUIDELINES.md](GUIDELINES.md); no Claude account is
needed) over the current design, replacing Bootstrap, MDBootstrap and
Material Web on the interactive pages with one library import, while keeping the Zemaneh Yosef brand.

The guidelines in short: Material base; glass only for what is pressed or floats, never glass on glass, content always
solid; a faint light on borders near the pointer; one primary button per view; every field has a floating label;
text contrast 4.5:1; a visible focus ring; reduced motion and reduced transparency respected; right-to-left
everywhere; themes are variables, never a branch on the theme's name.

## The user's standing rules

1. Weigh each task's size and use a cheaper Claude model in a subagent where that is more efficient. Always set the
   subagent's `model`: haiku for mechanical work, sonnet for some judgment, opus only for hard design or debugging,
   and say so first.
2. **All decisions go through the user**: anything ambiguous or that they did not specify. Do not assume; lay out the options.
3. **Hazon Yosef (hard rule)**: its code may change, its looks may not. Compare it before and after any change to
   something it shares with the main site: `core.css`, `locationSearch.css`, `_includes/location-find/hebrew.md`,
   `polyfills.html`, `pwa.html`, `assets/js/ui/location.js`, `assets/js/ui/zmanim-list.js`, `assets/js/core/`,
   `assets/js/misc/`, and Bootstrap/MDB/Material Web/Bootstrap Icons (layout `nothing_forceHB`). Check its location
   dialog and place selector too. Put this rule in every subagent's brief.
4. Nothing is pushed, merged or published without their go-ahead, asked for each time. The live site changes once, at the merge.

## Decisions made

- **Scope:** the interactive site (home, calendar, FAQ, Handasi, 3D horizon, offline, …). Flyers, shul-walls and
  printouts keep their old files and look, so Bootstrap stays in the repository for them. Flyers also use
  `_layouts/default.html` (the default in `_config.yml`), so give them a frozen copy of it before changing it.
- **Layout: keep everything where it is today, only restyle it.** In particular:
  - Navigation stays as is: slim/wide sidebar with saved places on desktop, top bar with a menu button on small
    screens, the ZY logo on its leaf background (`icon-bg`).
  - Calendar: day information beside the tabs (`.split`). The user wants neither px breakpoints nor fixed percentages:
    each side starts from what it has to hold (`--day`, `--times` in `tokens.css`) and they share the rest, about 45:55
    at full width; where both don't fit (about 55rem) they stack. The current `#wideGrid` in `style.css` has more areas
    (shabbat, levana, extra), centers the left side vertically, and on narrow screens shows levana and extra *after*
    the tabs: keep that when migrating, which `.split` alone doesn't do.
  - Notifications, Export (Digital), Copy to clipboard and Print belong to the Times Display tab, not the date card.
- **Migration path (2026-12-16):** the library can't share a page with Bootstrap (both have `.btn`, `.card`,
  `.container`…), so a **new layout `_layouts/site.html`** is built beside the old one and each page moves onto it
  when that page is migrated. `default.html` stays untouched until the last page has moved.
- **Flyers' frozen layout:** today's `default.html` copied to `_layouts/flyer.html`; a `_config.yml` default gives it
  to everything under `pages/flyers`. No flyer file is edited.
- **Dialogs in the layout step:** the frame, plus the simple shared dialogs (about, credits, haskamot, settings,
  mobile, places, not-supported) and the fail toast. The contents of location, export, notifications and shaah zmanit
  move with the calendar step. The old `_includes/modals/` stay for unmigrated pages and the flyers.
- **Checkpoint page:** a temporary unlinked page with only the new layout and its dialogs, deleted at clean-up.
- **Sidebar or header:** the sidebar shows from `--with-sidebar` (60rem), where the slim sidebar and the calendar's two
  sides fit; below it, the header with its menu button. Today this was 992px.
- **Header and sidebar colours (2026-12-16):** their own tokens (`--cover`, `--cover-2`, `--on-cover`, `--cover-muted`,
  `--cover-link`, `--cover-edge`, `--cover-line`, `--cover-hover`), which follow the theme: in light a deeper parchment
  than the page (`#d8c49a`→`#cbb382`, text `#2b2418`) with a darker gold edge (`#b8892e`); in dark navy and gold as
  before. Chosen from the two options in https://claude.ai/artifact/WJxmtGZe62ezNoJq9eCeWs. They no longer use
  `data-theme="dark"`.
- **Dialogs fade:** the dim and the box fade in on opening and out on closing (`.is-closing`, `dialog.js` hides
  them once the fade ends); off with reduced motion.
- **Calendar, in two checkpoints (2026-12-16):** first the page (date card, tabs, times list, Shabbat, Levana and
  special-day cards, Tekufa dialog, date picker), then its four big dialogs (location, export, notifications, seasonal
  hour). It is built as an unlinked copy, `pages/calendar-preview.html` (`/calendar-preview`), which replaces
  `calendar.html` once both are approved; until then `/calendar` stays on the old layout.
- **Calendar's "Select a date": keep both as today**: the full-width button (Hebrew always, English on phones) and the
  icon-only one in the date box (English, from tablet width up).
- **Calendar's one primary button** is "Select a date"; those four are secondary.
- **Home page:** keep the hero photo, gold logo and subtitle. In the location box, saved places and search come first
  and the instructions move below; no text is removed.
- **Themes:** both, following the device. Dark is navy and gold. Light takes its *colors* from parchment: nothing
  drawn (no scrolls, books, ornaments), no background patterns, and little contrast between cards and page.
- **Text:** system fonts only; light text is Bootstrap's `#212529`.
- **Sizes:** no magic numbers and no px. They come from the variables in `tokens.css` (or `em`), which grow with the screen
  through `--grow`; page width is three columns of `--column`. This replaced both 1100px and 1280px.
- **Times list:** descriptions slide open (`--slide`). All times are centered in one shared column, a single time over
  the line between a pair. Pairs (Shema, Minḥa, Nightfall…) are side by side
  where the list itself is at least `--times` wide (a container query) and one row per opinion otherwise. Browsers
  without container queries (before Chrome 105, Safari 16, Firefox 110) always get the rows.
- **Dialogs:** glass frame and title bar, solid scrolling body.
- **Icons:** Bootstrap Icons, only those in `icons.json`.
- **Old browsers:** still supported (Chrome 67, Firefox 78, Safari 14.1) with a simpler look. Not tested in real ones yet.

### Differences from today that the user approved with the design

- Descriptions open to their full length; today they open in a fixed-height box that scrolls (35vh, or 12.5vh short).
- "Up next" is a gold badge beside the name; today it is small text above the time.
- Opinion labels (MG'A, GR'A) are muted and not bold; today they are bold, in the text color.
- The four Times Display buttons are two by two; today they are one row of four from 768px up.
- Pairs of times also show side by side on tablets, where there is room; today only from 992px up.

## Next steps

1. Shared layout and dialogs: done (`_layouts/site.html`).
2. Calendar: part 2 waiting for the user's review; then swap the preview in for `pages/calendar.html` (see Progress).
3. Home: `pages/index.html`, `assets/css/landing.css`, `assets/js/pages/{home,landing}.js`.
4. The simpler pages; good work for a cheaper model.
5. Remove Bootstrap/MDB/Material from migrated pages only; update the credits dialog; compare Hazon Yosef, the flyers,
   shul-walls and printouts before and after; full build.

Watch for:

- `assets/js/settings/docLoadBlock.js` and `handler.js` swap right-to-left stylesheets by link ids `bs`, `mdb`, `bsr`.
- Bootstrap events become `ui:show`, `ui:shown`, `ui:hide`, `ui:hidden` (they bubble). `show.bs.modal` and the like are
  used in `assets/js/features/{export,notificationsModal}.js`, `assets/js/ui/{location,location-modal,shaah-zmanit-modal}.js`,
  the page scripts and `pages/handasi-hazeman.html`.
- `zmanim-list.js` finds rows by class and data attribute (`timeDisplay`, `accordianText`, `data-subZmanId`) and is
  shared with Hazon Yosef.
- Text is in three languages (`.lang-he`, `.lang-he-Latn`, `.lang-en`), with `body[dir=rtl]` for Hebrew.
- The calendar's buttons write icons as characters (`&#xF1FD;` in `bootstrap-icons`); the library's font has the same name.

## Using the library

`pnpm build:ui` after any change in `scripts/ui/`; commit its two outputs. Markup examples are in `pages/ui-sample.html`
and in the comments of `css/` and `js/`. Behaviour comes from attributes: `data-dialog="#id"`, `data-close`,
`data-static`, `data-tab="#pane"`, `data-menu="#id"`, `data-tip`, `data-collapse="#id"`, `data-go`, `data-reveal`,
`data-no-reveal`. `ui.js` exports `openDialog, closeDialog, closeMenu, Suggest, toast, watchSections, setUpTabs, showTab`.
`data-theme="light|dark"` on the root overrides the device.

Preview: `bundle exec jekyll serve --incremental --safe --port 4000` (`jekyll-serve` in `.claude/launch.json`, which
*is* in git). With `--safe`, the WebP image copies and the old-browser step are missing, so the logos don't load;
`bundle exec jekyll serve --incremental --port 4001` does both and takes a few seconds. Don't run both at once: they
share `_site`. To compare pages before and after, build each with `-d` into a scratch folder and `diff -rq` them.
On Windows, Node comes from fnm: run `fnm env --shell powershell | Out-String | Invoke-Expression` first.
