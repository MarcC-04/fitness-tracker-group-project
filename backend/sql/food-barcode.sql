-- Adds a barcode column to foods so Open Food Facts lookups can be cached
-- and the same product isn't saved twice.
alter table foods add column if not exists barcode text;
alter table foods add constraint foods_barcode_key unique (barcode);
