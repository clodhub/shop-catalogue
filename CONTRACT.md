# Service-offer queries

`createCatalogueQuery` answers multilingual category, service, duration-price and search queries from supplied catalogue values. It does not read or write content files.

Prices are local minor-unit values in the catalogue's declared currency. This is a duration-priced service catalogue, not stock or a product-quantity inventory.

Both entry modules expose the same query functions. Recipe-owned authoring supplies the catalogue values.
