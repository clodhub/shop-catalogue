import { validateCatalogue } from "./catalogue.ts";
import type { Catalogue, CatalogueCategory, CatalogueItem, Money, PriceOption } from "./catalogue.ts";

export type CategorySummary = { slug: string; name: string; image: string | null; itemCount: number; minPrice: Money | null };
export type SearchResult = { kind: "category" | "item"; slug: string; categorySlug: string; name: string };
export type IndexEntry = { slug: string; categorySlug: string };
export type QueryOptions = { fallbackLanguage?: string };
export type CatalogueQuery = {
  languages(): string[];
  categories(language: string): readonly CategorySummary[];
  category(slug: string, language: string): CatalogueCategory | null;
  item(slug: string, language: string): CatalogueItem | null;
  items(language: string): readonly CatalogueItem[];
  option(slug: string, minutes: number, language: string): PriceOption | null;
  search(text: string, language: string, limit?: number): SearchResult[];
  index(): readonly IndexEntry[];
};

type Prepared = {
  categories: Map<string, CatalogueCategory>;
  items: Map<string, CatalogueItem>;
  list: readonly CatalogueItem[];
  summaries: readonly CategorySummary[];
  catalogue: Catalogue;
};

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

// Lower case, without accents, with one kind of apostrophe and single spaces: "Categoría de Ejemplo" is found by "categoria de ejemplo".
export function fold(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'").replace(/\s+/g, " ").trim();
}

function prepare(catalogue: Catalogue): Prepared {
  const categories = new Map<string, CatalogueCategory>();
  const items = new Map<string, CatalogueItem>();
  const list: CatalogueItem[] = [];
  const summaries: CategorySummary[] = [];
  for (const category of catalogue.categories) {
    categories.set(category.slug, category);
    const prices = category.items.flatMap((item) => item.options.map((option) => option.price));
    summaries.push({ slug: category.slug, name: category.name, image: category.image, itemCount: category.items.length,
      minPrice: prices.length > 0 ? Math.min(...prices) : null });
    for (const item of category.items) {
      items.set(item.slug, item);
      list.push(item);
    }
  }
  return { categories, items, list: deepFreeze(list), summaries: deepFreeze(summaries), catalogue };
}

// Questions about the catalogues the build wrote, one per language: a language without a catalogue is answered from its base
// language (es for es-MX), else from the fallback language.
export function createCatalogueQuery(catalogues: Record<string, Catalogue>, options: QueryOptions = {}): CatalogueQuery {
  if (typeof catalogues !== "object" || catalogues === null || Array.isArray(catalogues)) {
    throw new RangeError("catalogues is an object of catalogues by language");
  }
  const languages = Object.keys(catalogues);
  if (languages.length === 0) throw new RangeError("catalogues holds no catalogue");
  const prepared = new Map<string, Prepared>();
  let currency: string | null = null;
  for (const language of languages) {
    const problems = validateCatalogue(catalogues[language]);
    if (problems.length > 0) throw new RangeError(`the ${language} catalogue is not a catalogue: ${problems.slice(0, 5).join("; ")}`);
    const catalogue = deepFreeze(structuredClone(catalogues[language]));
    if (catalogue.language !== language) throw new RangeError(`the catalogue under ${language} is the ${catalogue.language} catalogue`);
    if (currency !== null && catalogue.currency !== currency) throw new RangeError(`the catalogues are in ${currency} and ${catalogue.currency}`);
    currency = catalogue.currency;
    prepared.set(language, prepare(catalogue));
  }
  const fallback = options.fallbackLanguage ?? languages[0];
  if (!prepared.has(fallback)) throw new RangeError(`the fallback language ${String(fallback)} has no catalogue (${languages.join(", ")})`);

  const pick = (language: unknown): Prepared => {
    if (typeof language === "string") {
      const exact = prepared.get(language);
      if (exact) return exact;
      const base = prepared.get(language.split("-")[0]);
      if (base) return base;
    }
    return prepared.get(fallback) as Prepared;
  };
  const index = deepFreeze(pick(fallback).list.map((item) => ({ slug: item.slug, categorySlug: item.categorySlug })));

  return {
    languages: () => [...languages],
    categories: (language) => pick(language).summaries,
    category: (slug, language) => pick(language).categories.get(slug) ?? null,
    item: (slug, language) => pick(language).items.get(slug) ?? null,
    items: (language) => pick(language).list,
    option(slug, minutes, language) {
      const item = pick(language).items.get(slug);
      return item?.options.find((option) => option.minutes !== null && option.minutes === minutes) ?? null;
    },
    // Every word of the text in the name, as the source's search box matched: categories first, then items.
    search(text, language, limit) {
      if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) throw new RangeError("limit is a whole number, 0 or more");
      if (typeof text !== "string") return [];
      const words = fold(text).split(" ").filter(Boolean);
      if (words.length === 0) return [];
      const found = (name: string) => {
        const folded = fold(name);
        return words.every((word) => folded.includes(word));
      };
      const results: SearchResult[] = [];
      const { catalogue } = pick(language);
      for (const category of catalogue.categories) {
        if (found(category.name)) results.push({ kind: "category", slug: category.slug, categorySlug: category.slug, name: category.name });
      }
      for (const category of catalogue.categories) {
        for (const item of category.items) {
          if (found(item.title)) results.push({ kind: "item", slug: item.slug, categorySlug: item.categorySlug, name: item.title });
        }
      }
      return limit === undefined ? results : results.slice(0, limit);
    },
    index: () => index,
  };
}
