-- Rateio: o líder passa a informar quanto cada pessoa pagou (pagamento parcial ou diferente do devido).
-- amount vazio = pagou o valor todo (como as linhas que já existem). Só acrescenta; pode rodar de novo sem problema.

alter table public.event_paid add column if not exists amount numeric(10,2) check (amount is null or (amount >= 0 and amount < 100000));
