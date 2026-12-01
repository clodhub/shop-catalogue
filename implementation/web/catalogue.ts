import { rawSettings } from "./settings.ts";

export type Money = number;
export type PriceOption = { label: string; minutes: number | null; price: Money; priceText: string };
// One ## section of an item file, in the content's own words: its heading, its paragraphs and its list items.
export type ItemSection = { heading: string; paragraphs: string[]; bullets: string[] };
export type CatalogueItem = {
  slug: string; categorySlug: string; title: string; summary: string; options: PriceOption[]; sections: ItemSection[];
  icon: string | null; image: string | null;
};
export type CatalogueCategory = { slug: string; name: string; image: string | null; items: CatalogueItem[] };
export type Catalogue = { format: 2; language: string; currency: string; categories: CatalogueCategory[] };
export type CatalogueSettings = { fileLanguage: string };

export const LANGUAGE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const DEFAULT_SETTINGS: CatalogueSettings = { fileLanguage: "en" };

// A value still in its {{name}} form (the source, before installation renders it) takes the default.
const unrendered = (value: unknown) => typeof value === "string" && /^\{\{[A-Za-z][A-Za-z0-9_.-]*\}\}$/.test(value);

export function settingsFrom(raw: { fileLanguage?: unknown }): CatalogueSettings {
  const fileLanguage = raw.fileLanguage === undefined || unrendered(raw.fileLanguage) ? DEFAULT_SETTINGS.fileLanguage : raw.fileLanguage;
  if (typeof fileLanguage !== "string" || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/.test(fileLanguage)) {
    throw new RangeError("fileLanguage is a lower-case language code such as en, es or pt-br");
  }
  return { fileLanguage };
}

export const installedSettings = (): CatalogueSettings => settingsFrom(rawSettings);

// Letters that Unicode does not decompose into a base letter and a mark.
const LETTERS: Record<string, string> = { "ß": "ss", "æ": "ae", "œ": "oe", "ø": "o", "ł": "l", "đ": "d", "ð": "d", "þ": "th", "ı": "i" };

export function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[ßæœøłđðþı]/g, (letter) => LETTERS[letter])
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const HOURS = "h|hr|hrs|hour|hours|hora|horas|heure|heures|std|stunde|stunden|ora|ore|uur";
const MINUTES = "m|min|mins|minute|minutes|minuto|minutos|minuten|minuti|minuut";
const HOURS_AND_MINUTES = new RegExp(
  `(\\d+(?:[.,]\\d+)?)\\s*(?:${HOURS})(?![\\p{L}])\\.?(?:\\s*(?:and|y|et|und|e|en)?\\s*(\\d+)\\s*(?:(?:${MINUTES})(?![\\p{L}])\\.?|['\u2019\u2032])?(?![\\p{L}\\d]))?`, "iu");
const ONLY_MINUTES = new RegExp(`(\\d+)\\s*(?:(?:${MINUTES})(?![\\p{L}])|['\u2019\u2032])`, "iu");

// The length of a price option's label in minutes: "45 minutes", "60 minutos (Half scalp)", "1 h 30", "1,5 horas", "90'", "45".
export function minutesOf(label: string): number | null {
  if (typeof label !== "string") return null;
  let minutes: number | null = null;
  const both = HOURS_AND_MINUTES.exec(label);
  const only = ONLY_MINUTES.exec(label);
  if (both && (!only || both.index <= only.index)) minutes = Number(both[1].replace(",", ".")) * 60 + Number(both[2] ?? 0);
  else if (only) minutes = Number(only[1]);
  else if (/^\s*\d+\s*$/.test(label)) minutes = Number(label);
  if (minutes === null || !Number.isFinite(minutes)) return null;
  const whole = Math.round(minutes);
  return whole > 0 && Number.isSafeInteger(whole) ? whole : null;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown) => typeof value === "string";
const isTextOrNull = (value: unknown) => value === null || typeof value === "string";
const isTextList = (value: unknown) => Array.isArray(value) && value.every(isText);

function fields(value: Record<string, unknown>, allowed: string[], path: string, problems: string[]): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) problems.push(`${path}.${key}: not a catalogue field`);
  for (const key of allowed) if (!(key in value)) problems.push(`${path}.${key}: missing`);
}

