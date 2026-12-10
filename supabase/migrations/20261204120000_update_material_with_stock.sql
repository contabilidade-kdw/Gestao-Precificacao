create or replace function public.update_material(
  target_material_id text,
  material_patch jsonb,
  new_stock numeric
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  material_data jsonb;
  material_name text;
  current_stock numeric;
  next_sku text;
  actor_name text;
  event_time timestamptz := now();
  actor_id text := public.current_user_id();
begin
  if actor_id is null or not public.has_app_permission('estoque') then
    raise exception 'Seu perfil não pode editar materiais.' using errcode = '42501';
  end if;
  if nullif(btrim(target_material_id), '') is null
    or jsonb_typeof(material_patch) is distinct from 'object'
    or new_stock is null or new_stock < 0
    or material_patch ? 'stock'
    or not (material_patch ?& array['name', 'sku', 'category', 'minimumStock', 'unit', 'supplier', 'unitCost', 'active']) then
    raise exception 'Dados do material inválidos.' using errcode = '22023';
  end if;
  if nullif(btrim(material_patch ->> 'name'), '') is null
    or coalesce(material_patch ->> 'category', '') not in ('raw', 'packaging', 'supply')
    or nullif(btrim(material_patch ->> 'unit'), '') is null
    or jsonb_typeof(material_patch -> 'sku') is distinct from 'string'
    or jsonb_typeof(material_patch -> 'supplier') is distinct from 'string'
    or jsonb_typeof(material_patch -> 'minimumStock') is distinct from 'number'
    or jsonb_typeof(material_patch -> 'unitCost') is distinct from 'number'
    or jsonb_typeof(material_patch -> 'active') is distinct from 'boolean'
    or (material_patch ->> 'minimumStock')::numeric < 0
    or (material_patch ->> 'unitCost')::numeric < 0 then
    raise exception 'Confira nome, categoria, unidade, estoque mínimo e custo do material.' using errcode = '22023';
  end if;

  select data into material_data
  from public.app_records
  where id = target_material_id and collection_name = 'materials'
  for update;
  if not found then raise exception 'Material não encontrado.' using errcode = 'P0002'; end if;

  next_sku := btrim(coalesce(material_patch ->> 'sku', ''));
  if next_sku <> '' and exists (
    select 1
    from public.app_records
    where collection_name = 'materials'
      and id <> target_material_id
      and btrim(coalesce(data ->> 'sku', '')) = next_sku
  ) then
    raise exception 'O código % já está associado a outro material.', next_sku using errcode = '23505';
  end if;

  material_name := coalesce(nullif(btrim(material_patch ->> 'name'), ''), material_data ->> 'name', '');
  current_stock := coalesce((material_data ->> 'stock')::numeric, 0);
  material_data := material_data || material_patch || jsonb_build_object(
    'sku', next_sku,
    'stock', new_stock,
    'updatedAt', event_time
  );
  update public.app_records
  set data = material_data, updated_at = event_time
  where id = target_material_id and collection_name = 'materials';

  if new_stock <> current_stock then
    select coalesce(name, email, 'Usuário') into actor_name
    from public.profiles where id = actor_id;

    insert into public.app_records (id, collection_name, data)
    values (
      gen_random_uuid()::text,
      'materialMovements',
      jsonb_build_object(
        'materialId', target_material_id,
        'materialName', material_name,
        'type', case when new_stock > current_stock then 'in' else 'out' end,
        'quantity', abs(new_stock - current_stock),
        'reason', 'Ajuste manual de saldo pelo cadastro do material',
        'createdAt', event_time,
        'createdBy', actor_id,
        'createdByName', coalesce(actor_name, 'Usuário')
      )
    );
  end if;
end;
$$;

revoke all on function public.update_material(text, jsonb, numeric) from public, anon;
grant execute on function public.update_material(text, jsonb, numeric) to authenticated;
