import { fileURLToPath } from "node:url";
import { buildCatalogues, createCatalogueQuery, writeCatalogues } from "../implementation/server/index.ts";
import type { ParsePrice } from "../implementation/server/index.ts";

// The application's build step for Example Studio: its content folder to one catalogue per language, written for the pages, then
// the questions a services page asks. `parsePrice` is money's parseMoney, passed in by the application.
export async function exampleStudio(parsePrice: ParsePrice, outDir: string) {
  const { catalogues, warnings, errors } = await buildCatalogues({
    root: fileURLToPath(new URL("./catalogue", import.meta.url)), languages: ["en", "es"], fileLanguage: "en", currency: "EUR", parsePrice,
  });
  if (errors.length > 0) throw new Error(errors.join("\n"));
  const files = await writeCatalogues(outDir, catalogues);
  const query = createCatalogueQuery(catalogues, { fallbackLanguage: "en" });
  const menu = query.categories("es").map((category) => `${category.name}: ${category.itemCount}, from ${category.minPrice}`);
  const sixtyMinutes = query.option("relaxing-massage", 60, "en");
  return { warnings, files, menu, sixtyMinutes, found: query.search("masaje", "es").map((result) => result.name) };
}