// Every way the value differs from a catalogue: an empty list means it is one.
export function validateCatalogue(value: unknown): string[] {
  const problems: string[] = [];
  if (!isObject(value)) return ["catalogue: not an object"];
  fields(value, ["format", "language", "currency", "categories"], "catalogue", problems);
  if (value.format !== 2) problems.push("catalogue.format: not 2");
  if (typeof value.language !== "string" || !LANGUAGE.test(value.language)) problems.push("catalogue.language: not a language code");
  if (typeof value.currency !== "string" || !/^[A-Z]{3}$/.test(value.currency)) problems.push("catalogue.currency: not an upper-case ISO 4217 code");
  if (!Array.isArray(value.categories)) return [...problems, "catalogue.categories: not a list"];
  const categorySlugs = new Set<string>();
  const itemSlugs = new Set<string>();
  value.categories.forEach((category: unknown, c: number) => {
    const path = `categories[${c}]`;
    if (!isObject(category)) return problems.push(`${path}: not an object`);
    fields(category, ["slug", "name", "image", "items"], path, problems);
    if (typeof category.slug !== "string" || !SLUG.test(category.slug)) problems.push(`${path}.slug: not a slug`);
    else if (categorySlugs.has(category.slug)) problems.push(`${path}.slug: ${category.slug} appears twice`);
    else categorySlugs.add(category.slug);
    if (typeof category.name !== "string" || category.name.trim() === "") problems.push(`${path}.name: empty`);
    if (!isTextOrNull(category.image)) problems.push(`${path}.image: neither text nor null`);
    if (!Array.isArray(category.items)) return problems.push(`${path}.items: not a list`);
    category.items.forEach((item: unknown, i: number) => {
      const where = `${path}.items[${i}]`;
      if (!isObject(item)) return problems.push(`${where}: not an object`);
      fields(item, ["slug", "categorySlug", "title", "summary", "options", "sections", "icon", "image"], where, problems);
      if (typeof item.slug !== "string" || !SLUG.test(item.slug)) problems.push(`${where}.slug: not a slug`);
      else if (itemSlugs.has(item.slug)) problems.push(`${where}.slug: ${item.slug} appears twice`);
      else itemSlugs.add(item.slug);
      if (item.categorySlug !== category.slug) problems.push(`${where}.categorySlug: not its category's slug`);
      if (typeof item.title !== "string" || item.title.trim() === "") problems.push(`${where}.title: empty`);
      if (!isText(item.summary)) problems.push(`${where}.summary: not text`);
      for (const key of ["icon", "image"]) if (!isTextOrNull(item[key])) problems.push(`${where}.${key}: neither text nor null`);
      if (!Array.isArray(item.sections)) problems.push(`${where}.sections: not a list`);
      else {
        item.sections.forEach((section: unknown, s: number) => {
          const at = `${where}.sections[${s}]`;
          if (!isObject(section)) return problems.push(`${at}: not an object`);
          fields(section, ["heading", "paragraphs", "bullets"], at, problems);
          if (typeof section.heading !== "string" || section.heading.trim() === "") problems.push(`${at}.heading: empty`);
          for (const key of ["paragraphs", "bullets"]) if (!isTextList(section[key])) problems.push(`${at}.${key}: not a list of text`);
        });
      }
      if (!Array.isArray(item.options)) return problems.push(`${where}.options: not a list`);
      item.options.forEach((option: unknown, o: number) => {
        const at = `${where}.options[${o}]`;
        if (!isObject(option)) return problems.push(`${at}: not an object`);
        fields(option, ["label", "minutes", "price", "priceText"], at, problems);
        if (!isText(option.label)) problems.push(`${at}.label: not text`);
        if (!(option.minutes === null || (Number.isSafeInteger(option.minutes) && (option.minutes as number) > 0))) problems.push(`${at}.minutes: neither a positive whole number nor null`);
        if (!(Number.isSafeInteger(option.price) && (option.price as number) >= 0)) problems.push(`${at}.price: not a whole number of minor units, 0 or more`);
        if (!isText(option.priceText)) problems.push(`${at}.priceText: not text`);
      });
    });
  });
  return problems;
}
