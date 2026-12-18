-- Confraternização: valor por pessoa para o rateio (no evento) e quem já pagou (event_paid, marcado pelo líder).
-- Só acrescenta; pode rodar de novo sem problema.

alter table public.group_events add column if not exists cost_per_person numeric(10,2) check (cost_per_person is null or (cost_per_person >= 0 and cost_per_person < 100000));

-- Existir a linha = a pessoa (e os acompanhantes dela) já pagou.
create table if not exists public.event_paid (
  event_id uuid not null references public.group_events(id) on delete cascade,
  email text not null,
  primary key (event_id, email)
);
alter table public.event_paid enable row level security;

drop policy if exists "paid: membros veem" on public.event_paid;
create policy "paid: membros veem" on public.event_paid for select using (is_member(event_group(event_id)));
-- Só o líder do grupo ou o admin do app marcam pago (nem "Todos podem editar" libera).
drop policy if exists "paid: admins mudam" on public.event_paid;
drop policy if exists "paid: lider muda" on public.event_paid;
create policy "paid: lider muda" on public.event_paid for all
  using (is_allowed() and (is_admin() or exists(select 1 from group_members m where m.group_id = event_group(event_id) and m.email = my_email() and m.is_admin and m.guest_until is null)))
  with check (is_allowed() and (is_admin() or exists(select 1 from group_members m where m.group_id = event_group(event_id) and m.email = my_email() and m.is_admin and m.guest_until is null)));
