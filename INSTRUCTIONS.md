# Shop catalogue instructions

## For the agent
Select this component for the shop-catalogue slot. Set `fileLanguage` to the language the shop writes its item files in without a suffix (usually the shop's default language). Connect the money component's `money` to its `money` requirement: the application passes `parseMoney` and the shop's currency to `buildCatalogues`. Run `buildCatalogues` and `writeCatalogues` in the application's build step, before the pages are built, and fail the build when `errors` is not empty.

- Select package `pkg:clod/com.clodhub/shop-catalogue` version `0.1.0`.
- Settings to configure:
  - `fileLanguage` (string, slug; optional; default `en`)
- Connect the provided `shop-catalogue` (version 1.0.0) to the components that require it: the booking components take the query object.
- Supply `money` (version 1.0.0) from the money component: its `parseMoney` and currency go to `buildCatalogues`.
- No accounts or keys are needed.

## For the developer
Write one markdown file per item and language under `content/catalogue/<Category folder>/`: `# Title`, a first paragraph (the description), then `## Treatment details` (or `## Prices`) with a price table, and `## Benefits`, `## What to expect`, `## Recommended for` and `## Aftercare recommendations` (headings in Spanish, French and German as in `defaultHeadings`). Put the price with the currency's sign in one cell of each row (`60 €`, `€60`, `CHF 60`) and the length in another (`45 minutes`). Name translations `<Item>.<language>.md` beside the file, or put one file per language in a folder of its own. Add other languages' headings with `headings: { ...defaultHeadings, nl: {...} }`.

## How to check
From the component directory:

- `node --test tests/web.test.ts` (web, required-local; tools: node 26.5)
- `python3 -m clod review <digest> --store STORE --policy POLICY --trusted --allow-network` runs the packaged checks.
