# Blended UI design guidelines

A copy of the user's Claude Doc, taken on 2026-12-16, so that it can be read without their Claude account. The
original is at https://claude.ai/artifact/H8y5qD3A7DWfLBByYgAhqP. Where `HANDOFF.md` records a later decision of the
user's (colors, sizes without px, navigation, dialogs), that decision wins over this document.

## Principles

Material is the base, Liquid Glass styles only what can be pressed or floats, and a quiet Fluent reveal shows what is near the pointer. It is a working blend, not an official standard of any of the three.

| Borrowed from | What it supplies | Where it applies |
| --- | --- | --- |
| Material | Type, spacing, corner and color scales, shadows, floating field labels | Everything |
| Liquid Glass | Gradient, top highlight, blur | Buttons, menus, top bar, pop-ups, docks |
| Fluent | Reveal highlight on borders | Buttons, fields, rows of choices |

1. Content stays solid. Cards, long text and tables never get glass.
2. Never stack glass on glass.
3. Effects are quiet. If someone notices the effect before the control, it is too strong.
4. Accessibility and hierarchy outrank style.
5. Looks are theme settings, so a theme can change any component without code changes.

## Tokens

These are dark-theme defaults. Swap the colors per brand and keep the role names; a light palette is not yet defined.

| Color token | Default | Role |
| --- | --- | --- |
| `--bg` | #0F172A | Page background |
| `--panel` | #1E293B | Cards and bars |
| `--panel-2` | #273449 | Secondary buttons, raised rows |
| `--field` | #0B1222 | Inside text boxes |
| `--border` | #334155 | Field and divider lines |
| `--text` | #E2E8F0 | Body text |
| `--muted` | #94A3B8 | Labels and secondary text |
| `--primary` | #6366F1 | Main brand color, selected states |
| `--accent` | #FACC15 | Focus ring, drop markers, sparing highlights |
| `--primary-text` | #A5B4FC | Links, focused fields, reveal light |
| `--danger` | #EF4444 | Destructive actions |
| `--ok` | #22C55E | Success |

| Scale | Steps |
| --- | --- |
| Type (rem) | xs 0.75 · s 0.875 · m 1 · l 1.125 · xl 1.375 · 2xl 1.75 · 3xl 2.25 |
| Corner radius (px) | xs 4 · s 8 · m 12 · l 16 · xl 28 · full 999 |
| Spacing (px) | 4 · 8 · 12 · 16 · 24 · 32 |
| Shadow 1 | Cards, resting buttons |
| Shadow 2 | Top bar, docks, lifted cards |
| Shadow 3 | Menus and dialogs |

Type uses the system font stack: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`.

## Glass

Glass marks what can be pressed or what floats above the page.

| Layer | Recipe |
| --- | --- |
| Button | White sheen 12% to 2%, top to bottom, over `--panel-2`; 1px inner top highlight at 18% white; 1px border at 10% white; shadow 1 |
| Primary button | Solid gradient #5558E0 to #4338CA, border `--primary`, white text at weight 600 |
| Floating layer (menu, dialog, top bar, dock) | Sheen over `--panel` at 82% opacity, `blur(18px) saturate(1.6)`, border at 14% white, shadow 3 (bar and dock: shadow 2) |
| Large colored choice tile | Lighter at the top edge, darker at the bottom, over its own color; keep the label at 4.5:1 |

- Glass is for controls and floating layers only: never cards, long text or tables.
- A button sitting on a glass surface is plain and tonal: no blur, no extra shadow.
- Destructive buttons stay flat: transparent with a `--danger` border.
- Tabs, thumbnails, menu rows and other flat things built as buttons drop the shadow.
- With reduced transparency, or no blur support, use solid `--panel` and drop the sheen.
- On a bar with fixed or pop-up children, put the blur on a `::before` layer. A blur on the bar itself traps them.

## Reveal highlight

Controls within 80px of the pointer catch a faint light on their borders, even before the pointer is over them.

- Light: `--primary-text` at 32% opacity, radius 80px. Never pure white.
- Targets: buttons, button-like links, disclosure summaries, floating-label fields, and items in a group marked `data-reveal`.
- Mouse and pen only. Off for touch, reduced motion, disabled controls and any focus-critical moment (a test, game or presentation).
- Areas with their own look opt out with `data-no-reveal`.
- With a dialog open, only controls inside it light up.
- The light uses `::after`, so a target cannot also use `::after` for something else.

```js
const TARGETS = 'button, .btn, summary, label.field, [data-reveal] > *';
const COVERS = 'dialog[open], [data-overlay]';
const REACH = 80;

