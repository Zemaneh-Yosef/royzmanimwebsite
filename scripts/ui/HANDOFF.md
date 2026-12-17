# Handoff: moving the site to its own UI library

State on 2026-12-17 (shul-walls and printouts moved), branch `ui-library` (from `main`, pushed to `origin`; everything below is pushed). Delete this file when the branch is merged.

## Keep this file current (the user asked for this)

The user moves between computers and Claude instances, so this file has to be enough to carry on from. Whoever works
on the branch updates it **in the same commit as the work**, and at the latest before stopping:

- tick off and add to "Progress" below: what is finished, what is half done and in which files, what was checked and what wasn't;
- add every new decision of the user's to "Decisions made", and open questions to "Waiting for the user";
- correct anything here that is no longer true, including the date above.

Start by pulling the branch and reading this file. Before stopping, commit, and ask the user whether to push:
without a push the other instance won't see it.

**To carry on:** `git checkout ui-library && git pull`, read this file and `GUIDELINES.md`, then take the first
unticked step under "Progress" (now: only the user's review and the merge are left). Show the user each checkpoint with screenshots in light and
dark, phone and desktop, before going on; ask before every push.

## Progress

- [x] Library and sample page, **approved by the user on 2026-12-16**
- [x] Shared layout and dialogs: built and **reviewed by the user on 2026-12-16**, who asked to go on with the calendar;
  dialogs now fade in and out, and the header and sidebar follow the theme.
  - New layout `_layouts/site.html` (sidebar, narrow header with its menu, About menu, the shared dialogs), its
    styles in the library (`scripts/ui/css/shell.css`, tokens `--rail`, `--rail-wide`, `--with-sidebar`), its script
    `assets/js/settings/siteLoad.js` (language, sidebar, `settingsDialog.js`).
  - New includes: `_includes/dialogs/{text,settings,mobile,places,haskamot,not-supported}.html`,
    `_includes/ui/places-list.html`, `_includes/toasts/fail-toast-ui.html` (shown by removing `hidden`; only
    `layout-preview.html` uses it: the home page shows its search errors with the library's `toast()`).
  - `_layouts/flyer.html` (frozen copy) and its `_config.yml` rule are in.
  - `docLoadBlock.js`: opens the new not-supported dialog too; the old path is unchanged.
  - Checked: every built HTML page is byte-identical to before (Hazon Yosef, flyers, printouts, shul-walls and the
    unmigrated pages included). Hazon Yosef loads none of the changed files. The flyers, printouts and shul-walls
    load `docLoadBlock.js`, whose change only acts on the new dialog, which they don't have. In the browser: wide and
    slim sidebar, About menu, every dialog, Hebrew right to left, light and dark, phone width with the menu, no
    console errors. Not checked: real old browsers, the not-supported dialog in one.
  - Moving a page onto it: `layout: site`, and the library's markup for the page itself.
- [x] Calendar: approved by the user 2026-12-16 (the page, then the four dialogs), and swapped in: `/calendar` is
  on the library. `pages/calendar.html` (layout `site`) and `assets/css/calendar.css`.
  - The page was converted by a script from the old one, every hook kept, so `calendar.js` and `zmanim-list.js`
    (shared with Hazon Yosef) work on it.
  - Layout: one column in the markup's order; from a 54rem-wide page (a container query: `--day` + `--times` and the
    gap) the day and its cards on one side, centred, and the tabs on the other, as `#wideGrid` did. Browsers without
    container queries get the one column.
  - Times: `.timeDisplay` of a single time is `display: contents`, so "Up next" (now `badge badge-gold`) sits beside
    the name; in a pair it sits over its own time. `leftBorderForShita` draws the line between a pair.
  - Added `calendar2-event-fill` to `icons.json`: the date buttons write it as a character (`&#xF1FD;`).
  - Dialogs: `_includes/dialogs/calendar-{location,export,notifications,seasonal-hour}.html`, converted from
    `_includes/modals/*` (ids, names and `data-*` hooks kept). `modals/{export,notifications,shaahZmanit}.html` are
    deleted (nothing else used them); `modals/location.html` stays for `handasi-hazeman.html`.
  - **`handasi-hazeman.html` (still on Bootstrap) runs `pages/calendar.js`, and with it `ui/location-modal.js` and
    `ui/solar-icons.js`.** Those three keep listening to Bootstrap's events beside the library's (`ui:*`, checking
    `event.target`, as they bubble from tabs inside), and keep writing Bootstrap names (`text-body-secondary`, `mb-0`,
    `d-block`, `h5`...), which `calendar.css` gives the library's look. Drop both when Handasi moves to the library.
    The scripts only the calendar uses (`export.js`, `notificationsModal.js`, `shaah-zmanit-modal.js`) are on the
    library alone now: MDB's input refresh and the Bootstrap events are gone, and they write the page's own classes.
  - The date picker (`misc/date-picker.js`) styles itself with `--bs-*` variables: `calendar.css` sets them on
    `.zy-datepicker` to the library's tokens (Handasi uses the picker with Bootstrap).
  - Tabs in the dialogs, on phones (under 36em): circles, all one size, icon over label. The user found the wrapped
    tabs uneven, chose icon over label, then asked (2026-12-16) that a shape be a circle or a pill, never "almost a
    circle": measure width against height and pick. Measured: the location and export tabs were 0.97 to 1.6 wide per
    tall across phone widths, so circles; from 600px up they are 3.2 and over, so pills. The page's own pills
    (Times/Learning, the action buttons) are 2.8 to 3.6, pills; the circle rule is only for tabs inside a dialog.
    Apply the same test to new rounded things.
  - At the swap, three things the old `accordian.css` gave and the new page lacked: the sunrise/sunset icons and note
    (`solarIcons`, `solarNote`), and the Makam list in the Shabbat card (two columns, in a small scrolling box).
    The three Omer headings opened `<h4>` and closed `</h5>`; fixed.
  - Checked: desktop and phone, light and dark, Hebrew, a Friday (Shabbat card), a fast day (10 Tevet), the four
    dialogs opening and filling in, the date picker, no console errors; Handasi's Bootstrap location dialog still
    opens, draws its map and fills its tabs; every other built page byte-identical. Not checked: Yom Tov, a real
    export download, turning a notification on (the browser pane blocks notifications).
  - Seen, not ours: Handasi for Brooklyn logs errors from its sunrise (`ROYZmanim.js` `getNetz`), files this branch
    hasn't touched.
- [x] Home page: approved by the user 2026-12-17 and swapped in: `/` is on the library.
  - It keeps its own bar across the top (the user's choice, 2026-12-17), so it has its own layout,
    `_layouts/home.html` (the library, the credits and settings dialogs, as `landing.html` had), with
    `pages/index.html`, `assets/css/home.css` and `assets/js/pages/home-bar.js` (the logo shrinking into the bar,
    the bar turning solid once scrolled, the phone menu, the link of the section in view, the logo stepping aside for
    a dialog). Wide (links in the bar, GPS button beside the search) from 60em, as the sidebar elsewhere; it was 992px.
  - Deleted with the swap (nothing else used them): `_layouts/landing.html`, `assets/css/landing.css`,
    `assets/js/pages/landing.js`, `_includes/toasts/failToast.html`.
  - Order as today, but in the search card saved places and the search come first, the instructions below. The
    subtitle is in the system font (it was Polin), as "system fonts only" was decided. Badges use the library's
    `.app-badges`; the flyers' carousel is the library's; the approbations strip is kept as it was.
  - The search card has no padding of its own (its body pads itself), so its header band, shaded in dark mode since
    the middle-step headers, runs edge to edge with its top corners following the card's (2026-12-17; it sat inset,
    and the body's text sat twice the usual distance from the edge). Not `.card-flush`: its `overflow: hidden` would
    clip the search's suggestions.
  - **`ui/location.js` is shared with Hazon Yosef.** The home page gives `configureLocationSearch()` its own
    `suggestions` (the library's `Suggest`) and `showError` (the library's toast). (Since Hazon Yosef moved to the
    library, it does the same; see below.)
  - Checked: desktop and phone, light and dark; suggestions (GeoNames) and picking one opens the calendar; typed
    coordinates show the map and 419 time zones; too-short warning; a failed search's toast; `?modalShow=tekufa`; the
    phone menu; the section links; the carousel; the approbations; no console errors; Bootstrap isn't loaded. Not
    checked: "Use my device location" (needs a real device permission), Hebrew.
- [ ] Simpler pages: all seven on `layout: site`, **waiting for the user's review**. The user saw the first four
  (screenshots) and said to push and go on (2026-12-17); the other three are new.
  - `pages/parasha-kiddush.html` (the year is a library `field`), `pages/404.md` (layout only; "Go back" got
    `href="#"`), `pages/offline.html` (library buttons, sizes from tokens, the heading is now an `h1`),
    `pages/shaul-niyazov.md` (the library's carousel, photos whole at one height; it no longer turns by itself, as
    Bootstrap's `data-bs-ride` did).
  - `pages/faq.html`: the 15 questions are `<details class="fold">` in one `card card-flush list`, two columns wide,
    centred; the heading is an `h1` (it was a bold `h3`). `accordian.css` is no longer loaded for it.
  - `pages/sunrise-test.html` (by a Sonnet subagent): fields with floating labels (the place ones English only, as
    their old placeholders), Options a `.fold`, the two views `.tabs` driven by the page's own script (not
    `data-tab`; tab labels wrap on phones instead of scrolling), the tables restyled in the page's `<style>` with
    tokens; cells that differ are gold at 28% (`rgba(var(--gold-rgb), .28)`), the subagent's pick. The script is
    unchanged (it uses `d-none`, which the library has).
  - `pages/horizon-3d.html` (by a Sonnet subagent): still full screen (`#sidebar`, `.site-head` hidden, `main` without
    padding or width limit); the panel and popup are `.floating` glass (a `.panel-scroll` inside, so the glass doesn't
    scroll away); date, time, zman, imagery and spot are floating fields (date and time now have visible labels in
    three languages); sunrise/sunset and eye/above are `.pick` button groups looking like `.segmented` (they stay
    buttons with `aria-pressed`, which the scripts set); "Face the sun" is the one primary; the phone sheet from
    under `37.5em`; the turn arrows are chevron icons; ▶/⏸ and ±10′ stay text, as the script writes them. The zman
    and spot fields hide with their select via `:has` (without it, an empty gap). Scripts unchanged.
  - Build diff: only these seven pages changed. Checked: desktop and phone, light and dark, no console errors but
    blocked map tiles (`tiles.maps.eox.at`) and the logos missing under `--safe`. Sunrise-test also in Hebrew. Not
    checked: Hebrew on the others, the offline page served by the service worker, Horizon's reduced transparency,
    real touch devices, contrast on Sunrise-test's gold cells.
  - Seen, not ours: `/parasha-kiddush` lists nothing, on `main` too: `parasha-kiddush.js` calls
    `jCal.getParshaYearType`, which no longer exists. Told the user; not fixed unasked.
- [ ] Handasi: on the library 2026-12-17, **waiting for the user's review**. As the user asked, `pages/handasi-hazeman.html`
  is now a copy of `pages/calendar.html` with Handasi's own parts put back: the debugging warning (`alert alert-warn`,
  hidden by `handasiHazeman.owner` in localStorage), no Rabbenu Tam on Shabbat, only "Copy to clipboard" (no
  notifications, export, print), the haze notice (`twilightNotice`), `_data/handasi-hazeman` zemanim, the MG"A seasonal
  hour "(16.04°)" without the seasonal-hour dialog, and its module script (the rulings, `window.zemanClass`)
  unchanged but for the elevation switch it adds to the location dialog: now the library's `.check`/`.switch` after
  the form's `h3`, set on the dialog's `ui:show`. The page's comment says to keep it in step with the calendar.
  Dropped with the copy: `?modernAccordian` and a commented-out TV layout. Its Levana card is now the calendar's
  markup (the old page had empty containers).
  - Then, as planned: `ui/location-modal.js`, `pages/calendar.js` and `ui/solar-icons.js` no longer listen to
    Bootstrap's events or write Bootstrap names (`text-muted` from the library; `loc-facts`, `loc-note`,
    `loc-note-gap`, `loc-3d`, `loc-notes` in `calendar.css`); the aliases are gone from `calendar.css`;
    `_includes/modals/location.html` is deleted. The map and technical tabs now refresh on the library's `ui:shown`
    (before, only on Bootstrap's `shown.bs.tab`, so not at all on the calendar).
  - Checked: build diff (only Handasi's page and those four files; Hazon Yosef byte-identical); the calendar's location
    dialog pixel-identical before and after (direction and technical tabs), its sunrise note the same colour; Handasi
    desktop and phone, light and dark, its elevation switch in the dialog. Handasi showed no times, before and after alike: its `setDate` never set `listedSunrise`/`listedSunset`,
    which `getNetz`, candle lighting and the Levana card read. Fixed at the user's request (2026-12-17) by setting
    them to its own sunrise and sunset, as ZemanFunctions does without base levels. Now checked: the times, the
    Levana card and "Copy to clipboard" for Jerusalem, no console errors. Not checked: the haze notice (the haze
    servers are blocked here).
  - Seen: `calendar.js` toggles `mb-0` on the Omer text, which nothing styles on the library (calendar too).
- [x] Hazon Yosef on the library (the user asked 2026-12-17: one UI library only; the location search must work as
  before, the rest may be compromised; "replace it everywhere, consistently"). **Waiting for the user's review.**
  - Library: `.btn-flat` (flat, no glass) with a ripple from where it is pressed (`startRipples` in `js/small.js`;
    hidden with reduced motion); only Hazon Yosef uses it. `.field.has-icon` now pads a `<select>` too. Icons
    `plus-circle`, `share` added.
  - The search box is one include for both pages, `_includes/location-find/search.html` (`hebrew=true` for Hazon
    Yosef's labels), styled by `assets/css/location-search.css` (classes `search-*`, were `home-*` in `home.css`).
    Hazon Yosef gives `configureLocationSearch()` the library's `Suggest` and toast, as home does; `location.js` lost
    its Material Web and Bootstrap paths (md-menu, md-select-option, Bootstrap toast, `.input-group-text`), and both
    options are now required. The failed-search toasts on Hazon Yosef are in Hebrew (my wording: it showed none
    before, as it had no toast elements).
  - Page: `pages/hazon-yosef-calendar.html` rewritten on the library (same hooks), its look in
    `assets/css/hazon-yosef.css` (the library's tokens set for this page: greys, white, Polin, blue focus ring);
    the layout `nothing_forceHB.html` loads the library only, `data-theme="light"`. The place list is a plain
    `<select>` with `<optgroup>`s (`hazon-yosef/selector.js`), the visitor's places in "מיקום מותאם אישית". Material
    Symbols became Bootstrap Icons. The search dialog is the library's.
  - Deleted: `assets/libraries/materialComp`, `@material/web` and `element-internals-polyfill` (package.json,
    lockfile; `dom.min.js` rebuilt without it and `polyfills.html` no longer checks `attachInternals`: that line
    changes in every built page, flyers and printouts too), `assets/css/locationSearch.css`,
    `bootstrap-no-color-media.rtl.min.css`, the Material Symbols font.
  - Checked: build diff (only home, Hazon Yosef and the polyfill line elsewhere); the home page's search card
    pixel-identical (desktop, phone) and its search still opens the calendar; Hazon Yosef desktop and phone, the
    dialog, suggestions (GeoNames mocked: blocked here), picking one saves and selects it, switching places, week
    arrows and days, the ripple. Not checked: real GPS, the share button (hidden without `navigator.share`), old
    browsers. The GPS buttons aren't green, though the help text calls the icon green (on home too).
- [x] `_layouts/default.html` deleted at the user's request (2026-12-17); `_config.yml`'s default layout for `pages/`
  is now `site` (the flyers keep `flyer.html`). Built site identical before and after.
- [x] Clean-up (2026-12-17): `pages/layout-preview.html` and `_includes/toasts/fail-toast-ui.html` deleted (nothing
  used them); the credits dialog (`_includes/credits.md`) no longer lists Material Web (and, since the flyers moved, neither
  Bootstrap nor MDB; Bootstrap Icons stays). Full build compared with `main` (which hasn't moved since the
  branch began): the flyers differ only in the polyfill check line and the credits text; the printouts and
  shul-walls only in the polyfill line; Hazon Yosef and the interactive pages as intended. The other script
  differences are this branch's own: the forecast fallback commits (`d1e3771`, `135ce86`) and the migration.
- [ ] Shul-walls and printouts on the library (the user asked 2026-12-17: "Library, same looks" for the walls, and
  move the printouts too), **waiting for the user's review**. Both use `_layouts/nothing.html`, which now loads the
  library, `core.css` and the new `assets/css/plain.css` in place of Bootstrap Reboot, Bootstrap Icons and
  `bootstrap.bundle.min.js`, and `siteLoad.js` in place of `docLoad.js`. The walls also loaded the whole
  `bootstrap.min.css` themselves (`<link id="bs">`); those links are gone.
  - `plain.css` is Bootstrap's look written as the library's tokens: white (Bootstrap's dark grey on a device set to
    dark, as Reboot did), Bootstrap's font stack, heading sizes and margins, `--grow: 0` so the spacing tokens are
    Bootstrap's spacers; the library's `.card`, `.card-head`, `.list` drawn as Bootstrap's card, card header and
    flush list group, with knobs set on the card or list as Bootstrap's variables were (`--card-bg`, `--card-color`,
    `--card-px`/`--card-py`, `--card-head-px`, `--list-bg`, `--list-color`, `--list-px`/`--list-py`,
    `--list-border`, `--list-border-width`); a line under each row but the last, as Bootstrap drew it; and the few
    helper classes the walls use that the library lacks (`d-flex`, `mb-0`, `mb-3`, `lh-sm`, `grid`/`g-col-1`...). A
    `.card-body` is the padded part of a card.
  - The walls (all 19), converted by a script: `list-group list-group-flush` → `list` (rows lose `list-group-item`),
    `card-header` → `card-head`, the carousels are the library's (`carousel-track`, `data-autoplay`), Bootstrap's
    variables renamed (`--bs-body-color` → `--text`, `--bs-body-font-family` → `--font`, `--bs-columns` → `--columns`…),
    selectors in their `<style>` renamed to match. `assets/js/shul-wall/limud.js` and `zman-schedule.js` no longer
    add `list-group-item`. `assets/css/shul-wall/vertical-carousel.css` deleted (nothing loaded it).
  - The printouts: `--bs-body-font-family` → `--font`, `--bs-body-font-weight` → `font-weight` on `body`;
    `assets/js/print/monthly/export.js` pins the library's colour tokens in place of Bootstrap's.
  - Library additions: `data-autoplay="ms"` on a `.carousel` turns it by itself (counting again after a turn by
    hand), and `.carousel-fade` (slides on one another, the current one `.is-current`); icons `clock-history`,
    `envelope-at-fill`, `music-note-beamed`, `sunrise-fill`, `telephone-fill`, `trash-fill`.
  - Checked by pixels, old build against new, 1920x1080, each wall shot old, new and old again (what differs between
    the two old shots is the clock, so ignored): 11 walls identical; on the other 8 the only differences are
    1-pixel antialiasing at the edges of the carousel's image, and one letter of SBM LA's curved Hebrew date. Flyer
    images mocked (the host is blocked here). Carousels: turn at 10s (5s where the old page had no interval; old
    Bootstrap turned first at 5s on every wall, then at the slide's interval), loop round, and fade on Charm Circle
    and Ohr HaTorah. Printouts: PDFs of 11 printouts (English, one in Hebrew), current month, Brooklyn: every page
    pixel-identical, but `weekly-json-multi`'s hiloulot pages, which are chosen at random (with a fixed seed
    `weekly-url-params` came out identical, so the layout is the same). Not checked: walls in Hebrew right to left,
    real TVs, printing from a real browser dialog.
  - Not errors: `ohel-michael-adj` and `ohel-michael-schedule` logged errors in the test only because their schedules
    (a TOML file on zemaneh-yosef.github.io, `malka-minyanim.royzmanim.com`) can't be reached here; the schedule is
    what creates the elements the page's script fills (the user, 2026-12-17).
  - **One look per wall (the user, 2026-12-17):** the TVs show one style, so a wall must look the same whatever the
    device's light/dark setting; only `ohel-michael-schedule` follows the device. Each other wall says which in its
    front matter, `look: light` or `look: dark`, which `nothing.html` writes as `data-look` on `<html>`; `plain.css`
    gives its dark tokens to `data-look="dark"` and, on a dark device, to pages without `data-look="light"` (the
    printouts, the flyers, Ohel Michael Schedule). Four walls changed with the device before (in the old Bootstrap
    build too); the user chose dark for all four, the readable one: Pomona (its `dark.css` now loads always),
    Ahavat Achim, Mishkan Torah, Ohel Michael Adj. The other 14 are `light` (they looked the same either way).
    Milhamta and Shaare Tefila still load `dark.css` for a dark device; it changes nothing on them.
  - The library's own dark tokens (`:root:not([data-theme=light])`) outrank the pages' `:root` rules, so
    `nothing.html` and `flyer.html` set `data-theme="light"`: the library's theme stays off and `plain.css` alone
    decides. Bootstrap's font stack is `--font-system` (not `--font-sans`: SBM LA's curved Hebrew date uses an old,
    undefined `var(--font-sans)` and so falls back to the page's Polin, as it always did).
  - Checked again on the final build: every wall shot light, dark and light again: identical in both; the four dark
    walls identical to the old build in dark; the other walls as before against the old build in light.
- [ ] Flyers on the library (the user asked 2026-12-17: they barely used Bootstrap's classes), and **Bootstrap and
  MDB removed from the repository**, waiting for the user's review. The flyers' content used only `mb-0`, `d-none`,
  Bootstrap Icons and `--bs-body-font-family` (one script `--bs-border-width`); what tied them to Bootstrap was the
  layout. `_layouts/flyer.html` now loads the library, `core.css`, `plain.css`, the new `assets/css/flyer.css`
  (grey page, centred column) and, on a dark device, `assets/css/dark.css` (rewritten in the library's names); no
  sidebar, header or Bootstrap dialogs (every flyer hid the sidebar and header itself, and none opens a dialog),
  `siteLoad.js` in place of `docLoad.js`. 51 flyer files: `--bs-body-font-family` → `--font`;
  `assets/js/flyers/multiZman.js` draws its line with `--line`.
  - Deleted: `assets/libraries/bootstrap`, `assets/libraries/mdbootstrap`, `@types/bootstrap`, `_includes/modals/`,
    `_includes/bootstrap/`, `assets/js/settings/docLoad.js`, `assets/css/style.css`, `accordian.css`, `print.css`.
    `handler.js` and `docLoadBlock.js` no longer swap the right-to-left Bootstrap and MDB stylesheets (by link ids
    `bs`, `mdb`, `bsr`) nor refresh MDB inputs; `docLoadBlock.js` opens only the library's not-supported dialog.
    Icons added: `android2`, `apple`, `globe`, `sun-fill`. The credits drop Bootstrap and MDB.
  - Checked by pixels on the final build (1440x900, full page, old, new, old again), all 86 flyers: light, 84
    identical; dark, 83 identical; the rest are `-aio` fast flyers differing by subpixel antialiasing on two Hebrew
    letters (349 pixels). Hazon Yosef rechecked (place switch, week arrows, days, ripple, suggestions; no console
    errors).
  - Fixed at the user's request (2026-12-17): on Hazon Yosef, picking a suggestion didn't change the place when the
    URL already carried `?hycal-selectedLocation=` (from an earlier place switch; the URL is read before storage).
    `search.js` now puts the new place in the URL too. The same bug was on `main`. The calendar's loading shimmer,
    thought missing, works: it is `core.css`'s (the list never had the `accordian` class); the dead
    `:not(.accordian)` in `core.css` and the wrong comments are gone. Checked: the shimmer the same as before on
    the calendar and Hazon Yosef's three lists; Hazon Yosef's test passes, picking now included.
  - Hazon Yosef's own shimmer (the user, 2026-12-17: titles and icons show, only the times shimmer until they are
    calculated): its three lists carry `shimmer-times` and start as `loading`; `core.css` then skips the overlay
    over the whole list and draws each time as a shimmering pill (3em, `--r-full`) hiding the time under it, at the
    first paint and again whenever a place change takes longer than `LOADING_DELAY_MS`. The calendar keeps the
    overlay. Checked: first paint, loading, done (screenshots); the calendar's overlay as before; the test passes.
  - Testing note: block weather hosts by host (`^https://[^/]*open-meteo\.com/`), not by `/open-meteo/`, which
    also matches the site's own `assets/js/astro/open-meteo-*.js` and stops the page.
- [x] **What the visitor's system asks for** (the user's request before the merge, 2026-12-17; choices theirs):
  - Already there: reduced motion (`base.css`, and each animation), reduced transparency (`tokens.css`), coarse
    pointers and no hover. Not added: `prefers-reduced-data` (in no browser), `dynamic-range`/`color-gamut` (nothing
    to change), the walls' carousels and marquees (the walls rule).
  - Forced colours (`css/media.css`): the chosen option of a `.segmented` or `.tabs`, a switch, the carousel's dot and
    the open saved place take the system's `Highlight`; the pointer's light is off. Before, the chosen option was
    only bold.
  - More contrast (`css/tokens-contrast.css`, put after the themes by `build.mjs`): the user chose white panels on
    white in light and true black (OLED) in dark, with stronger text, lines and focus ring, no glass. The sidebar and
    header keep their colours (dark's sidebar is `--cover-2`, since `--panel-2` turns grey).
  - Print (`css/media.css`, `js/print.js`): on white; no sidebar, header, menus, dialogs, toasts, tips or carousel
    bars, nor `.no-print`; cards not split. `<details data-print-open>` opens for the print and closes after it
    (the moon's fold, calendar and Handasi); other folds print as they are: each of the calendar's times holds a
    long explanation (opening every fold printed 11 sheets). The calendar prints on two Letter sheets: its actions,
    tabs and date button hidden, the day's arrows keep their room, today's earlier times all printed (the fold is
    `@media screen` only). Home: no bar, the logo once in the hero, no "Get Started". A dark device prints light.
  - **The calendar's print** (calendar and Handasi; the user's design, 2026-12-17, from mockup A, `calendar.css` print
    block): a letterhead (the printouts' black logo, `assets/images/print/ZY-bw-banner-700w.webp`, made from
    `ZY-b&w-banner.png`; at its right the place, under it "Thursday, December 17th, 2026 - ז' טבת, תשפ"ז", from
    `_renderPrintHead()` in `calendar.js`; a visitor reading in Hebrew gets the Hebrew date first, the user's
    choice), the times in two columns (the time column as wide as a printed time, 5em, a single time one column wide
    at the row's end, so no name wraps; the user asked to drop the room on the right), the parasha and moon side by side, the day's
    notes, a footer; Spectral (as the printouts, self-hosted in `assets/fonts/spectral/`, Latin and Latin Extended,
    OFL) and black ink only; square corners, hairlines; one Letter sheet. The user chose that the logo and the font
    load only once the page prints (`data-print-src`, and fonts load on use): a first print may come out in the
    system's serif (`font-display: swap`: `block` printed blank text), the next in Spectral. Library: `.print-only`
    (hidden on screens), `img[data-print-src]`. Checked: first and second print of both pages, nothing fetched
    before printing, the letterhead hidden on screen. Handasi's "for debugging" notice prints (the user's choice).
  - The FAQ's 15 answers open for the print (`data-print-open`, the user's choice) and close after it.
  - `data-fixed-look` on `<html>` (layouts `nothing`, `nothing_forceHB`, `flyer`: the walls, the printouts, the flyers
    and Hazon Yosef) turns the contrast boost, the print sheet and print-light off: they keep the look they were made
    with (checked: a wall's tokens are the same with more contrast).
  - Inverted colours (Safari): pictures, video and the sidebar logo turned back.
  - Home with reduced motion: the big logo stays in the hero and scrolls away; a small one (`.home-bar-logo`) fades
    into the bar once it turns solid (a fade, allowed past `base.css`'s rule).
  - Checked: screenshots of each (forced colours dark, contrast light and dark, print PDFs of calendar, Handasi, home,
    FAQ, reduced-motion home top and scrolled); no page errors; Hazon Yosef's test passes.
- [ ] **Left: the user's review** of the simpler pages, Handasi and Hazon Yosef, then the merge into `main` (the user's
  decision; the live site changes then).

## Waiting for the user

- Other choices in the layout the user has seen but not commented on: the sidebar's rows box-shaped without the lines between them, the About menu as a glass menu,
  the settings' choices as segmented switches, and the dialogs' section headings one size larger (h3 under the
  dialog's h2). Also added to the library: a `.d-none` helper (placesList.js and pwa.js use it), the `list` icon, and
  `data-theme="dark"` now works on any element, not only the root.

## Where things stand

- The library is built (`scripts/ui/`, outputs in `assets/libraries/ui/`) and every component is on `/ui-sample`.
- **Pages on the new layout:** `/` (its own layout, `home.html`), `/calendar`, `/parasha-kiddush`, `/404`, `/offline`,
  `/shaul-niyazov`, `/FAQ`, `/sunrise-test`, `/horizon-3d`, `/handasi-hazeman`, `/hazon-yosef-calendar` (awaiting review);
  the shul-walls and printouts are on the library through `nothing.html`, and the flyers through `flyer.html` (awaiting
  review). Bootstrap and MDB are gone from the repository. `default.html` and
  `/layout-preview` are deleted.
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
3. **Hazon Yosef**: it is on the library now (2026-12-17). The user's one hard requirement there is the location
   search: suggestions while typing, matching anywhere in the name (not only its start, as `<datalist>` would; a ZIP
   code finds its place), and picking one goes to it. Its look may change a little; keep it close to today's
   (white cards on light grey, Polin, flat buttons with a ripple). Check it after any change to what it shares:
   `core.css`, `location-search.css`, `_includes/location-find/`, `polyfills.html`, `pwa.html`,
   `assets/js/ui/location.js`, `assets/js/ui/zmanim-list.js`, `assets/js/core/`, `assets/js/misc/` and the library.
   Put this in every subagent's brief.
4. Nothing is pushed, merged or published without their go-ahead, asked for each time. The live site changes once, at the merge.

## Decisions made

- **Scope:** the interactive site (home, calendar, FAQ, Handasi, 3D horizon, offline, …) and, since 2026-12-17,
  Hazon Yosef (one UI library only), and since 2026-12-17 the shul-walls and printouts too, on the library with the
  look they have ("Library, same looks"; `assets/css/plain.css`), and the flyers likewise (2026-12-17). Bootstrap
  and MDB are deleted.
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
- **Flyers' layout:** `_layouts/flyer.html`, given by a `_config.yml` default to everything under `pages/flyers`;
  first a frozen copy of `default.html`, on the library since 2026-12-17.
- **Dialogs in the layout step:** the frame, plus the simple shared dialogs (about, credits, haskamot, settings,
  mobile, places, not-supported) and the fail toast. The contents of location, export, notifications and shaah zmanit
  move with the calendar step. The old `_includes/modals/` are deleted (2026-12-17).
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
  hour). It was built as an unlinked copy, `/calendar-preview`, which replaced
  `calendar.html` once both were approved (done 2026-12-16).
- **Calendar's "Select a date": keep both as today**: the full-width button (Hebrew always, English on phones) and the
  icon-only one in the date box (English, from tablet width up).
- **Calendar's one primary button** is "Select a date"; those four are secondary: since 2026-12-17 a row of glass circles (bell, download, clipboard, printer),
  each with a short name under it, the whole of each the button (`.zemanimAction`); Print stays dimmed until it exists.
- **Home page:** keep the hero photo, gold logo and subtitle. In the location box, saved places and search come first
  and the instructions move below; no text is removed. **It keeps its own bar across the top** (2026-12-17), not the
  sidebar; approved and swapped in 2026-12-17.
- **Rounded shapes (2026-12-16):** a circle or a clear pill, never "almost a circle": measure width against height.
- **Calendar review (2026-12-17, judged in dark mode first; light mode to follow):** closer to the old
  calendar's density ("in between": the spacing steps without their wide-screen growth, rows `.5em` top and
  bottom); the left cards spread over the height of the times as on the old page (four rows sharing it); Haftara
  and Makam names start-aligned (the four rows `auto`, each only as tall as its card, so the grid is never taller
  than the taller side). In `assets/css/calendar.css`, so Handasi has them too. The Haftara row doesn't open
  (2026-12-17, the user: it opened with nothing in it): a `div.shabbat-row` laid out as a fold's summary, a spacer
  where the arrow would be; only the Makam is a `<details>` (the Liquid loop in both pages).
- **Light-mode calendar review (2026-12-17, begun):** the narrow header's logo bar is deep brown in light
  (`--logo-bar`, #8f7243 to #7a5f33, the user's pick of three; `transparent` in dark), so the logo's small line reads;
  the menu that opens under it stays tan, its dark text readable. The page's bottom padding is `--sp-2`, as the top
  (was `--sp-6`: it made a page that fits scroll; every page, `shell.css`).
- **An open time's explanation** (2026-12-17, the user chose "at most"): as tall as its text, up to 35vh, the rest
  scrolls inside (`.list-times > .fold > .fold-body`, `calendar.css`; the old calendar opened each to exactly 35vh).
  The Makam keeps its 12.5vh box. Printing lifts the limit.
- **Tabs move** (2026-12-17, the user's choice: pill slides, content fades; library, so every tab bar): the chosen
  tab's pill is the bar's `::before` (`controls.css`), put by `js/tabs.js` (`placePill`, `data-pill`, `--pill-x/y/w/h`,
  measured again by a ResizeObserver, so a bar in a dialog, hidden at load, is right once shown); the new view fades
  in (`.tab-in`). Each tab's own fill stays the fallback and in forced colours; reduced motion: no movement. The
  segmented switch (radios) doesn't slide. Points 3 and 5, in the
  library and in dark only: the sidebar is solid `--panel-2` (`--rail-bg`), lighter than the page and the cards as
  the old site's was; every `.card-head` has `--head-bg`, a step between `--panel` and `--panel-2` (light keeps
  both as they were). The walls keep their own heads (`plain.css` sets `--card-cap`).
- **Calendar, less at once (2026-12-17, the user's three ideas; calendar and Handasi alike):**
  - *Popover* (library, `menu.js` and `.popover` in `surfaces.css`): `data-popover="#id"` opens a `.menu.popover`
    holding text and a link; a link or button in it closes it as it does its own work; it moves to `<body>` when it
    opens, since `main.container` is a container (`container-type`) and would hold a fixed element in place.
  - *Seasonal hours*: the card is gone; under the times, "Seasonal Hour: 00:46" and, smaller, "Extended Seasonal
    Hours: 00:56", both centred (Hebrew שעה זמנית / שעה זמנית מורחבת; transliterated Sha'ah Zmanith / Extended Sha'ah Zmanith),
    each name opening a popover (sunrise to sunset as per the GR"A; dawn to nightfall as per the Maghen Avraham,
    Handasi adding 16.04°) with "Learn more" to the seasonal-hour dialog on the calendar (Handasi has none). The
    luach indicator (Amudeh Horaah / Ohr Hachaim) is no longer shown there.
  - *Birkat Halevana*: the moon spans the card; the title is a fold's summary and the end rows its body
    (`levanaFold`). `levanaWeb.js renderFold` opens it from the last night before the strict end (or the early end,
    when that is first): open when that end is before the next day's sunset, so an end after midnight or after dawn
    opens the night before. A visitor's own toggle stays until another night is shown. The strict and Rema labels
    sit on one line with the colon inside each, so the hidden one leaves no space before it. Folded, the title stands in
    the middle of the moon's height without its band.
  - *Today's earlier times* (`calendar.js foldPastTimes`, a `listChanged` hook in `zmanim-list.js`, empty for Hazon
    Yosef): on today's date, the leading rows whose times have all passed and are at or before midday fold away;
    the last of them stays, fading into the page (`--bg` to `--panel`), its text dimmed, "Earlier times (n)" in the
    link blue on it; a tap opens them for the day. A row of two opinions folds once both have passed; past midday,
    later times show though passed. Needs two rows to fold. While folded the card's top has no edge or corners and
    its outline fades in. A visitor setting, "Today's earlier times: Fold / Show" (`foldPastTimes`, on by default),
    since the user wants to be able to turn it off. Narrow and wide rows are folded apart (a ResizeObserver folds
    again when the list's width changes; by width, since the rows it would look at may be the folded ones).
- **Concentric corners (2026-12-17, the user's choice: Material's scale plus Liquid Glass's concentric rule):** a
  container (`.card`, `.card-ticket`, `.alert`, `.menu`, `.dialog-body`) gives what is inside it `--r-in`, its own
  radius less its padding, never below `--r-xs`; box-shaped things inside (`.btn-box`, `.btn-flat`, `.field` and its
  input, `.menu-item`, `.places-item`) use `var(--r-in, var(--r-s))`. Pills and circles keep their shape; a container
  inside a container keeps its usual radius (a container can't read its parent's value without a cycle). With
  today's tokens: fields in cards and dialogs 4px (were 8px), menu rows about 10px (were 8px). Checked: the radii
  on the sample page, calendar, home and Hazon Yosef; Hazon Yosef's test passes.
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
2. Calendar: done (`/calendar` on the library).
3. Home: done (`/` on the library, `_layouts/home.html`).
4. The simpler pages and Handasi: done, awaiting review.
5. Clean-up: done (2026-12-17).
6. Shul-walls and printouts: done, awaiting review.
7. Flyers, and Bootstrap and MDB deleted: done, awaiting review. Left: the user's review, then the merge.

Watch for:

- Bootstrap events became `ui:show`, `ui:shown`, `ui:hide`, `ui:hidden` (they bubble); no `*.bs.*` event is left.
- A shul-wall shows one look on its TV: give a new wall `look: light` or `look: dark` in its front matter.
- Making a page on the library: start from a page already moved (`pages/calendar.html` with `layout: site`, or
  `pages/index.html`); dialogs follow `_includes/dialogs/text.html`; check the build diff (only that page's HTML may
  change) and Hazon Yosef's pages stay byte-identical.
- `zmanim-list.js` finds rows by class and data attribute (`timeDisplay`, `accordianText`, `data-subZmanId`) and is
  shared with Hazon Yosef.
- Text is in three languages (`.lang-he`, `.lang-he-Latn`, `.lang-en`), with `body[dir=rtl]` for Hebrew.
- The calendar's buttons write icons as characters (`&#xF1FD;` in `bootstrap-icons`); the library's font has the same name.

## Using the library

`pnpm build:ui` after any change in `scripts/ui/`; commit its two outputs. `.btn-flat` (with its ripple) is for Hazon
Yosef only; the rest of the site uses the glass buttons. Markup examples are in `pages/ui-sample.html`
and in the comments of `css/` and `js/`. Behaviour comes from attributes: `data-dialog="#id"`, `data-close`,
`data-static`, `data-tab="#pane"`, `data-menu="#id"`, `data-popover="#id"`, `data-tip`, `data-collapse="#id"`, `data-go`, `data-reveal`,
`data-no-reveal`, `data-print-open` (on `<details>`), `data-print-src` (on `<img>`), and the classes `.no-print` and `.print-only`. `data-fixed-look` on the root: a page with a look of its own (no contrast boost or print sheet). `ui.js` exports `openDialog, closeDialog, closeMenu, Suggest, toast, watchSections, setUpTabs, showTab`.
`data-theme="light|dark"` on the root overrides the device.

Preview: `bundle exec jekyll serve --incremental --safe --port 4000` (`jekyll-serve` in `.claude/launch.json`, which
*is* in git). With `--safe`, the WebP image copies and the old-browser step are missing, so the logos don't load;
`bundle exec jekyll serve --incremental --port 4001` does both and takes a few seconds. Don't run both at once: they
share `_site`. To compare pages before and after, build each with `-d` into a scratch folder and `diff -rq` them.
In a Linux container, build with `LANG=C.UTF-8` (otherwise Jekyll fails on the Hebrew file names). On Windows, Node comes from fnm: run `fnm env --shell powershell | Out-String | Invoke-Expression` first.
