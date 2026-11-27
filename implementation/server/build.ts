import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { LANGUAGE, installedSettings, slugify, validateCatalogue } from "../web/catalogue.ts";
import type { Catalogue, CatalogueCategory, CatalogueItem } from "../web/catalogue.ts";
import { checkHeadings, defaultHeadings, parseItemMarkdown } from "./markdown.ts";
import type { Headings, ParsedItem, ParsePrice } from "./markdown.ts";

export type AssetOptions = {
  iconDir?: string; iconUrl?: string; imageDir?: string; imageUrl?: string; categoryImageDir?: string; categoryImageUrl?: string;
};
export type BuildOptions = {
  root: string; languages: string[]; fileLanguage?: string; currency: string; parsePrice: ParsePrice;
  headings?: Record<string, Headings>; assets?: AssetOptions;
};
export type BuildResult = { catalogues: Record<string, Catalogue>; warnings: string[]; errors: string[] };

const ICON_TYPES = [".png", ".svg", ".jpg", ".jpeg", ".webp"];
const IMAGE_NAMES = ["image.jpg", "image.jpeg", "image.png", "image.webp", "main.jpg", "main.png"];
const CATEGORY_IMAGE_TYPES = [".svg", ".png", ".jpg", ".jpeg", ".webp"];
const SUFFIX = /^(.+)\.([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)$/;

type Found = { path: string; relative: string; stem: string; language: string };
type Group = { stem: string; files: Map<string, Found> };

const hidden = (name: string) => name.startsWith("_") || name.startsWith(".");
const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function firstFile(directory: string, names: string[]): Promise<string | null> {
  for (const name of names) if (await isFile(join(directory, name))) return name;
  return null;
}

const joinUrl = (base: string, path: string) => `${base.replace(/\/+$/, "")}/${path}`;

function checkOptions(options: BuildOptions): { fileLanguage: string; headings: Record<string, Headings>; assets: AssetOptions } {
  if (typeof options !== "object" || options === null) throw new RangeError("buildCatalogues takes an options object");
  if (typeof options.root !== "string" || options.root === "") throw new RangeError("root is the content folder's path");
  const { languages } = options;
  if (!Array.isArray(languages) || languages.length === 0 || new Set(languages).size !== languages.length
      || !languages.every((language) => typeof language === "string" && LANGUAGE.test(language))) {
    throw new RangeError("languages is a list of different language codes such as en and es");
  }
  const fileLanguage = options.fileLanguage ?? installedSettings().fileLanguage;
  if (!languages.includes(fileLanguage)) throw new RangeError(`fileLanguage ${String(fileLanguage)} is not one of the languages ${languages.join(", ")}`);
  if (typeof options.currency !== "string" || !/^[A-Z]{3}$/.test(options.currency)) throw new RangeError("currency is an upper-case ISO 4217 code");
  if (typeof options.parsePrice !== "function") throw new RangeError("parsePrice reads a price in the currency, as money's parseMoney does");
  const headings = checkHeadings(options.headings ?? defaultHeadings);
  const assets = options.assets ?? {};
  for (const [dir, url] of [["iconDir", "iconUrl"], ["imageDir", "imageUrl"], ["categoryImageDir", "categoryImageUrl"]] as const) {
    if (assets[dir] !== undefined && typeof assets[dir] !== "string") throw new RangeError(`assets.${dir} is a folder path`);
    if (assets[dir] !== undefined && typeof assets[url] !== "string") throw new RangeError(`assets.${url} is needed with assets.${dir}: the address the folder is served at`);
  }
  return { fileLanguage, headings, assets };
}

async function readNames(root: string, warnings: string[], errors: string[], folders: Set<string>): Promise<Record<string, Record<string, string>>> {
  const path = join(root, "categories.json");
  if (!(await isFile(path))) return {};
  let value: unknown;
  try {
    value = JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    errors.push(`categories.json: not JSON (${(error as Error).message})`);
    return {};
  }
  const names: Record<string, Record<string, string>> = {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    errors.push("categories.json: not an object of category folder names");
    return {};
  }
  for (const [folder, entry] of Object.entries(value)) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry) || !Object.values(entry).every((name) => typeof name === "string" && name.trim() !== "")) {
      errors.push(`categories.json: ${folder} is not an object of names by language`);
      continue;
    }
    if (!folders.has(folder)) warnings.push(`categories.json: no category folder is named ${folder}`);
    names[folder] = entry as Record<string, string>;
  }
  return names;
}

