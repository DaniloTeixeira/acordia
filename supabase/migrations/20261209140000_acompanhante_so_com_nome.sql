-- Confraternização: acompanhante só vale com nome preenchido. A função set_rsvp passa a descartar nomes em branco
-- (antes guardava um item vazio por acompanhante) e o total de acompanhantes é a quantidade de nomes.
-- Também limpa o que já estava salvo em branco. Pode rodar de novo sem problema.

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
  select coalesce(array_agg(nm), '{}') into clean from (
    select left(trim(n), 40) as nm from unnest(coalesce(names, '{}')) with ordinality as u(n, i)
    where trim(coalesce(n, '')) <> '' order by i limit cap) s;
  if not going_ then clean := '{}'; end if;
  insert into event_rsvp(event_id, email, going, extras, guest_names) values (eid, target, going_, coalesce(array_length(clean, 1), 0), clean)
    on conflict (event_id, email) do update set going = excluded.going, extras = excluded.extras, guest_names = excluded.guest_names, updated_at = now();
end $$;
grant execute on function public.set_rsvp(uuid, text, boolean, text[]) to authenticated;
revoke execute on function public.set_rsvp(uuid, text, boolean, text[]) from anon, public;

-- Respostas antigas com acompanhante em branco: ficam só os nomes preenchidos.
update public.event_rsvp r set
  guest_names = coalesce((select array_agg(n) from unnest(r.guest_names) n where trim(n) <> ''), '{}'),
  extras = coalesce((select count(*) from unnest(r.guest_names) n where trim(n) <> ''), 0)
where exists (select 1 from unnest(r.guest_names) n where trim(n) = '');
