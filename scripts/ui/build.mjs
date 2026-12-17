// Builds the site's UI library into assets/libraries/ui (ui.css, ui.js). Run after changing anything in scripts/ui:
//     pnpm build:ui
// The outputs are committed, like the polyfills. The icons are Bootstrap Icons, only those in icons.json, kept under
// their usual class names (bi bi-…) and embedded in the stylesheet.

import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import subsetFont from "subset-font";
import { TARGETS } from "../legacy/config.mjs";

const here = new URL("./", import.meta.url);
const read = (/** @type {string} */ path) => readFile(new URL(path, here), "utf8");
const BSICON = "../../assets/libraries/bsicon/";

async function icons() {
	const css = await read(`${BSICON}bootstrap-icons.min.css`);
	const codes = JSON.parse(await read("icons.json")).map((/** @type {string} */ name) => {
		const code = css.match(new RegExp(`\\.bi-${name}::?before\\{content:"\\\\([0-9a-f]+)"`))?.[1];
		if (!code) throw new Error(`icons.json: Bootstrap Icons has no "${name}"`);
		return { name, code };
	});
	const text = codes.map(({ code }) => String.fromCodePoint(parseInt(code, 16))).join("");
	const font = await subsetFont(await readFile(new URL(`${BSICON}fonts/bootstrap-icons.woff2`, here)), text, { targetFormat: "woff2" });
	return `@font-face{font-family:bootstrap-icons;font-display:block;src:url(data:font/woff2;base64,${font.toString("base64")}) format("woff2")}
.bi::before{display:inline-block;font:normal 400 1em/1 bootstrap-icons;vertical-align:-.125em;-webkit-font-smoothing:antialiased}
${codes.map(({ name, code }) => `.bi-${name}::before{content:"\\${code}"}`).join("\n")}`;
}

const dark = await read("css/tokens-dark.css");
// More contrast, light then dark (tokens-contrast.css), after the themes; never on pages with data-fixed-look
const [more, moreDark] = (await read("css/tokens-contrast.css")).split("/* @dark */");
const site = ":not([data-fixed-look])";
const contrast = `@media (prefers-contrast: more) { :root${site} {\n${more}} }
@media (prefers-contrast: more) and (prefers-color-scheme: dark) { :root:not([data-theme="light"])${site} {\n${moreDark}} }
@media (prefers-contrast: more) { :root${site} [data-theme="dark"], :root[data-theme="dark"]${site} {\n${moreDark}} }`;
const tokens = (await read("css/tokens.css")).replace("/* @dark */",
	// data-theme="dark" on any element makes that part dark. A page of the site prints light whatever the device
	// (media.css); one with a look of its own (data-fixed-look) prints as it shows.
	`@media screen and (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {\n${dark}} }
@media print and (prefers-color-scheme: dark) { :root[data-fixed-look]:not([data-theme="light"]) {\n${dark}} }
[data-theme="dark"] {\n${dark}}`) + "\n" + contrast;
const css = [tokens, await read("css/base.css"), await icons(), await read("css/controls.css"), await read("css/surfaces.css"),
	await read("css/shell.css"), await read("css/utilities.css"), await read("css/media.css")].join("\n");

// token(--name) in a query: that token's value, since queries can't read variables
const finished = css.replace(/token\((--[\w-]+)\)/g, (_, name) => {
	const value = tokens.match(new RegExp(`^\\t${name}: ([^;]+);`, "m"))?.[1];
	if (!value) throw new Error(`No token ${name}`);
	return value;
});

const banner = "/* Zemaneh Yosef UI, built by scripts/ui/build.mjs. Icons: Bootstrap Icons (MIT, © The Bootstrap Authors). */";
const common = { minify: true, target: TARGETS, logLevel: /** @type {const} */ ("info"), charset: /** @type {const} */ ("utf8") };
await build({ ...common, stdin: { contents: finished, loader: "css" }, banner: { css: banner }, outfile: "assets/libraries/ui/ui.css" });
await build({ ...common, entryPoints: ["scripts/ui/js/index.js"], bundle: true, format: "esm", banner: { js: banner }, outfile: "assets/libraries/ui/ui.js" });
