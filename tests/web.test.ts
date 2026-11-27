import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as web from "../implementation/web/index.ts";
import {
  DEFAULT_SETTINGS, buildCatalogues, createCatalogueQuery, defaultHeadings, installedSettings, minutesOf, parseItemMarkdown, settingsFrom,
  slugify, validateCatalogue, writeCatalogues,
} from "../implementation/server/index.ts";
import type { Catalogue, ParsePrice } from "../implementation/server/index.ts";
import { importRendered, placeholders } from "./render.ts";
import { priceReader } from "./price.ts";
import type { PriceCalls } from "./price.ts";
import { exampleStudio } from "../examples/consumer.ts";

const template = new URL("../implementation/web/settings.ts", import.meta.url);
const EXAMPLE = fileURLToPath(new URL("../examples/catalogue", import.meta.url));
const price = priceReader();
const parse = (markdown: string, currency = "EUR", parsePrice: ParsePrice = price) => parseItemMarkdown(markdown, defaultHeadings, parsePrice, currency);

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

const item = (title: string, rows = "| 60 minutes | 95 € |") => `# ${title}\n\nAbout ${title}.\n\n## Treatment details\n\n| Duration | Price |\n|---|---|\n${rows}\n`;
const itemEs = (title: string, rows = "| 60 minutos | 95 € |") => `# ${title}\n\nSobre ${title}.\n\n## Detalles del tratamiento\n\n| Duración | Precio |\n|---|---|\n${rows}\n`;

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
  assert.equal(slugify("  --Hot   Stone--  "), "hot-stone");
  assert.equal(slugify("Masaje Relajante Ñandú"), "masaje-relajante-nandu");
  assert.equal(slugify("Soin Visage Éclat"), "soin-visage-eclat");
  assert.equal(slugify("Fußmassage"), "fussmassage");
  assert.equal(slugify("Æble Øl Łódź"), "aeble-ol-lodz");
  assert.equal(slugify("!!!"), "");
});

test("minutesOf reads a label's length", () => {
  const cases: Array<[unknown, number | null]> = [
    ["45 minutes", 45], ["60 minutos (Medio)", 60], ["30 minutes - 1 area", 30], ["Small area", null], ["45", 45], ["45 Min.", 45],
    ["30 minuti", 30], ["1 Stunde", 60], ["1 heure 15", 75], ["1 h 30", 90], ["1h30", 90], ["1,5 horas", 90], ["1.5 hours", 90],
    ["2 hours", 120], ["1 hora y 30 minutos", 90], ["90'", 90], ["2 areas - 45 minutes", 45], ["Pack of 5 sessions", null], ["0 min", null],
    ["", null], [null, null], ["45 minutes x 2", 45],
  ];
  for (const [label, minutes] of cases) assert.equal(minutesOf(label as string), minutes, String(label));
});

test("parseItemMarkdown reads the source's item format", () => {
  const parsed = parse(readFileSync(join(EXAMPLE, "Massage/Relaxing Massage.md"), "utf8"));
  assert.deepEqual(parsed, {
    title: "Relaxing Massage",
    description: "A slow, full-body massage with warm oil that eases tension and helps you rest.",
    options: [{ label: "45 minutes", minutes: 45, price: 6000, priceText: "60 €" }, { label: "60 minutes", minutes: 60, price: 7000, priceText: "70 €" }],
    benefits: ["Relieves muscle tension", "Improves sleep", "Calms the mind"],
    whatToExpect: "You lie on a warm table while the therapist works from your back to your feet with long, gentle strokes.",
    recommendedFor: ["Stress", "Tired muscles"],
    aftercare: ["Drink plenty of water", "Rest for the rest of the day"],
    warnings: [],
  });
  const spanish = parse(readFileSync(join(EXAMPLE, "Massage/Relaxing Massage.es.md"), "utf8"));
  assert.equal(spanish.title, "Masaje relajante");
  assert.deepEqual(spanish.options.map((option) => [option.label, option.minutes, option.price]), [["45 minutos", 45, 6000], ["60 minutos", 60, 7000]]);
  assert.deepEqual(spanish.aftercare, ["Bebe mucha agua", "Descansa el resto del día"]);
});