// The item files under one category folder, grouped by the folder that holds them, in name order.
async function scan(directory: string, relative: string, found: Map<string, string[]>): Promise<void> {
  for (const name of (await readdir(directory)).sort(byName)) {
    if (hidden(name)) continue;
    const path = join(directory, name);
    const info = await stat(path);
    if (info.isDirectory()) await scan(path, `${relative}/${name}`, found);
    else if (info.isFile() && name.endsWith(".md")) {
      const list = found.get(relative) ?? [];
      list.push(name);
      found.set(relative, list);
    }
  }
}

// Builds one catalogue per language from <root>/<Category folder>/**/<Item>.md (the file language) and <Item>.<language>.md.
export async function buildCatalogues(options: BuildOptions): Promise<BuildResult> {
  const { fileLanguage, headings, assets } = checkOptions(options);
  const { languages, currency, parsePrice } = options;
  const root = resolve(options.root);
  const warnings: string[] = [];
  const errors: string[] = [];
  const categories: Record<string, CatalogueCategory[]> = Object.fromEntries(languages.map((language) => [language, []]));
  const result = (): BuildResult => ({
    catalogues: Object.fromEntries(languages.map((language) => [language, { format: 1, language, currency, categories: categories[language] }])),
    warnings, errors,
  });

  let entries: string[];
  try {
    entries = (await readdir(root)).sort(byName);
  } catch (error) {
    errors.push(`${options.root}: the content folder cannot be read (${(error as { code?: string }).code ?? (error as Error).message})`);
    return result();
  }
  const folders: string[] = [];
  for (const name of entries) {
    if (hidden(name)) continue;
    const info = await stat(join(root, name));
    if (info.isDirectory()) folders.push(name);
    else if (name.endsWith(".md")) warnings.push(`${name}: not in a category folder; skipped`);
  }
  const names = await readNames(root, warnings, errors, new Set(folders));
  const categorySlugs = new Map<string, string>();
  const itemSlugs = new Map<string, string>();
  const built: Array<{ slug: string; folder: string; image: string | null; items: Map<string, CatalogueItem>[] }> = [];

  for (const folder of folders) {
    const categorySlug = slugify(folder);
    if (categorySlug === "") {
      errors.push(`${folder}: the folder name gives no slug`);
      continue;
    }
    if (categorySlugs.has(categorySlug)) {
      errors.push(`${folder}: its slug ${categorySlug} is also the slug of ${categorySlugs.get(categorySlug)}`);
      continue;
    }
    categorySlugs.set(categorySlug, folder);
    const byFolder = new Map<string, string[]>();
    await scan(join(root, folder), folder, byFolder);
    const items: Map<string, CatalogueItem>[] = [];

    for (const [relative, files] of byFolder) {
      const groups = new Map<string, Group>();
      const duplicated = new Set<string>();
      for (const name of files) {
        const base = name.slice(0, -".md".length);
        const suffix = SUFFIX.exec(base);
        let stem = base;
        let language = fileLanguage;
        if (suffix && languages.includes(suffix[2])) [stem, language] = [suffix[1], suffix[2]];
        else if (suffix) {
          warnings.push(`${relative}/${name}: ${suffix[2]} is not one of the languages ${languages.join(", ")}; skipped`);
          continue;
        }
        const group = groups.get(stem) ?? { stem, files: new Map() };
        groups.set(stem, group);
        const other = group.files.get(language);
        if (other) {
          errors.push(`${relative}: ${other.relative.split("/").at(-1)} and ${name} are both the ${language} file of ${stem}`);
          duplicated.add(stem);
          continue;
        }
        group.files.set(language, { path: join(root, relative, name), relative: `${relative}/${name}`, stem, language });
      }
      for (const stem of duplicated) groups.delete(stem);
      const complete = [...groups.values()].filter((group) => languages.every((language) => group.files.has(language)));
      let found: Group[] = [...groups.values()];
      // A folder holding at most one file per language and no item complete by name is one item, whatever its file names (the
      // source's layout: a folder per item with a translated file name).
      if (complete.length === 0 && groups.size > 1) {
        const files = new Map<string, Found>();
        let single = true;
        for (const group of groups.values()) {
          for (const [language, file] of group.files) {
            if (files.has(language)) single = false;
            files.set(language, file);
          }
        }
        if (single && files.has(fileLanguage)) found = [{ stem: (files.get(fileLanguage) as Found).stem, files }];
      }

      for (const group of found) {
        const base = group.files.get(fileLanguage);
        if (base === undefined) {
          warnings.push(`${relative}/${group.stem}: no ${fileLanguage} file; skipped`);
          continue;
        }
        const missing = languages.filter((language) => !group.files.has(language));
        if (missing.length > 0) warnings.push(`${relative}/${group.stem}: no ${missing.join(", ")} file; the ${fileLanguage} text is used`);
        const slug = slugify(group.stem);
        const first = base.relative;
        if (slug === "") {
          errors.push(`${first}: the file name gives no slug`);
          continue;
        }
        if (itemSlugs.has(slug)) {
          errors.push(`${first}: its slug ${slug} is also the slug of ${itemSlugs.get(slug)}`);
          continue;
        }
        const read = new Map<string, ParsedItem>();
        let usable = true;
        for (const file of new Set(group.files.values())) {
          const item = parseItemMarkdown(await readFile(file.path, "utf8"), headings, parsePrice, currency);
          for (const warning of item.warnings) {
            if (warning === "no # title") {
              errors.push(`${file.relative}: no # title`);
              usable = false;
            } else warnings.push(`${file.relative}: ${warning}`);
          }
          read.set(file.language, item);
        }
        if (!usable) continue;
        const parsed = new Map(languages.map((language) => [language, (read.get(language) ?? read.get(fileLanguage)) as ParsedItem]));
        // A booking in any language charges by the minutes asked, so every language should offer the same lengths and prices.
        const offer = (language: string) => JSON.stringify((parsed.get(language) as ParsedItem).options.map((option) => [option.minutes, option.price]));
        for (const [language, file] of group.files) {
          if (offer(language) !== offer(fileLanguage)) warnings.push(`${file.relative}: its lengths and prices differ from the ${fileLanguage} file's`);
        }
        itemSlugs.set(slug, first);
        let icon: string | null = null;
        let image: string | null = null;
        if (assets.iconDir !== undefined) {
          const name = await firstFile(resolve(assets.iconDir), ICON_TYPES.map((type) => slug + type));
          if (name === null) warnings.push(`${first}: no icon ${slug} (${ICON_TYPES.join(" ")}) in ${assets.iconDir}`);
          else icon = joinUrl(assets.iconUrl as string, name);
        }
        if (assets.imageDir !== undefined) {
          const name = await firstFile(resolve(assets.imageDir, slug), IMAGE_NAMES);
          if (name === null) warnings.push(`${first}: no image in ${join(assets.imageDir, slug)} (${IMAGE_NAMES.join(" ")})`);
          else image = joinUrl(assets.imageUrl as string, `${slug}/${name}`);
        }
        items.push(new Map(languages.map((language) => {
          const { warnings: _warnings, ...item } = parsed.get(language) as ParsedItem;
          return [language, { slug, categorySlug, ...item, icon, image }];
        })));
      }
    }
    if (items.length === 0) {
      warnings.push(`${folder}: no item; the category is left out`);
      continue;
    }
    let image: string | null = null;
    if (assets.categoryImageDir !== undefined) {
      const name = await firstFile(resolve(assets.categoryImageDir), CATEGORY_IMAGE_TYPES.map((type) => categorySlug + type));
      if (name === null) warnings.push(`${folder}: no category image ${categorySlug} (${CATEGORY_IMAGE_TYPES.join(" ")}) in ${assets.categoryImageDir}`);
      else image = joinUrl(assets.categoryImageUrl as string, name);
    }
    built.push({ slug: categorySlug, folder, image, items });
  }

  built.sort((a, b) => byName(a.slug, b.slug));
  for (const language of languages) {
    categories[language] = built.map(({ slug, folder, image, items }) => ({
      slug, name: names[folder]?.[language] ?? folder, image, items: items.map((item) => item.get(language) as CatalogueItem),
    }));
  }
  return result();
}

// Writes catalogue-<language>.json for each catalogue into outDir, each through a temporary file; returns the paths written.
export async function writeCatalogues(outDir: string, catalogues: Record<string, Catalogue>): Promise<string[]> {
  if (typeof outDir !== "string" || outDir === "") throw new RangeError("outDir is a folder path");
  if (typeof catalogues !== "object" || catalogues === null) throw new RangeError("catalogues is an object of catalogues by language");
  for (const [language, catalogue] of Object.entries(catalogues)) {
    const problems = validateCatalogue(catalogue);
    if (problems.length > 0) throw new RangeError(`the ${language} catalogue is not a catalogue: ${problems.slice(0, 5).join("; ")}`);
    if (catalogue.language !== language) throw new RangeError(`the catalogue under ${language} is the ${catalogue.language} catalogue`);
  }
  await mkdir(outDir, { recursive: true });
  const written: string[] = [];
  for (const [language, catalogue] of Object.entries(catalogues)) {
    const path = join(outDir, `catalogue-${language}.json`);
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(catalogue, null, 2) + "\n", "utf8");
    await rename(temporary, path);
    written.push(path);
  }
  return written;
}
