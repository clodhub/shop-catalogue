// The entry module of shop-catalogue's browser code: everything code outside the component may use in pages.
export { DEFAULT_SETTINGS, installedSettings, minutesOf, settingsFrom, slugify, validateCatalogue } from "./catalogue.ts";
export type { Catalogue, CatalogueCategory, CatalogueItem, CatalogueSettings, ItemSection, Money, PriceOption } from "./catalogue.ts";
export { createCatalogueQuery } from "./query.ts";
export type { CatalogueQuery, CategorySummary, IndexEntry, QueryOptions, SearchResult } from "./query.ts";
