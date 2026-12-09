-- Link da localização do evento (ex.: Google Maps): a Agenda mostra o local como link. Só acrescenta; pode rodar de novo sem problema.
alter table public.group_events add column if not exists place_url text not null default '';
