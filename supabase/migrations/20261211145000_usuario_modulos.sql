create table if not exists public.usuario_modulos (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.profiles(id) on delete cascade,
  modulo_codigo text not null check (modulo_codigo in ('precificacao', 'dre_custos', 'diagnostico')),
  ativo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, modulo_codigo)
);

create index if not exists usuario_modulos_user_active_idx
  on public.usuario_modulos (user_id, ativo);

alter table public.usuario_modulos enable row level security;

drop policy if exists usuario_modulos_select_own on public.usuario_modulos;
create policy usuario_modulos_select_own on public.usuario_modulos
for select to anon, authenticated
using (
  user_id = public.current_user_id()
  or public.is_active_admin()
);

drop policy if exists usuario_modulos_admin_insert on public.usuario_modulos;
create policy usuario_modulos_admin_insert on public.usuario_modulos
for insert to anon, authenticated
with check (public.is_active_admin());

drop policy if exists usuario_modulos_admin_update on public.usuario_modulos;
create policy usuario_modulos_admin_update on public.usuario_modulos
for update to anon, authenticated
using (public.is_active_admin())
with check (public.is_active_admin());

drop policy if exists usuario_modulos_admin_delete on public.usuario_modulos;
create policy usuario_modulos_admin_delete on public.usuario_modulos
for delete to anon, authenticated
using (public.is_active_admin());

create table if not exists public.solicitacoes_modulos (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.profiles(id) on delete cascade,
  modulo_codigo text not null check (modulo_codigo in ('precificacao', 'dre_custos', 'diagnostico')),
  mensagem text not null default '' check (length(mensagem) <= 500),
  status text not null default 'pendente' check (status in ('pendente', 'aprovada', 'recusada')),
  created_at timestamptz not null default now()
);

create unique index if not exists solicitacoes_modulos_pending_user_module_idx
  on public.solicitacoes_modulos (user_id, modulo_codigo)
  where status = 'pendente';
create index if not exists solicitacoes_modulos_created_idx
  on public.solicitacoes_modulos (created_at desc);

alter table public.solicitacoes_modulos enable row level security;

drop policy if exists solicitacoes_modulos_select_own on public.solicitacoes_modulos;
create policy solicitacoes_modulos_select_own on public.solicitacoes_modulos
for select to anon, authenticated
using (
  user_id = public.current_user_id()
  or public.is_active_admin()
);

drop policy if exists solicitacoes_modulos_insert_own on public.solicitacoes_modulos;
create policy solicitacoes_modulos_insert_own on public.solicitacoes_modulos
for insert to anon, authenticated
with check (
  user_id = public.current_user_id()
  and exists (
    select 1
    from public.profiles
    where id = public.current_user_id()
      and active
  )
);

drop policy if exists solicitacoes_modulos_admin_update on public.solicitacoes_modulos;
create policy solicitacoes_modulos_admin_update on public.solicitacoes_modulos
for update to anon, authenticated
using (public.is_active_admin())
with check (public.is_active_admin());

drop policy if exists solicitacoes_modulos_admin_delete on public.solicitacoes_modulos;
create policy solicitacoes_modulos_admin_delete on public.solicitacoes_modulos
for delete to anon, authenticated
using (public.is_active_admin());

revoke all on table public.usuario_modulos, public.solicitacoes_modulos from public;
grant select, insert, update, delete on table public.usuario_modulos, public.solicitacoes_modulos
  to anon, authenticated;

insert into public.usuario_modulos (user_id, modulo_codigo, ativo)
select id, 'precificacao', true
from public.profiles
where active
  and (role = 'admin' or cardinality(permissions) > 0)
on conflict (user_id, modulo_codigo) do nothing;

notify pgrst, 'reload schema';
