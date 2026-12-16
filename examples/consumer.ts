import { createCatalogueQuery, type Catalogue } from '../implementation/server/index.ts';

export function serviceMenu(catalogues: Record<string, Catalogue>, language: string) {
  return createCatalogueQuery(catalogues).categories(language);
}
