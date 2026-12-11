-- Confraternização: o líder escolhe quem é convidado. Por padrão todo membro ativo é; quem o líder tira fica em
-- event_skip (lista de dispensados) e deixa de contar nas respostas e no "Sem resposta". Só acrescenta; pode rodar de novo sem problema.

create table if not exists public.event_skip (
  event_id uuid not null references public.group_events(id) on delete cascade,
  email text not null,
  primary key (event_id, email)
);
alter table public.event_skip enable row level security;

drop policy if exists "skip: membros veem" on public.event_skip;
create policy "skip: membros veem" on public.event_skip for select using (is_member(event_group(event_id)));
drop policy if exists "skip: admins mudam" on public.event_skip;
create policy "skip: admins mudam" on public.event_skip for all using (is_group_admin(event_group(event_id))) with check (is_group_admin(event_group(event_id)));