export function startReveal() {
  let frame = 0, x = 0, y = 0, lit = new Set();
  const dim = () => {
    cancelAnimationFrame(frame); frame = 0;
    lit.forEach((el) => el.removeAttribute('data-lit'));
    lit = new Set();
  };
  const draw = () => {
    frame = 0;
    const covers = document.querySelectorAll(COVERS);
    const root = covers[covers.length - 1] ?? document;
    const near = [];
    for (const el of root.querySelectorAll(TARGETS)) {
      if (el.matches(':disabled') || el.closest('[data-no-reveal]')) continue;
      if (el.parentElement?.closest('[data-reveal] > *')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const dx = Math.max(r.left - x, 0, x - r.right);
      const dy = Math.max(r.top - y, 0, y - r.bottom);
      if (dx * dx + dy * dy < REACH * REACH) near.push([el, r]);
    }
    const next = new Set(near.map(([el]) => el));
    lit.forEach((el) => { if (!next.has(el)) el.removeAttribute('data-lit'); });
    for (const [el, r] of near) {
      el.style.setProperty('--rx', `${x - r.left}px`);
      el.style.setProperty('--ry', `${y - r.top}px`);
      el.setAttribute('data-lit', '');
    }
    lit = next;
  };
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    x = e.clientX; y = e.clientY;
    frame ||= requestAnimationFrame(draw);
  }, { passive: true });
  document.addEventListener('pointerout', (e) => { if (!e.relatedTarget) dim(); }, { passive: true });
  document.addEventListener('scroll', () => { if (lit.size) frame ||= requestAnimationFrame(draw); },
    { capture: true, passive: true });
}
```

## Components

Buttons and switches are pills, cards are softly rounded, and every field carries a visible label.

| Component | Rules |
| --- | --- |
| Button | Pill, padding 8 × 18px (large: 14 × 26px at size l), icon gap 6px. Hover brightens 15%; disabled at 50% opacity |
| Button hierarchy | One primary per view; the rest secondary; destructive is outlined |
| Box-shaped button (tile, thumbnail, menu row) | Radius s, not a pill |
| Card | Solid `--panel`, faint border, radius l, padding 20px, shadow 1 |
| Text box and menu (select) | `--field` fill, 1px `--border`, radius s, padding 8 × 10px |
| Floating label | Sits on the top border in size xs; rests inside an empty text box in size m until focus; turns `--primary-text` on focus. It replaces separate headings and placeholder-only fields |
| Tabs | Pill group inside a 1px border; selected tab filled `--primary` with white text |
| Segmented switch | Pill container with 2px padding and gap |
| Menu | Floating glass, radius l; rows radius s with no shadow |
| Dialog | Floating glass, radius xl, padding 20px, max height 90% of the screen with a scrolling body; page dimmed to 70% |
| Top bar | Floating pill, sticky 12px from the top; current page tinted `--primary` at 30% |
| Action dock | Floating glass at the bottom for a screen’s main actions; hidden when empty |
| Side rail | For 3 to 6 sections of a tool: icon over a short label, about 92px wide |
| Ticket card | One prominent call to action, such as join or check in: large centered input and full-width button, radius xl, shadow 2 |

## Layout

Lead with the visitor’s main task, and group related things instead of stacking one long list.

- Page column: 1100px maximum, 24px padding.
- Card grids: fill the width with columns of at least 260 to 280px, 16px gap.
- Home page: the most common action first, explanation below it.
- Long settings: a section menu or grouped sections.
- Long histories: group by the thing they belong to.
- Summary plus detail: from 900px wide, a sticky summary column about 340px beside the detail.

| Width | Change |
| --- | --- |
| 1100px and below | Three-column tools stack into one column; side lists scroll sideways |
| 760px and below | Navigation moves to a floating bottom bar with icons and labels; the top bar stays on one line (avatar only for the account) |
| 700px and below | Side menus become a horizontal scrolling row; the side rail becomes a bottom bar |

Respect the phone’s bottom safe area, and add page padding so fixed bars never cover content. Use logical properties (`inline-start`, `inline-end`) so right-to-left languages work.

## Accessibility and theming

Themes may change the look, never the essentials.

**Essentials no theme may break**

- Text contrast of at least 4.5:1, including text on glass and gradients.
- A visible keyboard focus ring: 3px `--accent`, offset 2px.
- Clear hierarchy: the primary action is still obvious.
- Reduced motion: animations and transitions off, reveal off.
- Reduced transparency: solid surfaces.
- Color is never the only signal; pair it with a shape, icon or text.

**Theming**

- Default themes follow every rule in this document.
- A deliberately styled theme may replace the look: flat, retro, high contrast.
- User-made themes may override defaults if the essentials hold.
- Store choices such as “glass or flat” as theme settings. Never branch on a theme’s name.

## Starter CSS

Drop this in first, then call `startReveal()` once.

```css
:root {
  --bg: #0f172a; --panel: #1e293b; --panel-2: #273449; --field: #0b1222;
  --border: #334155; --text: #e2e8f0; --muted: #94a3b8;
  --primary: #6366f1; --primary-text: #a5b4fc; --accent: #facc15;
  --danger: #ef4444; --ok: #22c55e;
  --r-xs: 4px; --r-s: 8px; --r-m: 12px; --r-l: 16px; --r-xl: 28px; --r-full: 999px;
  --fs-xs: .75rem; --fs-s: .875rem; --fs-m: 1rem; --fs-l: 1.125rem;
  --fs-xl: 1.375rem; --fs-2xl: 1.75rem; --fs-3xl: 2.25rem;
  --shadow-1: 0 1px 2px rgba(0,0,0,.3), 0 1px 3px 1px rgba(0,0,0,.15);
  --shadow-2: 0 2px 4px rgba(0,0,0,.3), 0 6px 16px rgba(0,0,0,.25);
  --shadow-3: 0 4px 8px rgba(0,0,0,.3), 0 16px 40px rgba(0,0,0,.35);
  --glass-sheen: linear-gradient(180deg, rgba(255,255,255,.12), rgba(255,255,255,.02));
  --glass-edge: inset 0 1px 0 rgba(255,255,255,.18);
  --glass-float: rgba(30,41,59,.82);
  --glass-blur: blur(18px) saturate(1.6);
  color-scheme: dark;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text);
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
a { color: var(--primary-text); }

