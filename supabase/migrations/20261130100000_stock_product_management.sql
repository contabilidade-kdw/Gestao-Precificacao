drop policy if exists app_records_insert_stock_products on public.app_records;
create policy app_records_insert_stock_products on public.app_records
for insert to authenticated
with check (
  collection_name = 'products'
  and public.has_app_permission('estoque')
);

drop policy if exists app_records_update_stock_products on public.app_records;
create policy app_records_update_stock_products on public.app_records
for update to authenticated
using (
  collection_name in ('products', 'stockReportProducts')
  and public.has_app_permission('estoque')
)
with check (
  collection_name in ('products', 'stockReportProducts')
  and public.has_app_permission('estoque')
);

drop policy if exists app_records_delete_stock_products on public.app_records;
create policy app_records_delete_stock_products on public.app_records
for delete to authenticated
using (
  collection_name = 'products'
  and public.has_app_permission('estoque')
  and coalesce((data ->> 'stock')::numeric, 0) <= 0
);

create or replace function public.delete_stock_report_product(target_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  product_id text;
begin
  if auth.uid() is null or not public.has_app_permission('estoque') then
    raise exception 'Não autorizado a excluir produto importado.' using errcode = '42501';
  end if;
  if nullif(btrim(target_code), '') is null or length(target_code) > 100 then
    raise exception 'Código de produto importado inválido.' using errcode = '22023';
  end if;

  product_id := 'erp-stock-product-' || target_code;

  delete from public.app_records
  where collection_name = 'stockReportMovements'
    and data ->> 'productCode' = target_code;

  delete from public.app_records
  where collection_name = 'stockReportProducts'
    and id = product_id;

  if not found then
    raise exception 'Produto importado não encontrado.' using errcode = 'P0002';
  end if;
end;
$$;

revoke all on function public.delete_stock_report_product(text) from public, anon;
grant execute on function public.delete_stock_report_product(text) to authenticated;
