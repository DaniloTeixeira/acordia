-- Confraternização, parte 2: prazo para confirmar e limite de acompanhantes por pessoa (no evento), nomes dos
-- acompanhantes (na resposta) e função set_rsvp, que também deixa o líder marcar por outra pessoa.
-- Só acrescenta; pode rodar de novo sem problema.

alter table public.group_events add column if not exists rsvp_until timestamptz;
alter table public.group_events add column if not exists max_extras int check (max_extras is null or max_extras between 0 and 20);
alter table public.event_rsvp add column if not exists guest_names text[] not null default '{}';

-- who vazio: a própria pessoa (membro, e só até o prazo). who preenchido: o líder marca por outro membro, sem prazo.
-- names: um item por acompanhante (pode ser vazio); quem não vai fica sem acompanhantes. extras = quantos nomes.
create or replace function public.set_rsvp(eid uuid, who text, going_ boolean, names text[]) returns void
language plpgsql security definer set search_path = public as $$
declare ev group_events; target text; clean text[]; cap int;
begin
  select * into ev from group_events where id = eid;
  if ev.id is null or ev.kind <> 'party' then raise exception 'acordia: not a party'; end if;
  if coalesce(trim(who), '') = '' then
    target := my_email();
    if not is_member(ev.group_id) then raise exception 'acordia: not member'; end if;
    if ev.rsvp_until is not null and now() > ev.rsvp_until and not is_group_admin(ev.group_id) then raise exception 'acordia: rsvp closed'; end if;
  else
    target := lower(trim(who));
    if not is_group_admin(ev.group_id) then raise exception 'acordia: not group admin'; end if;
    if not exists(select 1 from group_members where group_id = ev.group_id and email = target) then raise exception 'acordia: not member'; end if;
  end if;
  cap := least(coalesce(ev.max_extras, 20), 20);
  select coalesce(array_agg(left(trim(coalesce(n, '')), 40)), '{}') into clean from (select n from unnest(coalesce(names, '{}')) with ordinality as u(n, i) order by i limit cap) s;
  if not going_ then clean := '{}'; end if;
  insert into event_rsvp(event_id, email, going, extras, guest_names) values (eid, target, going_, coalesce(array_length(clean, 1), 0), clean)
    on conflict (event_id, email) do update set going = excluded.going, extras = excluded.extras, guest_names = excluded.guest_names, updated_at = now();
end $$;
grant execute on function public.set_rsvp(uuid, text, boolean, text[]) to authenticated;
revoke execute on function public.set_rsvp(uuid, text, boolean, text[]) from anon, public;

-- Líder apaga a resposta de alguém (volta a "sem resposta"): já cabe na política "rsvp: admins mudam" (delete).
