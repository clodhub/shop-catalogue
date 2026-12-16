// The entry module of shop-catalogue's browser code: everything code outside the component may use in pages.
export { LANGUAGE, minutesOf, slugify, validateCatalogue } from "./catalogue.ts";
export type { Catalogue, CatalogueCategory, CatalogueItem, ItemSection, Money, PriceOption } from "./catalogue.ts";
export { createCatalogueQuery } from "./query.ts";
export type { CatalogueQuery, CategorySummary, IndexEntry, QueryOptions, SearchResult } from "./query.ts";
