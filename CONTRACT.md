# Shop catalogue component

## Purpose and facilities
A shop shows what it sells: categories of items, each with a title, a description, price options ("45 minutes, 60 €"), benefits, what to expect, who it is for and aftercare. The owner writes each item as a markdown file per language (`content/catalogue/<Category>/<Item>.md` and `<Item>.es.md`); at build time `buildCatalogues` reads the folder into one catalogue per language and `writeCatalogues` writes `catalogue-<language>.json`; the pages ask `createCatalogueQuery` for categories with their lowest price, items, the price of an item for a length, search results and the index of every item. Prices are minor units of the shop's currency, read by the money component's `parseMoney`.

Facilities: `shop-catalogue` (Read the shop's markdown content into catalogues by language, write them for the pages, and answer category, item, price option and search questions).

## User inputs
`fileLanguage` is the language of item files without a language suffix (`Item.md`); a file named `Item.<language>.md` is always in that language. Every item needs its `fileLanguage` file; a language without its own file shows the `fileLanguage` text (the build warns). Category names by language come from `categories.json` at the root of the content folder (`{"Massage": {"en": "Massage", "es": "Masajes"}}`); a category without one keeps its folder name.

- `fileLanguage` (string, slug; optional; default `en`)

## Artefacts and dependencies
`component.json` maps every `implementation/` source into `components/shop-catalogue/`:

- `implementation/server/build.ts` -> `components/shop-catalogue/server/build.ts`
- `implementation/server/index.ts` -> `components/shop-catalogue/server/index.ts`
- `implementation/server/markdown.ts` -> `components/shop-catalogue/server/markdown.ts`
- `implementation/web/catalogue.ts` -> `components/shop-catalogue/web/catalogue.ts`
- `implementation/web/index.ts` -> `components/shop-catalogue/web/index.ts`
- `implementation/web/query.ts` -> `components/shop-catalogue/web/query.ts`
- `implementation/web/settings.ts` -> `components/shop-catalogue/web/settings.ts`

Dependencies: none.
`tools.lock.json` pins verification tools: node 26.5. Licence: `Apache-2.0` (`LICENCE`, `NOTICE`).

## Provided interfaces
- `interfaces/shop-catalogue.json` defines `shop-catalogue` version 1.0.0. Both entry modules export `createCatalogueQuery` (and the query's `languages`, `categories`, `category`, `item`, `items`, `option`, `search`, `index`), `minutesOf`, `validateCatalogue`, `slugify`, `settingsFrom`, `installedSettings` and `DEFAULT_SETTINGS`; `server/index.ts` adds `defaultHeadings`, `parseItemMarkdown`, `buildCatalogues` and `writeCatalogues`.

## Required interfaces
- `money` version 1.0.0: the application passes the money component's `parseMoney` as `parsePrice`, and its installed currency as `currency`, to `buildCatalogues`. The component does not import it.

## Integration
Build time (a Node script the application runs before `next build`): `buildCatalogues({ root: "content/catalogue", languages, currency, parsePrice: parseMoney, assets })` from `components/<slot>/server/index.ts`, with `parseMoney` and the currency from the money component; stop when `errors` is not empty, show `warnings`, then `writeCatalogues(outDir, catalogues)`. Pages and route handlers import the JSON files and `createCatalogueQuery` from `components/<slot>/web/index.ts` (server code may use the server entry module, which has the same functions). Image folders and the addresses they are served at go in `assets`. The booking components take the query object (`option(slug, minutes, language)` gives the price they charge).

## Visual definition and connected examples
`visual/definition.json` maps its ports to the provided and required interfaces. `visual/examples/connected.json` connects the component to an illustrative application consumer. Both image formats and a text description are retained under `visual/output/`.

## Infrastructure
No service or account. The build reads the content folder and writes the catalogue files with Node's file functions; the pages read only the written JSON.

## Verification
`tests/web.test.ts` checks the settings template, the two entry modules, slugs, label lengths, the item format of the source's parser with every block and inline form it uses, headings in English, Spanish, French and German, price tables of two and three columns with the price in any cell, the currency passed to `parsePrice`, the example content folder, both file layouts (a suffix-free file in `fileLanguage`, every file suffixed) and the folder-per-item layout, the build's warnings and errors, icons and images, option checks, writing, every query and validation. The parser was also compared with the source's remark parser on 5,000 generated item files. The class suite (`classes/shop-catalogue-class/check.mjs`) checks the shared contract: settings, lengths, slugs, an English and a Spanish item file, headings in four languages, a two-category content folder with assets, the queries, the fallback language, search, writing and both file layouts.

- `node --test tests/web.test.ts` (web, required-local; tools: node 26.5)

## Scenarios and presentation
Example Studio keeps `content/catalogue/Massage/Relaxing Massage.md` and `Relaxing Massage.es.md` with a price table of 45 and 60 minutes; its build writes `catalogue-en.json` and `catalogue-es.json`; the Spanish services page lists "Masajes, from 60 €", the search box finds "Masaje relajante" for "masaje", and the booking route charges `option("relaxing-massage", 60, "es").price`.

## Updates and removal
Patch updates replace the files only; the component keeps no data. The catalogue files are made again from the content by each build, so a new version needs only a rebuild.