test("section headings in English, Spanish, French and German, matched by their start and without regard to case", () => {
  const sections = (headings: string[]) => parse(`# T\n\nD\n\n## ${headings[0]}\n\n| a | b |\n|---|---|\n| 30 min | 35 € |\n\n## ${headings[1]}\n\n- b1\n\n`
    + `## ${headings[2]}\n\nWhat.\n\n## ${headings[3]}\n\n- r1\n\n## ${headings[4]}\n\n- a1\n`);
  for (const headings of [
    ["Treatment details", "Benefits", "What to expect", "Recommended for", "Aftercare recommendations"],
    ["PRICES", "Benefits of the massage", "What to expect on the day", "Recommended for you", "Aftercare recommendations"],
    ["Detalles del tratamiento", "Beneficios", "Qué esperar", "Recomendado para", "Recomendaciones post tratamiento"],
    ["Precios", "Beneficios", "Qué esperar", "Recomendado para", "Recomendaciones post-tratamiento"],
    ["Détails du soin", "Bienfaits", "À quoi s'attendre", "Recommandé pour", "Conseils après le soin"],
    ["Prix", "Bienfaits", "À quoi s\u2019attendre", "Recommandé pour", "Conseils après le soin"],
    ["Details der Behandlung", "Vorteile", "Was Sie erwartet", "Empfohlen für", "Pflegehinweise"],
    ["Preise", "Vorteile", "Was Sie erwartet", "Empfohlen für", "Pflegehinweise"],
  ]) {
    const parsed = sections(headings);
    assert.deepEqual([parsed.options.length, parsed.benefits, parsed.whatToExpect, parsed.recommendedFor, parsed.aftercare],
      [1, ["b1"], "What.", ["r1"], ["a1"]], headings[0]);
  }
  assert.deepEqual(Object.keys(defaultHeadings).sort(), ["de", "en", "es", "fr"]);
  const dutch = parseItemMarkdown("# T\n\n## Prijzen\n\n| a | b |\n|---|---|\n| 30 min | 35 € |\n", { nl: { details: ["prijzen"], benefits: [], expect: [],
    recommended: [], aftercare: [] } }, price, "EUR");
  assert.equal(dutch.options.length, 1);
  assert.equal(parse("# T\n\n## Prijzen\n\n| a | b |\n|---|---|\n| 30 min | 35 € |\n").options.length, 0);
  for (const bad of [null, [], { en: "Prices" }, { en: { ...defaultHeadings.en, details: "Prices" } }, { en: { ...defaultHeadings.en, details: [""] } },
    { en: { ...defaultHeadings.en, extra: [] } }, { en: { details: ["Prices"] } }]) {
    assert.throws(() => parseItemMarkdown("# T", bad as never, price, "EUR"), RangeError, JSON.stringify(bad));
  }
  assert.ok(Object.isFrozen(defaultHeadings) && Object.isFrozen(defaultHeadings.fr.details));
});

test("price tables: two or more columns, the price in any cell, Spanish 88 €, and rows without a price", () => {
  const rows = (table: string) => parse(`# T\n\n## Treatment details\n\n${table}\n`);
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
  assert.deepEqual(parse("# T\n\n| 30 minutes | 55 € |\n|---|---|\n").warnings, ["no price table under a details heading"]);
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
  const description = (text: string) => parse(`# Title\n\n${text}\n`).description;
  assert.equal(description("A **strong _and emphasised_** word, *one* more, ~~gone~~ and `code *here*`."), "A strong and emphasised word, one more, gone and code *here*.");
  assert.equal(description("See [our studio](https://example.com/studio \"Studio\") and ![a photo](photo.jpg)<br>now."), "See our studio and now.");
  assert.equal(description("Write to <hello@example.com> or <https://example.com>."), "Write to hello@example.com or https://example.com.");
  assert.equal(description("Tom &amp; Jo &#169; &#x2122; \\*not emphasis\\* post_treatment_care 2*3*4"), "Tom & Jo © ™ *not emphasis* post_treatment_care 234");
  assert.equal(description("<span class=\"x\">Line one</span>  \nline two\\\nline three"), "Line one line two line three");
  assert.equal(description("Five * three and a ~ tilde"), "Five * three and a ~ tilde");
});

