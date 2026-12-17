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
- [ ] Shared layout and dialogs (next; not started)
- [ ] Calendar
- [ ] Home page
- [ ] Simpler pages
- [ ] Clean-up, and comparison of Hazon Yosef, flyers, shul-walls and printouts with `main`

## Waiting for the user

Nothing at the moment.

## Where things stand

- The library is built (`scripts/ui/`, outputs in `assets/libraries/ui/`) and every component is on `/ui-sample`.
- **No page of the site uses it yet.** The design is approved, so migration can start.
- `/applecal` was deleted at the user's request, with no redirect.

## The goal

Apply the user's "Blended UI" design guidelines (Claude Doc, read it with the Claude Docs connector:
https://claude.ai/artifact/H8y5qD3A7DWfLBByYgAhqP) over the current design, replacing Bootstrap, MDBootstrap and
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

1. Shared layout and dialogs: `_layouts/default.html`, `_layouts/landing.html`, `_includes/modals/*`, `_includes/toasts/failToast.html`.
2. Calendar: `pages/calendar.html`, `assets/css/{style,dark,accordian,core}.css`, `assets/js/pages/calendar.js`.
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

Preview: `bundle exec jekyll serve --incremental --safe --port 4000` (in `.claude/launch.json` on the user's computer,
which is not in git). With `--safe`, the WebP image copies and the old-browser step are missing (logos may not load); `bundle exec jekyll build` does both.
On Windows, Node comes from fnm: run `fnm env --shell powershell | Out-String | Invoke-Expression` first.
