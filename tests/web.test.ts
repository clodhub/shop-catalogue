import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as web from "../implementation/web/index.ts";
import {
  DEFAULT_SETTINGS, buildCatalogues, createCatalogueQuery, installedSettings, minutesOf, parseItemMarkdown, settingsFrom, slugify,
  validateCatalogue, writeCatalogues,
} from "../implementation/server/index.ts";
import type { Catalogue, ParsePrice } from "../implementation/server/index.ts";
import { importRendered, placeholders } from "./render.ts";
import { priceReader } from "./price.ts";
import type { PriceCalls } from "./price.ts";
import { exampleShop } from "../examples/consumer.ts";

const template = new URL("../implementation/web/settings.ts", import.meta.url);
const EXAMPLE = fileURLToPath(new URL("../examples/catalogue", import.meta.url));
const FIXTURES = fileURLToPath(new URL("./fixtures", import.meta.url));
const price = priceReader();
const parse = (markdown: string, currency = "EUR", parsePrice: ParsePrice = price) => parseItemMarkdown(markdown, parsePrice, currency);

function folder(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "catalogue-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

async function built(files: Record<string, string>, options: Record<string, unknown> = {}) {
  const root = folder(files);
  try {
    return await buildCatalogues({ root, languages: ["en", "es"], fileLanguage: "en", currency: "EUR", parsePrice: price, ...options });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const item = (title: string, rows = "| 60 minutes | 95 € |") => `# ${title}\n\nAbout ${title}.\n\n## Prices\n\n| Length | Price |\n|---|---|\n${rows}\n`;
const itemEs = (title: string, rows = "| 60 minutos | 95 € |") => `# ${title}\n\nSobre ${title}.\n\n## Precios\n\n| Duración | Precio |\n|---|---|\n${rows}\n`;
const headings = (catalogue: Catalogue, slug: string) =>
  catalogue.categories.flatMap((category) => category.items).find((entry) => entry.slug === slug)?.sections.map((section) => section.heading);

test("the settings template names only fileLanguage and renders to the defaults", async () => {
  assert.deepEqual(placeholders(template), ["fileLanguage"]);
  const rendered = await importRendered<{ rawSettings: Record<string, string> }>(template, { fileLanguage: "en" });
  assert.deepEqual(settingsFrom(rendered.rawSettings), DEFAULT_SETTINGS);
  assert.deepEqual(installedSettings(), { fileLanguage: "en" });
  assert.deepEqual(settingsFrom({ fileLanguage: "es" }), { fileLanguage: "es" });
  for (const bad of ["EN", "english", "e", 7]) assert.throws(() => settingsFrom({ fileLanguage: bad }), RangeError);
});

test("the browser entry module has the pure functions and the server one adds the build", async () => {
  for (const name of Object.keys(web)) assert.ok(name in await import("../implementation/server/index.ts"));
  assert.equal("buildCatalogues" in web, false);
  assert.equal("parseItemMarkdown" in web, false);
});

test("slugify keeps the source's rule and writes letters NFD does not split", () => {
  assert.equal(slugify("Hands & Feet Care"), "hands-feet-care");
  assert.equal(slugify("  --Example   Service--  "), "example-service");
  assert.equal(slugify("Categoría de ejemplo Ñandú"), "categoria-de-ejemplo-nandu");
  assert.equal(slugify("Service d'exemple Éclat"), "service-d-exemple-eclat");
  assert.equal(slugify("Fußweg"), "fussweg");
  assert.equal(slugify("Æble Øl Łódź"), "aeble-ol-lodz");
  assert.equal(slugify("!!!"), "");
});

test("minutesOf reads a label's length", () => {
  const cases: Array<[unknown, number | null]> = [
    ["45 minutes", 45], ["60 minutos (Medio)", 60], ["30 minutes - 1 area", 30], ["Small area", null], ["45", 45], ["45 Min.", 45],
    ["30 minuti", 30], ["1 Stunde", 60], ["1 heure 15", 75], ["1 h 30", 90], ["1h30", 90], ["1,5 horas", 90], ["1.5 hours", 90],
    ["2 hours", 120], ["1 hora y 30 minutos", 90], ["90'", 90], ["2 areas - 45 minutes", 45], ["Pack of 5 sessions", null], ["0 min", null],
    ["", null], [null, null], ["45 minutes x 2", 45], ["Front wheel, 20 minutes", 20], ["Hinterrad, 30 Minuten", 30],
  ];
  for (const [label, minutes] of cases) assert.equal(minutesOf(label as string), minutes, String(label));
});

test("parseItemMarkdown reads the title, the summary, the price table and every section in the file's order", () => {
  const parsed = parse(readFileSync(join(EXAMPLE, "Example category 1/Example service 1.md"), "utf8"));
  assert.deepEqual(parsed, {
    title: "Example service 1",
    summary: "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt.",
    options: [{ label: "45 minutes", minutes: 45, price: 6000, priceText: "60 €" }, { label: "60 minutes", minutes: 60, price: 7000, priceText: "70 €" }],
    sections: [
      { heading: "What's included", paragraphs: ["Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris."],
        bullets: ["Lorem ipsum dolor sit amet", "Consectetur adipiscing elit"] },
      { heading: "Good to know", paragraphs: [], bullets: ["Duis aute irure dolor in reprehenderit"] },
    ],
    warnings: [],
  });
  const spanish = parse(readFileSync(join(EXAMPLE, "Example category 1/Example service 1.es.md"), "utf8"));
  assert.equal(spanish.title, "Servicio de ejemplo 1");
  assert.deepEqual(spanish.options.map((option) => [option.label, option.minutes, option.price]), [["45 minutos", 45, 6000], ["60 minutos", 60, 7000]]);
  assert.deepEqual(spanish.sections.map((section) => section.heading), ["Qué incluye", "Conviene saber"]);
});

test("any ## heading in any language opens a section, and the price section is the one holding a table", () => {
  for (const [prices, first, second] of [
    ["Prices", "What's included", "Before you come"], ["Precios", "Qué incluye", "Antes de venir"], ["Prix", "Ce qui est inclus", "Bon à savoir"],
    ["Preise", "Was enthalten ist", "Gut zu wissen"], ["Prijzen", "Wat is inbegrepen", "Goed om te weten"], ["Ceny", "Co obejmuje", "Warto wiedzieć"],
  ]) {
    const parsed = parse(`# T\n\nS\n\n## ${first}\n\nOne.\n\nTwo.\n\n## ${prices}\n\n| a | b |\n|---|---|\n| 30 min | 35 € |\n\n## ${second}\n\n- b1\n- b2\n`);
    assert.deepEqual(parsed.options.map((option) => option.price), [3500], prices);
    assert.deepEqual(parsed.sections, [{ heading: first, paragraphs: ["One.", "Two."], bullets: [] }, { heading: second, paragraphs: [], bullets: ["b1", "b2"] }], prices);
    assert.deepEqual(parsed.warnings, [], prices);
  }
  // Paragraphs and lists of one section stay together, in their order within each list; an empty section is left out.
  const mixed = parse("# T\n\n## Notes\n\nFirst.\n\n- a\n\nSecond.\n\n1. b\n\n## Empty\n\n## Prices\n\n| a | b |\n|---|---|\n| 30 min | 35 € |\n");
  assert.deepEqual(mixed.sections, [{ heading: "Notes", paragraphs: ["First.", "Second."], bullets: ["a", "b"] }]);
  // Text beside a price table is in no section, and the file says so.
  const beside = parse("# T\n\n## Prices\n\nTax included.\n\n| a | b |\n|---|---|\n| 30 min | 35 € |\n");
  assert.deepEqual([beside.sections, beside.options.length, beside.warnings], [[], 1, ["the text beside the price table under ## Prices is in no section"]]);
  assert.deepEqual(parse("# T\n\n##\n\nWords.\n\n## Prices\n\n| a | b |\n|---|---|\n| 30 min | 35 € |\n").warnings,
    ["a ## heading without words: its text is in no section"]);
});

test("two businesses keep their own sections: a hairdresser's in English and Spanish, a bicycle repair shop's in English and German", async () => {
  const hairdresser = await buildCatalogues({ root: join(FIXTURES, "hairdresser"), languages: ["en", "es"], currency: "EUR", parsePrice: price });
  assert.deepEqual([hairdresser.errors, hairdresser.warnings], [[], []]);
  assert.deepEqual(hairdresser.catalogues.es.categories.map((category) => [category.slug, category.name]), [["colour", "Color"], ["cuts", "Cortes"]]);
  assert.deepEqual(headings(hairdresser.catalogues.en, "cut-and-finish"), ["The appointment", "Bring with you"]);
  assert.deepEqual(headings(hairdresser.catalogues.es, "cut-and-finish"), ["La cita", "Qué traer"]);
  assert.deepEqual(headings(hairdresser.catalogues.en, "full-colour"), ["Patch test", "Products we use"]);
  assert.deepEqual(headings(hairdresser.catalogues.es, "full-colour"), ["Prueba de alergia", "Productos que usamos"]);
  const cut = hairdresser.catalogues.es.categories[1].items[0];
  assert.deepEqual(cut.options.map((option) => [option.label, option.minutes, option.price]), [["Corto - 45 minutos", 45, 3500], ["Largo - 60 minutos", 60, 5000]]);
  assert.deepEqual(cut.sections[1], { heading: "Qué traer", paragraphs: [], bullets: ["Ut enim ad minim veniam"] });

  const bicycles = await buildCatalogues({ root: join(FIXTURES, "bicycle-repair"), languages: ["en", "de"], currency: "EUR", parsePrice: price });
  assert.deepEqual([bicycles.errors, bicycles.warnings], [[], []]);
  assert.deepEqual(bicycles.catalogues.de.categories.map((category) => [category.slug, category.name]), [["repairs", "Reparaturen"], ["servicing", "Wartung"]]);
  assert.deepEqual(headings(bicycles.catalogues.en, "full-service"), ["What we check", "Turnaround"]);
  assert.deepEqual(headings(bicycles.catalogues.de, "full-service"), ["Was wir prüfen", "Bearbeitungszeit"]);
  assert.deepEqual(headings(bicycles.catalogues.de, "puncture-repair"), ["Während Sie warten"]);
  const service = bicycles.catalogues.de.categories[1].items[0];
  assert.deepEqual(service.options.map((option) => [option.label, option.minutes, option.price]),
    [["Standardrad - 60 Minuten", 60, 7500], ["Elektrorad - 90 Minuten", 90, 11000]]);
  assert.deepEqual(service.sections[0].bullets, ["Lorem ipsum dolor", "Sit amet consectetur", "Adipiscing elit"]);
  const query = createCatalogueQuery(bicycles.catalogues, { fallbackLanguage: "en" });
  assert.deepEqual(query.option("puncture-repair", 30, "de"), { label: "Hinterrad, 30 Minuten", minutes: 30, price: 2000, priceText: "20 €" });
  assert.deepEqual(query.search("reifen", "de").map((result) => result.slug), ["puncture-repair"]);
  for (const result of [hairdresser, bicycles]) {
    for (const catalogue of Object.values(result.catalogues)) assert.deepEqual(validateCatalogue(catalogue), []);
  }
});

test("price tables: two or more columns, the price in any cell, Spanish 88 €, and rows without a price", () => {
  const rows = (table: string) => parse(`# T\n\n## Prices\n\n${table}\n`);
  assert.deepEqual(rows("| Duration | Price |\n|---|---|\n| 30 minutes | 88 € |\n| 45 minutes | 88€ / session |").options,
    [{ label: "30 minutes", minutes: 30, price: 8800, priceText: "88 €" }, { label: "45 minutes", minutes: 45, price: 8800, priceText: "88€ / session" }]);
  assert.deepEqual(rows("| Price | Area | Duration |\n|:-:|:--|--:|\n| €35 | Back | 30 minutes |").options,
    [{ label: "Back - 30 minutes", minutes: 30, price: 3500, priceText: "€35" }]);
  assert.deepEqual(rows("Duration | Price\n--- | ---\nSmall area | 50 €\n**Large** area | **90 €**").options.map((option) => [option.label, option.minutes, option.price]),
    [["Small area", null, 5000], ["Large area", null, 9000]]);
  const odd = rows("| Duration | Price |\n|---|---|\n| **Packs** | |\n| 30 minutes | -5 € |\n| Free trial | 0 € |\n| a \\| b | 10 € |");
  assert.deepEqual(odd.options.map((option) => [option.label, option.price]), [["Free trial", 0], ["a | b", 1000]]);
  assert.deepEqual(odd.warnings, ["price table 1 row 1 has no price in EUR: Packs | ", "price table 1 row 2 has a price that is not 0 or more: -5 €"]);
  const two = rows("| Duration | Price |\n|---|---|\n| 30 minutes | 55 € |\n\n| Pack | Price |\n|---|---|\n| 5 x 30 minutes | 220 € |");
  assert.deepEqual(two.options.map((option) => option.price), [5500, 22000]);
  const apart = parse("# T\n\n## Prices\n\n| a | b |\n|---|---|\n| 30 minutes | 55 € |\n\n## Packs\n\n| a | b |\n|---|---|\n| 5 x 30 minutes | 220 € |\n\n## Notes\n\nN.\n");
  assert.deepEqual([apart.options.map((option) => option.price), apart.sections.map((section) => section.heading)], [[5500, 22000], ["Notes"]]);
  // A table before any ## heading is not a price table.
  assert.deepEqual(parse("# T\n\n| 30 minutes | 55 € |\n|---|---|\n").warnings, ["no price table"]);
  assert.deepEqual(parse("# T\n\n## Prices\n\n| a | b |\n|---|---|\n| Ask us | |\n").warnings, ["price table 1 row 1 has no price in EUR: Ask us | ", "no price in the price tables"]);
  assert.deepEqual(parse("# T\n\n## Prices\n\nText then\n| 30 minutes | 55 € |\n|---|---|\n| 45 minutes | 60 € |\n").options.map((option) => option.price), [6000]);
});

test("the shop's currency reaches parsePrice", () => {
  const calls: PriceCalls = [];
  const table = "# T\n\n## Prices\n\n| Duration | Price |\n|---|---|\n| 30 minutes | £65 |\n| 45 minutes | 60 € |\n| 60 minutes | CHF 60 |";
  const pounds = parse(table, "GBP", priceReader(calls));
  assert.deepEqual(pounds.options.map((option) => option.price), [6500]);
  assert.ok(calls.length > 0 && calls.every((call) => call.currency === "GBP"));
  assert.deepEqual(parse(table, "CHF").options.map((option) => option.label), ["60 minutes"]);
  assert.throws(() => parse(table, "eur"), RangeError);
});

test("inline markdown is read as text: emphasis, links, code, escapes, entities and HTML", () => {
  const summary = (text: string) => parse(`# Title\n\n${text}\n`).summary;
  assert.equal(summary("A **strong _and emphasised_** word, *one* more, ~~gone~~ and `code *here*`."), "A strong and emphasised word, one more, gone and code *here*.");
  assert.equal(summary("See [our shop](https://example.com/shop \"Shop\") and ![a photo](photo.jpg)<br>now."), "See our shop and now.");
  assert.equal(summary("Write to <hello@example.com> or <https://example.com>."), "Write to hello@example.com or https://example.com.");
  assert.equal(summary("Tom &amp; Jo &#169; &#x2122; \\*not emphasis\\* after_visit_care 2*3*4"), "Tom & Jo © ™ *not emphasis* after_visit_care 234");
  assert.equal(summary("<span class=\"x\">Line one</span>  \nline two\\\nline three"), "Line one line two line three");
  assert.equal(summary("Five * three and a ~ tilde"), "Five * three and a ~ tilde");
});

test("lists, headings and blocks of the subset", () => {
  const parsed = parse([
    "<!-- a note the file keeps -->", "\uFEFFTitle", "=====", "", "First paragraph", "goes on here.", "", "Second paragraph is in no section.", "",
    "Steps", "-----", "", "* One", "  continued", "+ Not this list", "", "1. Ordered", "2) other list", "",
    "## Details", "", "First part.", "", "```", "## Not a heading", "```", "", "    indented code", "", "> a quote", "",
    "<div>html</div>", "", "[ref]: https://example.com", "", "Second part.", "", "### A smaller heading", "", "Third part.", "",
    "## Checklist", "", "- [x] Done item", "- Item with", "lazy continuation", "", "- Loose item", "  - nested item", "",
    "  Later paragraph of the item.", "- Last", "", "## Afterwards", "", "- After", "# A second title", "- After two", "",
    "## Prices", "", "| a | b |", "|---|---|", "| 30 min | 35 € |", "",
  ].join("\r\n"));
  assert.equal(parsed.title, "Title");
  assert.equal(parsed.summary, "First paragraph goes on here.");
  assert.deepEqual(parsed.sections, [
    { heading: "Steps", paragraphs: [], bullets: ["One continued", "Not this list", "Ordered", "other list"] },
    { heading: "Details", paragraphs: ["First part.", "Second part.", "Third part."], bullets: [] },
    { heading: "Checklist", paragraphs: [], bullets: ["Done item", "Item with lazy continuation", "Loose item", "Last"] },
    { heading: "Afterwards", paragraphs: [], bullets: ["After", "After two"] },
  ]);
  assert.deepEqual(parse("No title here.\n").warnings, ["no # title", "no price table"]);
  // As the source: the title ends the section before it, so the paragraph after a late title is the summary.
  assert.equal(parse("## First\n\n# Late title\n\nThe summary.\n").summary, "The summary.");
  assert.equal(parse("# T\n\n<div>\nNot the summary.\n</div>\n\n<!-- a\n\nnote -->\n\n<custom-tag>\n\nThe summary.\n").summary, "The summary.");
  assert.throws(() => parseItemMarkdown("# T", "x" as unknown as ParsePrice, "EUR"), RangeError);
  assert.throws(() => parseItemMarkdown(7 as unknown as string, price, "EUR"), RangeError);
});

test("buildCatalogues builds Example Shop's two languages from its content folder", async () => {
  const calls: PriceCalls = [];
  const { catalogues, warnings, errors } = await buildCatalogues({ root: EXAMPLE, languages: ["en", "es"], fileLanguage: "en", currency: "EUR",
    parsePrice: priceReader(calls) });
  assert.deepEqual([warnings, errors], [[], []]);
  assert.ok(calls.every((call) => call.currency === "EUR"));
  for (const language of ["en", "es"]) assert.deepEqual(validateCatalogue(catalogues[language]), []);
  const summary = (catalogue: Catalogue) => catalogue.categories.map((category) => [category.slug, category.name, category.items.map((entry) => `${entry.slug}:${entry.title}`)]);
  assert.deepEqual(summary(catalogues.en), [["example-category-1", "Example category 1", ["example-service-1:Example service 1"]],
    ["example-category-2", "Example category 2", ["example-service-2:Example service 2", "example-service-3:Example service 3"]]]);
  assert.deepEqual(summary(catalogues.es), [["example-category-1", "Categoría de ejemplo 1", ["example-service-1:Servicio de ejemplo 1"]],
    ["example-category-2", "Categoría de ejemplo 2", ["example-service-2:Servicio de ejemplo 2", "example-service-3:Servicio de ejemplo 3"]]]);
  assert.equal(catalogues.es.currency, "EUR");
  assert.equal(catalogues.es.format, 2);
  assert.deepEqual(catalogues.en.categories[1].items[1].options.map((option) => [option.label, option.minutes, option.price]),
    [["Option A - 30 minutes", 30, 3500], ["Option B - 40 minutes", 40, 4500]]);
  assert.deepEqual(catalogues.es.categories[1].items[0].sections, [{ heading: "Antes de venir",
    paragraphs: ["Nemo enim ipsam voluptatem quia voluptas sit aspernatur aut odit."], bullets: [] }]);
  assert.deepEqual(catalogues.en.categories[1].items[1].sections, []);
});

test("file languages: a language suffix always names its language; a file without one is in fileLanguage", async () => {
  const both = await built({ "Things/Item one.en.md": item("Item one"), "Things/Item one.es.md": itemEs("Elemento uno") }, { fileLanguage: "es" });
  assert.deepEqual([both.errors, both.warnings], [[], []]);
  assert.equal(both.catalogues.en.categories[0].items[0].title, "Item one");
  assert.equal(both.catalogues.es.categories[0].items[0].title, "Elemento uno");
  const spanishFirst = await built({ "Things/Elemento.md": itemEs("Elemento uno"), "Things/Elemento.en.md": item("Item one") }, { fileLanguage: "es" });
  assert.deepEqual(spanishFirst.errors, []);
  assert.equal(spanishFirst.catalogues.en.categories[0].items[0].title, "Item one");
  assert.equal(spanishFirst.catalogues.es.categories[0].items[0].slug, "elemento");
  const folderLayout = await built({ "Things/Item one/Item one.md": item("Item one"), "Things/Item one/Elemento uno.es.md": itemEs("Elemento uno") });
  assert.deepEqual(folderLayout.errors, []);
  assert.equal(folderLayout.catalogues.es.categories[0].items[0].slug, "item-one");
  const twice = await built({ "Things/Item one.md": item("Item one"), "Things/Item one.en.md": item("Item one"), "Things/Item one.es.md": itemEs("Uno") });
  assert.deepEqual(twice.errors, ["Things: Item one.en.md and Item one.md are both the en file of Item one"]);
  assert.deepEqual(twice.catalogues.en.categories, []);
  const unknown = await built({ "Things/Item one.md": item("Item one"), "Things/Item one.es.md": itemEs("Uno"), "Things/Item one.fr.md": item("Un") });
  assert.deepEqual(unknown.warnings, ["Things/Item one.fr.md: fr is not one of the languages en, es; skipped"]);
  assert.equal(unknown.catalogues.en.categories[0].items.length, 1);
  const three = await built({ "Things/Item one.md": item("Item one"), "Things/Item one.es.md": itemEs("Uno"),
    "Things/Item one.fr.md": "# Élément un\n\n## Prix\n\n| Durée | Prix |\n|---|---|\n| 60 minutes | 95 € |\n" }, { languages: ["en", "es", "fr"] });
  assert.deepEqual([three.errors, three.warnings], [[], []]);
  assert.equal(three.catalogues.fr.categories[0].items[0].options[0].price, 9500);
  // A language without its own file shows the fileLanguage text; an item without a fileLanguage file is left out.
  const fallback = await built({ "Things/Item one.md": item("Item one"), "Things/Item one.es.md": itemEs("Uno") }, { languages: ["en", "es", "fr"] });
  assert.deepEqual([fallback.errors, fallback.warnings], [[], ["Things/Item one: no fr file; the en text is used"]]);
  assert.deepEqual(["en", "es", "fr"].map((language) => fallback.catalogues[language].categories[0].items[0].title), ["Item one", "Uno", "Item one"]);
  const folderFallback = await built({ "Things/Item one/Item one.md": item("Item one"), "Things/Item one/Uno.es.md": itemEs("Uno") },
    { languages: ["en", "es", "fr"] });
  assert.deepEqual(folderFallback.warnings, ["Things/Item one/Item one: no fr file; the en text is used"]);
  assert.equal(folderFallback.catalogues.es.categories[0].items[0].title, "Uno");
  const spanishOnly = await built({ "Things/Uno.es.md": itemEs("Uno") });
  assert.deepEqual(spanishOnly.warnings, ["Things/Uno: no en file; skipped", "Things: no item; the category is left out"]);
  const differ = await built({ "Things/Item one.md": item("Item one"), "Things/Item one.es.md": itemEs("Uno", "| 60 minutos | 99 € |") });
  assert.deepEqual(differ.warnings, ["Things/Item one.es.md: its lengths and prices differ from the en file's"]);
});

test("files and folders the build skips or refuses, with its warnings and errors", async () => {
  const result = await built({
    "Notes.md": "# Notes\n", "_drafts/Draft.md": item("Draft"), ".hidden/Hidden.md": item("Hidden"),
    "Things/Item one.md": item("Item one"), "Things/Item one.es.md": itemEs("Uno"), "Things/Lonely.md": item("Lonely"),
    "Things/_old/Old.md": item("Old"), "Other/Item-One.md": item("Item one again"), "Other/Item-One.es.md": itemEs("Otra vez"),
    "Other/Untitled.md": "No title\n", "Other/Untitled.es.md": itemEs("Sin título"), "Empty/Only.es.md": itemEs("Solo"),
    "More Things/Wrap.md": item("Wrap"), "More Things/Wrap.es.md": itemEs("Envoltura"), "More-Things/Extra.md": item("Extra"), "More-Things/Extra.es.md": itemEs("Extra"),
    "categories.json": JSON.stringify({ _placeholder: "A note: not a category.", Things: { es: "Cosas" }, Missing: { es: "Falta" } }),
  });
  assert.deepEqual(result.errors, [
    "More-Things: its slug more-things is also the slug of More Things",
    "Other/Untitled.md: no # title",
    "Things/Item one.md: its slug item-one is also the slug of Other/Item-One.md",
  ]);
  assert.deepEqual(result.warnings.sort(), [
    "Empty/Only: no en file; skipped", "Empty: no item; the category is left out", "Other/Untitled.md: no price table",
    "Things/Lonely: no es file; the en text is used", "Notes.md: not in a category folder; skipped", "categories.json: no category folder is named Missing",
  ].sort());
  assert.deepEqual(result.catalogues.es.categories.map((category) => [category.slug, category.name, category.items.map((entry) => entry.title)]),
    [["more-things", "More Things", ["Envoltura"]], ["other", "Other", ["Otra vez"]], ["things", "Cosas", ["Lonely"]]]);
  assert.deepEqual((await built({ "categories.json": "{ not json" })).errors.length, 1);
  assert.deepEqual((await built({ "categories.json": "[]" })).errors, ["categories.json: not an object of category folder names"]);
  assert.deepEqual((await built({ "categories.json": "{\"Things\": {\"es\": 3}}" })).errors, ["categories.json: Things is not an object of names by language"]);
  const missing = await buildCatalogues({ root: join(tmpdir(), "no-such-catalogue-folder"), languages: ["en"], fileLanguage: "en", currency: "EUR", parsePrice: price });
  assert.equal(missing.errors.length, 1);
  assert.deepEqual(missing.catalogues, { en: { format: 2, language: "en", currency: "EUR", categories: [] } });
});

test("icons, images and category images are found by slug, as the source finds them", async () => {
  const root = folder({
    "content/Things/Item one.md": item("Item one"), "content/Things/Item one.es.md": itemEs("Uno"),
    "content/Things/Wrap.md": item("Wrap"), "content/Things/Wrap.es.md": itemEs("Envoltura"),
    "public/icons/item-one.svg": "<svg/>", "public/icons/item-one.png": "png", "public/images/item-one/main.jpg": "jpg",
    "public/images/item-one/image.webp": "webp", "public/categories/things.webp": "webp", "public/categories/things.jpg": "jpg",
  });
  try {
    const assets = { iconDir: join(root, "public/icons"), iconUrl: "/catalogue/icons/", imageDir: join(root, "public/images"), imageUrl: "/catalogue/images",
      categoryImageDir: join(root, "public/categories"), categoryImageUrl: "https://cdn.example.com/categories" };
    const result = await buildCatalogues({ root: join(root, "content"), languages: ["en", "es"], currency: "EUR", parsePrice: price, assets });
    const [one, wrap] = result.catalogues.es.categories[0].items;
    assert.deepEqual([one.icon, one.image, wrap.icon, wrap.image], ["/catalogue/icons/item-one.png", "/catalogue/images/item-one/image.webp", null, null]);
    assert.equal(result.catalogues.en.categories[0].image, "https://cdn.example.com/categories/things.jpg");
    assert.equal(result.warnings.length, 2);
    assert.ok(result.warnings[0].startsWith("Things/Wrap.md: no icon wrap"));
    await assert.rejects(buildCatalogues({ root: join(root, "content"), languages: ["en", "es"], currency: "EUR", parsePrice: price,
      assets: { iconDir: join(root, "public/icons") } }), RangeError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("buildCatalogues refuses options a programmer got wrong", async () => {
  const base = { root: EXAMPLE, languages: ["en", "es"], fileLanguage: "en", currency: "EUR", parsePrice: price };
  for (const change of [{ languages: [] }, { languages: ["en", "en"] }, { languages: ["English"] }, { fileLanguage: "fr" }, { currency: "eur" },
    { parsePrice: undefined }, { root: "" }, { assets: { imageDir: 7, imageUrl: "/x" } }]) {
    await assert.rejects(buildCatalogues({ ...base, ...change } as never), RangeError, JSON.stringify(change));
  }
  const fileLanguageDefault = await buildCatalogues({ ...base, fileLanguage: undefined });
  assert.deepEqual(fileLanguageDefault.errors, []);
});

test("writeCatalogues writes catalogue-<language>.json for the pages, and refuses what is not a catalogue", async () => {
  const { catalogues } = await buildCatalogues({ root: EXAMPLE, languages: ["en", "es"], currency: "EUR", parsePrice: price });
  const out = mkdtempSync(join(tmpdir(), "catalogue-out-"));
  try {
    const written = await writeCatalogues(join(out, "generated"), catalogues);
    assert.deepEqual(written, [join(out, "generated", "catalogue-en.json"), join(out, "generated", "catalogue-es.json")]);
    assert.deepEqual(JSON.parse(readFileSync(written[1], "utf8")), catalogues.es);
    await assert.rejects(writeCatalogues(out, { en: catalogues.es }), RangeError);
    await assert.rejects(writeCatalogues(out, { en: { ...catalogues.en, currency: "eur" } }), RangeError);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("createCatalogueQuery answers the pages' questions", async () => {
  const { catalogues } = await buildCatalogues({ root: EXAMPLE, languages: ["en", "es"], currency: "EUR", parsePrice: price });
  const query = createCatalogueQuery(catalogues, { fallbackLanguage: "en" });
  assert.deepEqual(query.languages(), ["en", "es"]);
  assert.deepEqual(query.categories("es"), [
    { slug: "example-category-1", name: "Categoría de ejemplo 1", image: null, itemCount: 1, minPrice: 6000 },
    { slug: "example-category-2", name: "Categoría de ejemplo 2", image: null, itemCount: 2, minPrice: 3500 }]);
  assert.equal(query.category("example-category-1", "en")?.name, "Example category 1");
  assert.equal(query.category("no-category", "en"), null);
  assert.equal(query.item("example-service-2", "es")?.title, "Servicio de ejemplo 2");
  assert.equal(query.item("nothing", "es"), null);
  assert.deepEqual(query.items("en").map((entry) => entry.slug), ["example-service-1", "example-service-2", "example-service-3"]);
  assert.deepEqual(query.option("example-service-1", 45, "es"), { label: "45 minutos", minutes: 45, price: 6000, priceText: "60 €" });
  assert.equal(query.option("example-service-1", 50, "es"), null);
  assert.equal(query.option("nothing", 45, "es"), null);
  assert.deepEqual(query.index(), [{ slug: "example-service-1", categorySlug: "example-category-1" },
    { slug: "example-service-2", categorySlug: "example-category-2" }, { slug: "example-service-3", categorySlug: "example-category-2" }]);
  // Every word in the name, categories before items, without regard to case or accents.
  assert.deepEqual(query.search("CATEGORÍA 1", "es"), [{ kind: "category", slug: "example-category-1", categorySlug: "example-category-1", name: "Categoría de ejemplo 1" }]);
  assert.deepEqual(query.search("ejemplo 2", "es").map((result) => [result.kind, result.slug]),
    [["category", "example-category-2"], ["item", "example-service-2"]]);
  assert.deepEqual(query.search("servicio 3", "es").map((result) => result.slug), ["example-service-3"]);
  assert.deepEqual(query.search("categoria", "es", 1).map((result) => result.slug), ["example-category-1"]);
  assert.deepEqual(query.search("   ", "es"), []);
  assert.deepEqual(query.search("service", "es"), []);
  assert.throws(() => query.search("a", "es", -1), RangeError);
  // A language without a catalogue: its base language, else the fallback.
  assert.equal(query.item("example-service-2", "es-MX")?.title, "Servicio de ejemplo 2");
  assert.equal(query.item("example-service-2", "fr")?.title, "Example service 2");
  assert.equal(createCatalogueQuery(catalogues, { fallbackLanguage: "es" }).item("example-service-2", "fr")?.title, "Servicio de ejemplo 2");
  // Answers are frozen copies: the pages cannot change the catalogue, and the catalogues passed in stay as they were.
  assert.ok(Object.isFrozen(query.item("example-service-1", "en")?.options));
  assert.ok(Object.isFrozen(query.item("example-service-1", "en")?.sections[0].bullets));
  assert.equal(Object.isFrozen(catalogues.en), false);
  assert.throws(() => createCatalogueQuery({}), RangeError);
  assert.throws(() => createCatalogueQuery(catalogues, { fallbackLanguage: "fr" }), RangeError);
  assert.throws(() => createCatalogueQuery({ en: catalogues.es }), RangeError);
  assert.throws(() => createCatalogueQuery({ en: catalogues.en, es: { ...catalogues.es, currency: "GBP" } }), RangeError);
  assert.throws(() => createCatalogueQuery({ en: { format: 2, language: "en", categories: [] } as never }), RangeError);
});

test("validateCatalogue lists every way a value differs from a catalogue", () => {
  assert.deepEqual(validateCatalogue({ format: 2, language: "en", currency: "EUR", categories: [] }), []);
  assert.deepEqual(validateCatalogue(null), ["catalogue: not an object"]);
  const option = { label: "45 minutes", minutes: 45, price: 6000, priceText: "60 €" };
  const section = { heading: "Good to know", paragraphs: ["Lorem ipsum."], bullets: [] };
  const entry = { slug: "example-service-1", categorySlug: "example-category-1", title: "Example service 1", summary: "", options: [option],
    sections: [section], icon: null, image: null };
  const good = { format: 2, language: "en", currency: "EUR", categories: [{ slug: "example-category-1", name: "Example category 1", image: null, items: [entry] }] };
  assert.deepEqual(validateCatalogue(good), []);
  const bad = { format: 1, language: "English", currency: "eur", extra: true, categories: [
    { slug: "example-category-1", name: "", image: 3, items: [{ ...entry, categorySlug: "other", options: [{ ...option, minutes: 0, price: -1 }] }, entry] },
    { slug: "example-category-1", name: "Again", image: null, items: [{ ...entry, slug: "Bad Slug", sections: [{ heading: "", paragraphs: "no" }, 3] }] }] };
  assert.deepEqual(validateCatalogue(bad), [
    "catalogue.extra: not a catalogue field", "catalogue.format: not 2", "catalogue.language: not a language code",
    "catalogue.currency: not an upper-case ISO 4217 code", "categories[0].name: empty", "categories[0].image: neither text nor null",
    "categories[0].items[0].categorySlug: not its category's slug", "categories[0].items[0].options[0].minutes: neither a positive whole number nor null",
    "categories[0].items[0].options[0].price: not a whole number of minor units, 0 or more", "categories[0].items[1].slug: example-service-1 appears twice",
    "categories[1].slug: example-category-1 appears twice", "categories[1].items[0].slug: not a slug", "categories[1].items[0].sections[0].bullets: missing",
    "categories[1].items[0].sections[0].heading: empty", "categories[1].items[0].sections[0].paragraphs: not a list of text",
    "categories[1].items[0].sections[0].bullets: not a list of text", "categories[1].items[0].sections[1]: not an object"]);
  assert.deepEqual(validateCatalogue({ ...good, categories: [{ ...good.categories[0], items: [{ ...entry, sections: "none" }] }] }),
    ["categories[0].items[0].sections: not a list"]);
});

test("the example builds, writes and asks Example Shop's catalogue", async () => {
  const out = mkdtempSync(join(tmpdir(), "catalogue-example-"));
  try {
    const result = await exampleShop(price, out);
    assert.deepEqual(result.warnings, []);
    assert.equal(result.files.length, 2);
    assert.deepEqual(result.menu, ["Categoría de ejemplo 1: 1, from 6000", "Categoría de ejemplo 2: 2, from 3500"]);
    assert.deepEqual(result.sixtyMinutes, { label: "60 minutes", minutes: 60, price: 7000, priceText: "70 €" });
    assert.deepEqual(result.sections, ["Qué incluye", "Conviene saber"]);
    assert.deepEqual(result.found, ["Servicio de ejemplo 1", "Servicio de ejemplo 2", "Servicio de ejemplo 3"]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
