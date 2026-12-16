import { assert, load } from './runtime.mjs';

const m = await load('server/index.ts');
const web = await load('web/index.ts');
assert.equal(m.buildCatalogues, undefined);
assert.equal(m.parseItemMarkdown, undefined);
const make = (language, title) => ({
  format: 2, language, currency: 'EUR', categories: [{
    slug: 'services', name: title, image: null, items: [{
      slug: 'visit', categorySlug: 'services', title, summary: title, sections: [], icon: null, image: null,
      options: [{ label: '60 minutes', minutes: 60, price: 6000, priceText: '60 €' }],
    }],
  }],
});
const data = { en: make('en', 'Visit'), es: make('es', 'Visita') };
for (const provider of [m, web]) {
  const query = provider.createCatalogueQuery(data, { fallbackLanguage: 'en' });
  assert.deepEqual(query.languages(), ['en', 'es']);
  assert.equal(query.categories('es')[0].minPrice, 6000);
  assert.equal(query.category('services', 'en').items.length, 1);
  assert.equal(query.item('visit', 'es-MX').title, 'Visita');
  assert.equal(query.item('visit', 'fr').title, 'Visit');
  assert.equal(query.item('missing', 'en'), null);
  assert.equal(query.option('visit', 60, 'en').price, 6000);
  assert.equal(query.option('visit', 30, 'en'), null);
  assert.equal(query.items('en').length, 1);
  assert.deepEqual(query.index(), [{ slug: 'visit', categorySlug: 'services' }]);
  assert.ok(query.search('visita', 'es').length);
  assert.deepEqual(query.search(' ', 'en'), []);
  assert.ok(Object.isFrozen(query.item('visit', 'en').options));
  assert.throws(() => provider.createCatalogueQuery({}), RangeError);
  assert.throws(() => provider.createCatalogueQuery(data, { fallbackLanguage: 'fr' }), RangeError);
  assert.deepEqual(provider.validateCatalogue(data.en), []);
}
console.log('service-offer queries: multilingual and invalid-input checks passed');