test("lists, headings and blocks of the subset", () => {
  const parsed = parse([
    "\uFEFFTitle", "=====", "", "First paragraph", "goes on here.", "", "Second paragraph is not the description.", "",
    "Benefits", "--------", "", "* One", "  continued", "+ Not this list", "", "1. Ordered", "2) other list", "",
    "## What to expect", "", "First part.", "", "```", "## Not a heading", "```", "", "    indented code", "", "> a quote", "",
    "<div>html</div>", "", "[ref]: https://example.com", "", "Second part.", "", "### A smaller heading", "", "Third part.", "",
    "## Recommended for", "", "- [x] Done item", "- Item with", "lazy continuation", "", "- Loose item", "  - nested item", "",
    "  Later paragraph of the item.", "- Last", "", "## Aftercare recommendations", "", "- After", "# A second title", "- After two", "",
  ].join("\r\n"));
  assert.equal(parsed.title, "Title");
  assert.equal(parsed.description, "First paragraph goes on here.");
  assert.deepEqual(parsed.benefits, ["One continued", "Not this list", "Ordered", "other list"]);
  assert.equal(parsed.whatToExpect, "First part.\n\nSecond part.\n\nThird part.");
  assert.deepEqual(parsed.recommendedFor, ["Done item", "Item with lazy continuation", "Loose item", "Last"]);
  assert.deepEqual(parsed.aftercare, ["After", "After two"]);
  assert.deepEqual(parse("No title here.\n").warnings, ["no # title", "no price table under a details heading"]);
  // As the source: the title resets the section, so the paragraph after a late title is the description.
  assert.equal(parse("## Benefits\n\n# Late title\n\nThe description.\n").description, "The description.");
  assert.equal(parse("# T\n\n<div>\nNot the description.\n</div>\n\n<!-- a\n\nnote -->\n\n<custom-tag>\n\nThe description.\n").description, "The description.");
  assert.throws(() => parseItemMarkdown("# T", defaultHeadings, "x" as unknown as ParsePrice, "EUR"), RangeError);
});

test("buildCatalogues builds Example Studio's two languages from its content folder", async () => {
  const calls: PriceCalls = [];
  const { catalogues, warnings, errors } = await buildCatalogues({ root: EXAMPLE, languages: ["en", "es"], fileLanguage: "en", currency: "EUR",
    parsePrice: priceReader(calls) });
  assert.deepEqual([warnings, errors], [[], []]);
  assert.ok(calls.every((call) => call.currency === "EUR"));
  for (const language of ["en", "es"]) assert.deepEqual(validateCatalogue(catalogues[language]), []);
  const summary = (catalogue: Catalogue) => catalogue.categories.map((category) => [category.slug, category.name, category.items.map((entry) => `${entry.slug}:${entry.title}`)]);
  assert.deepEqual(summary(catalogues.en), [["facial-care", "Facial Care", ["deep-facial:Deep Facial", "eye-treatment:Eye Treatment"]],
    ["massage", "Massage", ["relaxing-massage:Relaxing Massage"]]]);
  assert.deepEqual(summary(catalogues.es), [["facial-care", "Cuidado facial", ["deep-facial:Limpieza facial profunda", "eye-treatment:Tratamiento de ojos"]],
    ["massage", "Masajes", ["relaxing-massage:Masaje relajante"]]]);
  assert.equal(catalogues.es.currency, "EUR");
  assert.deepEqual(catalogues.en.categories[0].items[1].options.map((option) => [option.label, option.minutes, option.price]),
    [["Eyes - 30 minutes", 30, 3500], ["Eyes and lips - 40 minutes", 40, 4500]]);
});