button, .btn {
  font: inherit; color: var(--text); cursor: pointer; text-decoration: none;
  display: inline-flex; align-items: center; gap: 6px; padding: 8px 18px;
  border: 1px solid rgba(255,255,255,.1); border-radius: var(--r-full);
  background: var(--glass-sheen), var(--panel-2);
  box-shadow: var(--glass-edge), var(--shadow-1);
}
button:hover:not(:disabled), .btn:hover { filter: brightness(1.15); }
button:disabled { opacity: .5; cursor: not-allowed; }
.primary { background: linear-gradient(180deg, #5558e0, #4338ca);
  border-color: var(--primary); color: #fff; font-weight: 600; }
.danger { background: transparent; border-color: var(--danger); color: #fca5a5; box-shadow: none; }

.card { background: var(--panel); border-radius: var(--r-l); padding: 20px; box-shadow: var(--shadow-1);
  border: 1px solid color-mix(in srgb, var(--border) 60%, transparent); }
.floating { background: var(--glass-sheen), var(--glass-float);
  border: 1px solid rgba(255,255,255,.14); border-radius: var(--r-l);
  -webkit-backdrop-filter: var(--glass-blur); backdrop-filter: var(--glass-blur);
  box-shadow: var(--glass-edge), var(--shadow-3); }

input, textarea, select { font: inherit; background: var(--field); color: var(--text);
  border: 1px solid var(--border); border-radius: var(--r-s); padding: 8px 10px; }

/* <label class="field"><input placeholder=" "><span class="field-label">Name</span></label> */
label.field { display: flex; flex-direction: column; position: relative; margin-top: .5rem;
  border-radius: var(--r-s); }
.field-label { position: absolute; top: 0; inset-inline-start: 8px; transform: translateY(-50%);
  padding: 0 4px; font-size: var(--fs-xs); line-height: 1.25; color: var(--muted); pointer-events: none;
  background: linear-gradient(transparent calc(50% - 1px), var(--field) calc(50% - 1px));
  transition: top .15s, font-size .15s, color .15s; }
label.field:focus-within > .field-label { color: var(--primary-text); }
label.field:has(> input:placeholder-shown:not(:focus)) > .field-label {
  top: 50%; font-size: var(--fs-m); background: none; }

:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }

:where([data-lit]) { position: relative; }
[data-lit]::after {
  content: ""; position: absolute; inset: 0; border-radius: inherit; padding: 1px; pointer-events: none;
  background: radial-gradient(80px circle at var(--rx,-200px) var(--ry,-200px), rgba(165,180,252,.32), transparent 100%);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor; mask-composite: exclude;
}

@media (hover: none), (prefers-reduced-motion: reduce) { [data-lit]::after { display: none; } }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important;
    transition-duration: .01ms !important; scroll-behavior: auto !important; }
}
@media (prefers-reduced-transparency: reduce) {
  :root { --glass-float: #1e293b; --glass-blur: none; --glass-sheen: linear-gradient(transparent, transparent); }
}
```

## Review checklist

- [ ] Glass only on controls and floating layers, never stacked
- [ ] One primary action per view
- [ ] Every text box and menu has a floating label
- [ ] Text reaches 4.5:1, on gradients too
- [ ] Keyboard focus is visible everywhere
- [ ] Checked with reduced motion and reduced transparency
- [ ] Checked at phone width and, if translated, right to left
