# Workspace controls

The static shell exposes **Settings → Workspace** alongside the existing categories.
Existing themes, fonts, General reduced-motion controls, Cloaking panic controls,
and Proxy engine controls remain available. `index.html?settings=workspace` opens
the workspace directly; other category names work in the same query parameter.
The previous `?launch=1&settings=1&section=proxy` links remain compatible.

## Navigation

- Ctrl+K opens the command palette; type to filter, use arrows and Enter, or Escape.
- Ctrl+L focuses the address bar. Ctrl+1–8 selects a numbered tab; Ctrl+9 selects the last.
- `/` focuses Home or Games search outside editable fields.
- The left sidebar keeps its full labels. Reorder its entries in Workspace. (The old Icon rail setting was removed in R8-04; a stored value is ignored and dropped.)
- The toolbar star saves an http(s) bookmark. Home and the palette open the bookmark list.
- The split button displays the active tab and another open tab. Drag the separator,
  or focus it and use Left/Right. Clicking the button again restores one pane.
- Sleeping is opt-in: Off / Auto / On. After ten minutes inactive, a tab's frame
  unloads; activating it navigates to its saved URL. Form state and running games
  can be lost. Auto requires a reported `navigator.deviceMemory <= 4`; an unavailable
  memory API does not count as a low-memory device. Both split panes stay awake.

## Appearance and Home

Select Existing to use the original theme selector, or Dark / Light / System to
use the accent-generated palette. Advanced exposes all thirteen theme variables;
only hex colors are accepted. Clear overrides to return to generated values.
System follows the OS color preference. Existing theme identity is included in
saved looks and share codes. Presets store appearance only, never bookmarks,
notes, to-dos, recents, or custom-disguise fields.

Glass makes panels translucent. Backgrounds can be None, Color, or Image. Snow's
5–100 density is bounded; OS reduced motion or Graip Reduced Motion suppresses it.
A family-name field loads Google Fonts; bundled-font buttons need no font service.
Google Fonts is an external request, subject to the network's availability.

Clock, to-do, and notes widgets are individually optional. Drag the header or use
arrow keys on the focused widget; Shift+arrows resizes it. The bottom-right corner
also resizes. Notes autosave, and tasks support add/check/delete. Home displays
four shuffled games before any are played, then recently launched games. The
optional clock pill is off initially; Ctrl+. opens its launcher with Apps, Games,
and saved bookmarks.

## Search and disguise

The Proxy search selector includes Google, Bing, DuckDuckGo, Brave, Startpage,
Ecosia, Wikipedia, the retained Qwant option, and Custom. Set Custom's http(s)
URL template in Workspace with `%s` for the encoded query. Preview uses “hello
world”. The address bar, Home, and app searches share this resolver.

Custom disguise validates its title and favicon. Favicon data URLs must be
base64 PNG/JPEG/GIF/WebP/ICO, not HTML or SVG. Hide when switching away draws
an in-document static disguise and restores the previous UI on focus. This is
cosmetic, not a guarantee against screenshots or browser/extension inspection.
Character masking changes selected static shell labels only; it does not alter
inputs, URLs, user notes, embedded games, or arbitrary page content.

Auto about:blank is extended rather than duplicated. It waits for the first click,
opens the cloaked copy, and redirects the original to the configured panic target
only after a successful open. A blocked popup leaves this document in place.

UA presets are intentionally absent: the application's current controller/frame
integration does not configure a verified UA override for both request headers
and page-visible identity. Merely changing `navigator.userAgent` would not meet
that requirement.

## Storage and maintenance

- `graip_workspace` is a single JSON preference record under the existing prefix.
  `workspace-core.js` defines defaults, strict per-field validation, bounded lists,
  pure palette/search/masking/sleep logic, and the base64 `graip-look` format.
- `settings-io.js` explicitly allowlists that record as type `workspace`, using
  the same validator on import **and export**. Unknown fields, CSS expressions,
  unsafe URLs, and image payload fields fail validation. The module must load
  after `workspace-core.js`; without the validator it fails closed.
- Lists: at most 50 bookmarks, 100 tasks, 12 saved looks, and 12 recorded recents
  from the UI. Notes are capped at 8,000 characters. Workspace JSON is capped
  at 48,000 characters. Storage failures are reported without logging content.
- Background bytes live exclusively in IndexedDB `graip-background`, object store
  `images`, record `home`, as a Blob (8 MB maximum). Neither localStorage,
  settings exports, nor appearance share codes contain them. An imported Image
  preference uses the receiving device's existing image, or shows no image.
  Delete stored image removes that IndexedDB record. Settings reset does not
  erase the device-only image.
- Tab inactivity, load state, and split layout stay in memory. Existing tab
  session storage continues to own navigation state. No new logging captures
  keyboard events, URLs, searches, notes, or task text.
- Runtime DOM work is in `workspace.js`; visual overrides are scoped in
  `workspace.css`. No framework, generated bundle, or package manifest is needed.

Run `node --test tests/*.test.js` to check existing contracts and workspace logic.

## Layout and entry-link behavior

Workspace dialogs (including the tour and bookmarks) use a shared fixed,
viewport-centered native dialog style, with 16 px minimum viewport margins.
Home's hero occupies a vertically centered viewport-height region; the online
count participates in that flow, and workspace widgets follow below it. Open
shell drawers hide and make Home inert until they close. At phone widths the
sidebar uses its icon-only, internally scrollable rail; browser tools scroll
within their own row instead of widening the page. Notifications remain at the
viewport edge above the mobile rail rather than using modal centering.

Settings deep links survive the browser's privacy-oriented URL scrubbing. Only
known section names (or `settings=1`, optionally with a known `section`) are
retained; destination URLs are still removed. Decoy launch links carry the same
allowlisted Settings parameters. A standalone new tab fetches the selected local
game catalog if no ready parent-shell catalog is available, so recommendations
are not dependent on parent load timing.