test("file languages: a language suffix always names its language; a file without one is in fileLanguage", async () => {
  const both = await built({ "Massage/Hot Stone.en.md": item("Hot Stone"), "Massage/Hot Stone.es.md": itemEs("Piedras calientes") }, { fileLanguage: "es" });
  assert.deepEqual([both.errors, both.warnings], [[], []]);
  assert.equal(both.catalogues.en.categories[0].items[0].title, "Hot Stone");
  assert.equal(both.catalogues.es.categories[0].items[0].title, "Piedras calientes");
  const spanishFirst = await built({ "Massage/Piedras.md": itemEs("Piedras calientes"), "Massage/Piedras.en.md": item("Hot Stone") }, { fileLanguage: "es" });
  assert.deepEqual(spanishFirst.errors, []);
  assert.equal(spanishFirst.catalogues.en.categories[0].items[0].title, "Hot Stone");
  assert.equal(spanishFirst.catalogues.es.categories[0].items[0].slug, "piedras");
  const folderLayout = await built({ "Massage/Hot Stone/Hot Stone.md": item("Hot Stone"), "Massage/Hot Stone/Masaje con piedras.es.md": itemEs("Masaje con piedras") });
  assert.deepEqual(folderLayout.errors, []);
  assert.equal(folderLayout.catalogues.es.categories[0].items[0].slug, "hot-stone");
  const twice = await built({ "Massage/Hot Stone.md": item("Hot Stone"), "Massage/Hot Stone.en.md": item("Hot Stone"), "Massage/Hot Stone.es.md": itemEs("Piedras") });
  assert.deepEqual(twice.errors, ["Massage: Hot Stone.en.md and Hot Stone.md are both the en file of Hot Stone"]);
  assert.deepEqual(twice.catalogues.en.categories, []);
  const unknown = await built({ "Massage/Hot Stone.md": item("Hot Stone"), "Massage/Hot Stone.es.md": itemEs("Piedras"), "Massage/Hot Stone.fr.md": item("Pierres") });
  assert.deepEqual(unknown.warnings, ["Massage/Hot Stone.fr.md: fr is not one of the languages en, es; skipped"]);
  assert.equal(unknown.catalogues.en.categories[0].items.length, 1);
  const three = await built({ "Massage/Hot Stone.md": item("Hot Stone"), "Massage/Hot Stone.es.md": itemEs("Piedras"),
    "Massage/Hot Stone.fr.md": "# Pierres chaudes\n\n## Prix\n\n| Durée | Prix |\n|---|---|\n| 60 minutes | 95 € |\n" }, { languages: ["en", "es", "fr"] });
  assert.deepEqual([three.errors, three.warnings], [[], []]);
  assert.equal(three.catalogues.fr.categories[0].items[0].options[0].price, 9500);
  // A language without its own file shows the fileLanguage text; an item without a fileLanguage file is left out.
  const fallback = await built({ "Massage/Hot Stone.md": item("Hot Stone"), "Massage/Hot Stone.es.md": itemEs("Piedras") }, { languages: ["en", "es", "fr"] });
  assert.deepEqual([fallback.errors, fallback.warnings], [[], ["Massage/Hot Stone: no fr file; the en text is used"]]);
  assert.deepEqual(["en", "es", "fr"].map((language) => fallback.catalogues[language].categories[0].items[0].title), ["Hot Stone", "Piedras", "Hot Stone"]);
  const folderFallback = await built({ "Massage/Hot Stone/Hot Stone.md": item("Hot Stone"), "Massage/Hot Stone/Piedras.es.md": itemEs("Piedras") },
    { languages: ["en", "es", "fr"] });
  assert.deepEqual(folderFallback.warnings, ["Massage/Hot Stone/Hot Stone: no fr file; the en text is used"]);
  assert.equal(folderFallback.catalogues.es.categories[0].items[0].title, "Piedras");
  const spanishOnly = await built({ "Massage/Piedras.es.md": itemEs("Piedras") });
  assert.deepEqual(spanishOnly.warnings, ["Massage/Piedras: no en file; skipped", "Massage: no item; the category is left out"]);
  const differ = await built({ "Massage/Hot Stone.md": item("Hot Stone"), "Massage/Hot Stone.es.md": itemEs("Piedras", "| 60 minutos | 99 € |") });
  assert.deepEqual(differ.warnings, ["Massage/Hot Stone.es.md: its lengths and prices differ from the en file's"]);
});

