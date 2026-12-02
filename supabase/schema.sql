-- InvestSolo — estrutura do banco no Supabase (rodar uma vez no SQL Editor).
-- Uma linha por lista do app (obras, clientes, contas, usuários...).
create table if not exists public.app_state (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

alter table public.app_state enable row level security;

-- Expõe a tabela para a API só para usuários logados (as regras abaixo filtram quem pode).
revoke all on public.app_state from anon;
grant select, insert, update, delete on public.app_state to authenticated;

-- Membro = usuário logado cujo e-mail está na lista de Usuários do app.
-- Enquanto a lista ainda não existe (primeiro acesso), o primeiro login pode gravar.
create or replace function public.is_membro()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and coalesce(
    (select case
              when jsonb_typeof(s.value) <> 'array' or jsonb_array_length(s.value) = 0 then true
              else exists (
                select 1 from jsonb_array_elements(s.value) u
                where lower(u->>'email') = lower(auth.jwt()->>'email')
              )
            end
       from public.app_state s where s.key = 'is_users'),
    true);
$$;

revoke all on function public.is_membro() from public;
grant execute on function public.is_membro() to authenticated;

drop policy if exists app_state_select on public.app_state;
drop policy if exists app_state_insert on public.app_state;
drop policy if exists app_state_update on public.app_state;
drop policy if exists app_state_delete on public.app_state;
create policy app_state_select on public.app_state for select to authenticated using (public.is_membro());
create policy app_state_insert on public.app_state for insert to authenticated with check (public.is_membro());
create policy app_state_update on public.app_state for update to authenticated using (public.is_membro()) with check (public.is_membro());
create policy app_state_delete on public.app_state for delete to authenticated using (public.is_membro());

-- Anexos (PDFs e fotos): bucket privado, só membros leem e gravam.
insert into storage.buckets (id, name, public) values ('anexos', 'anexos', false)
on conflict (id) do nothing;

drop policy if exists anexos_select on storage.objects;
drop policy if exists anexos_insert on storage.objects;
drop policy if exists anexos_update on storage.objects;
drop policy if exists anexos_delete on storage.objects;
create policy anexos_select on storage.objects for select to authenticated using (bucket_id = 'anexos' and public.is_membro());
create policy anexos_insert on storage.objects for insert to authenticated with check (bucket_id = 'anexos' and public.is_membro());
create policy anexos_update on storage.objects for update to authenticated using (bucket_id = 'anexos' and public.is_membro());
create policy anexos_delete on storage.objects for delete to authenticated using (bucket_id = 'anexos' and public.is_membro());
