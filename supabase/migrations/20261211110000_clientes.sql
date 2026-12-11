create table if not exists public.clientes (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default public.current_user_id(),
  cnpj text not null,
  razao_social text not null,
  nome_fantasia text not null default '',
  logradouro text not null default '',
  numero text not null default '',
  complemento text not null default '',
  bairro text not null default '',
  municipio text not null default '',
  uf text not null default '',
  cep text not null default '',
  email text not null default '',
  telefone text not null default '',
  particularidades text,
  created_at timestamptz not null default now(),
  constraint clientes_cnpj_not_empty check (length(btrim(cnpj)) > 0),
  constraint clientes_razao_social_not_empty check (length(btrim(razao_social)) > 0)
);

create index if not exists clientes_user_id_razao_social_idx
  on public.clientes (user_id, razao_social);

alter table public.clientes enable row level security;

drop policy if exists clientes_select_own on public.clientes;
create policy clientes_select_own on public.clientes
for select to anon, authenticated
using (user_id = public.current_user_id());

drop policy if exists clientes_insert_own on public.clientes;
create policy clientes_insert_own on public.clientes
for insert to anon, authenticated
with check (user_id = public.current_user_id());

drop policy if exists clientes_update_own on public.clientes;
create policy clientes_update_own on public.clientes
for update to anon, authenticated
using (user_id = public.current_user_id())
with check (user_id = public.current_user_id());

drop policy if exists clientes_delete_own on public.clientes;
create policy clientes_delete_own on public.clientes
for delete to anon, authenticated
using (user_id = public.current_user_id());

revoke all on table public.clientes from public;
grant select, insert, update, delete on table public.clientes to anon, authenticated;

notify pgrst, 'reload schema';