test("files and folders the build skips or refuses, with its warnings and errors", async () => {
  const result = await built({
    "Notes.md": "# Notes\n", "_drafts/Draft.md": item("Draft"), ".hidden/Hidden.md": item("Hidden"),
    "Massage/Hot Stone.md": item("Hot Stone"), "Massage/Hot Stone.es.md": itemEs("Piedras"), "Massage/Lonely.md": item("Lonely"),
    "Massage/_old/Old.md": item("Old"), "Facial/Hot-Stone.md": item("Hot Stone again"), "Facial/Hot-Stone.es.md": itemEs("Otra vez"),
    "Facial/Untitled.md": "No title\n", "Facial/Untitled.es.md": itemEs("Sin título"), "Empty/Only.es.md": itemEs("Solo"),
    "Body Care/Wrap.md": item("Wrap"), "Body Care/Wrap.es.md": itemEs("Envoltura"), "Body-Care/Scrub.md": item("Scrub"), "Body-Care/Scrub.es.md": itemEs("Exfoliación"),
    "categories.json": JSON.stringify({ Massage: { es: "Masajes" }, Nails: { es: "Uñas" } }),
  });
  assert.deepEqual(result.errors, [
    "Body-Care: its slug body-care is also the slug of Body Care",
    "Facial/Untitled.md: no # title",
    "Massage/Hot Stone.md: its slug hot-stone is also the slug of Facial/Hot-Stone.md",
  ]);
  assert.deepEqual(result.warnings.sort(), [
    "Empty/Only: no en file; skipped", "Empty: no item; the category is left out", "Facial/Untitled.md: no price table under a details heading",
    "Massage/Lonely: no es file; the en text is used", "Notes.md: not in a category folder; skipped", "categories.json: no category folder is named Nails",
  ]);
  assert.deepEqual(result.catalogues.es.categories.map((category) => [category.slug, category.name, category.items.map((entry) => entry.title)]),
    [["body-care", "Body Care", ["Envoltura"]], ["facial", "Facial", ["Otra vez"]], ["massage", "Masajes", ["Lonely"]]]);
  assert.deepEqual((await built({ "categories.json": "{ not json" })).errors.length, 1);
  assert.deepEqual((await built({ "categories.json": "[]" })).errors, ["categories.json: not an object of category folder names"]);
  assert.deepEqual((await built({ "categories.json": "{\"Massage\": {\"es\": 3}}" })).errors, ["categories.json: Massage is not an object of names by language"]);
  const missing = await buildCatalogues({ root: join(tmpdir(), "no-such-catalogue-folder"), languages: ["en"], fileLanguage: "en", currency: "EUR", parsePrice: price });
  assert.equal(missing.errors.length, 1);
  assert.deepEqual(missing.catalogues, { en: { format: 1, language: "en", currency: "EUR", categories: [] } });
});

