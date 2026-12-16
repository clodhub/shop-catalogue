import assert from 'node:assert/strict';
import test from 'node:test';
import * as web from '../implementation/web/index.ts';
import * as server from '../implementation/server/index.ts';

test('service queries have no content-authoring operations', () => {
  assert.deepEqual(Object.keys(web).sort(), Object.keys(server).sort());
  for (const name of ['buildCatalogues', 'writeCatalogues', 'parseItemMarkdown']) assert.equal(name in server, false);
});

test('a service offer can be supplied without Markdown files', () => {
  const item = { slug: 'visit', categorySlug: 'services', title: 'Visit', summary: '', sections: [], icon: null, image: null,
    options: [{ label: '60 minutes', minutes: 60, price: 6000, priceText: '60 €' }] };
  const data = { format: 2, language: 'en', currency: 'EUR',
    categories: [{ slug: 'services', name: 'Services', image: null, items: [item] }] };
  const query = web.createCatalogueQuery({ en: data } as never);
  assert.equal(query.option('visit', 60, 'en')?.price, 6000);
  assert.equal(query.option('visit', 30, 'en'), null);
  assert.throws(() => web.createCatalogueQuery({}), RangeError);
});
