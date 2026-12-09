-- Confraternização: novo tipo de evento ('party') em que cada membro responde se vai e quantos acompanhantes
-- leva (tabela event_rsvp). Todos do grupo veem o total; cada um muda só a própria resposta (função set_my_rsvp);
-- quem edita o grupo também pode marcar por outra pessoa. Só acrescenta; pode rodar de novo sem problema.

alter table public.group_events drop constraint if exists group_events_kind_check;
alter table public.group_events add constraint group_events_kind_check check (kind in ('service', 'rehearsal', 'party'));

create table if not exists public.event_rsvp (
  event_id uuid not null references public.group_events(id) on delete cascade,
  email text not null,
  going boolean not null,
  extras int not null default 0 check (extras between 0 and 20),
  updated_at timestamptz not null default now(),
  primary key (event_id, email)
);
alter table public.event_rsvp enable row level security;

drop policy if exists "rsvp: membros veem" on public.event_rsvp;
create policy "rsvp: membros veem" on public.event_rsvp for select using (is_member(event_group(event_id)));
drop policy if exists "rsvp: admins mudam" on public.event_rsvp;
create policy "rsvp: admins mudam" on public.event_rsvp for all using (is_group_admin(event_group(event_id))) with check (is_group_admin(event_group(event_id)));

-- A própria pessoa diz se vai e quantos acompanhantes leva (quem não vai fica com 0).
create or replace function public.set_my_rsvp(eid uuid, going_ boolean, extras_ int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_member(event_group(eid)) then raise exception 'acordia: not member'; end if;
  if not exists(select 1 from group_events where id = eid and kind = 'party') then raise exception 'acordia: not a party'; end if;
  insert into event_rsvp(event_id, email, going, extras) values (eid, my_email(), going_, case when going_ then least(greatest(coalesce(extras_, 0), 0), 20) else 0 end)
    on conflict (event_id, email) do update set going = excluded.going, extras = excluded.extras, updated_at = now();
end $$;
grant execute on function public.set_my_rsvp(uuid, boolean, int) to authenticated;
revoke execute on function public.set_my_rsvp(uuid, boolean, int) from anon, public;