test("icons, images and category images are found by slug, as the source finds them", async () => {
  const root = folder({
    "content/Massage/Hot Stone.md": item("Hot Stone"), "content/Massage/Hot Stone.es.md": itemEs("Piedras"),
    "content/Massage/Wrap.md": item("Wrap"), "content/Massage/Wrap.es.md": itemEs("Envoltura"),
    "public/icons/hot-stone.svg": "<svg/>", "public/icons/hot-stone.png": "png", "public/images/hot-stone/main.jpg": "jpg",
    "public/images/hot-stone/image.webp": "webp", "public/categories/massage.webp": "webp", "public/categories/massage.jpg": "jpg",
  });
  try {
    const assets = { iconDir: join(root, "public/icons"), iconUrl: "/catalogue/icons/", imageDir: join(root, "public/images"), imageUrl: "/catalogue/images",
      categoryImageDir: join(root, "public/categories"), categoryImageUrl: "https://cdn.example.com/categories" };
    const result = await buildCatalogues({ root: join(root, "content"), languages: ["en", "es"], currency: "EUR", parsePrice: price, assets });
    const [hot, wrap] = result.catalogues.es.categories[0].items;
    assert.deepEqual([hot.icon, hot.image, wrap.icon, wrap.image], ["/catalogue/icons/hot-stone.png", "/catalogue/images/hot-stone/image.webp", null, null]);
    assert.equal(result.catalogues.en.categories[0].image, "https://cdn.example.com/categories/massage.jpg");
    assert.equal(result.warnings.length, 2);
    assert.ok(result.warnings[0].startsWith("Massage/Wrap.md: no icon wrap"));
    await assert.rejects(buildCatalogues({ root: join(root, "content"), languages: ["en", "es"], currency: "EUR", parsePrice: price,
      assets: { iconDir: join(root, "public/icons") } }), RangeError);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("buildCatalogues refuses options a programmer got wrong", async () => {
  const base = { root: EXAMPLE, languages: ["en", "es"], fileLanguage: "en", currency: "EUR", parsePrice: price };
  for (const change of [{ languages: [] }, { languages: ["en", "en"] }, { languages: ["English"] }, { fileLanguage: "fr" }, { currency: "eur" },
    { parsePrice: undefined }, { root: "" }, { headings: "en" }, { headings: { en: { details: ["Prices"] } } }]) {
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
    { slug: "facial-care", name: "Cuidado facial", image: null, itemCount: 2, minPrice: 3500 },
    { slug: "massage", name: "Masajes", image: null, itemCount: 1, minPrice: 6000 }]);
  assert.equal(query.category("massage", "en")?.name, "Massage");
  assert.equal(query.category("nails", "en"), null);
  assert.equal(query.item("deep-facial", "es")?.title, "Limpieza facial profunda");
  assert.equal(query.item("nothing", "es"), null);
  assert.deepEqual(query.items("en").map((entry) => entry.slug), ["deep-facial", "eye-treatment", "relaxing-massage"]);
  assert.deepEqual(query.option("relaxing-massage", 45, "es"), { label: "45 minutos", minutes: 45, price: 6000, priceText: "60 €" });
  assert.equal(query.option("relaxing-massage", 50, "es"), null);
  assert.equal(query.option("nothing", 45, "es"), null);
  assert.deepEqual(query.index(), [{ slug: "deep-facial", categorySlug: "facial-care" }, { slug: "eye-treatment", categorySlug: "facial-care" },
    { slug: "relaxing-massage", categorySlug: "massage" }]);
  // Every word in the name, categories before items, without regard to case or accents.
  assert.deepEqual(query.search("MASAJE", "es"), [{ kind: "category", slug: "massage", categorySlug: "massage", name: "Masajes" },
    { kind: "item", slug: "relaxing-massage", categorySlug: "massage", name: "Masaje relajante" }]);
  assert.deepEqual(query.search("profunda limpieza", "es").map((result) => result.slug), ["deep-facial"]);
  assert.deepEqual(query.search("facial", "es").map((result) => result.kind), ["category", "item"]);
  assert.deepEqual(query.search("tratamiento ojos", "es").map((result) => result.slug), ["eye-treatment"]);
  assert.deepEqual(query.search("cuidádo", "es", 1).map((result) => result.slug), ["facial-care"]);
  assert.deepEqual(query.search("   ", "es"), []);
  assert.deepEqual(query.search("massage", "es"), []);
  assert.throws(() => query.search("a", "es", -1), RangeError);
  // A language without a catalogue: its base language, else the fallback.
  assert.equal(query.item("deep-facial", "es-MX")?.title, "Limpieza facial profunda");
  assert.equal(query.item("deep-facial", "fr")?.title, "Deep Facial");
  assert.equal(createCatalogueQuery(catalogues, { fallbackLanguage: "es" }).item("deep-facial", "fr")?.title, "Limpieza facial profunda");
  // Answers are frozen copies: the pages cannot change the catalogue, and the catalogues passed in stay as they were.
  assert.ok(Object.isFrozen(query.item("deep-facial", "en")?.options));
  assert.equal(Object.isFrozen(catalogues.en), false);
  assert.throws(() => createCatalogueQuery({}), RangeError);
  assert.throws(() => createCatalogueQuery(catalogues, { fallbackLanguage: "fr" }), RangeError);
  assert.throws(() => createCatalogueQuery({ en: catalogues.es }), RangeError);
  assert.throws(() => createCatalogueQuery({ en: catalogues.en, es: { ...catalogues.es, currency: "GBP" } }), RangeError);
  assert.throws(() => createCatalogueQuery({ en: { format: 1, language: "en", categories: [] } as never }), RangeError);
});

test("validateCatalogue lists every way a value differs from a catalogue", () => {
  assert.deepEqual(validateCatalogue({ format: 1, language: "en", currency: "EUR", categories: [] }), []);
  assert.deepEqual(validateCatalogue(null), ["catalogue: not an object"]);
  const option = { label: "45 minutes", minutes: 45, price: 6000, priceText: "60 €" };
  const entry = { slug: "relaxing-massage", categorySlug: "massage", title: "Relaxing Massage", description: "", options: [option], benefits: [],
    whatToExpect: null, recommendedFor: [], aftercare: [], icon: null, image: null };
  const good = { format: 1, language: "en", currency: "EUR", categories: [{ slug: "massage", name: "Massage", image: null, items: [entry] }] };
  assert.deepEqual(validateCatalogue(good), []);
  const bad = { format: 2, language: "English", currency: "eur", extra: true, categories: [
    { slug: "massage", name: "", image: 3, items: [{ ...entry, categorySlug: "facial", options: [{ ...option, minutes: 0, price: -1 }] }, entry] },
    { slug: "massage", name: "Again", image: null, items: [{ ...entry, slug: "Bad Slug", benefits: "no" }] }] };
  assert.deepEqual(validateCatalogue(bad), [
    "catalogue.extra: not a catalogue field", "catalogue.format: not 1", "catalogue.language: not a language code",
    "catalogue.currency: not an upper-case ISO 4217 code", "categories[0].name: empty", "categories[0].image: neither text nor null",
    "categories[0].items[0].categorySlug: not its category's slug", "categories[0].items[0].options[0].minutes: neither a positive whole number nor null",
    "categories[0].items[0].options[0].price: not a whole number of minor units, 0 or more", "categories[0].items[1].slug: relaxing-massage appears twice",
    "categories[1].slug: massage appears twice", "categories[1].items[0].slug: not a slug", "categories[1].items[0].benefits: not a list of text"]);
});

test("the example builds, writes and asks Example Studio's catalogue", async () => {
  const out = mkdtempSync(join(tmpdir(), "catalogue-example-"));
  try {
    const result = await exampleStudio(price, out);
    assert.deepEqual(result.warnings, []);
    assert.equal(result.files.length, 2);
    assert.deepEqual(result.menu, ["Cuidado facial: 2, from 3500", "Masajes: 1, from 6000"]);
    assert.deepEqual(result.sixtyMinutes, { label: "60 minutes", minutes: 60, price: 7000, priceText: "70 €" });
    assert.deepEqual(result.found, ["Masajes", "Masaje relajante"]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
