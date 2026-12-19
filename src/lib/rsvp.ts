// Confirmação da confraternização: cada membro diz se vai e quantos acompanhantes leva (família, amigos de fora do
// grupo). Regras puras, sem rede nem tela (testadas em tests/rsvp.test.ts).
// names: um item por acompanhante (vazio quando a pessoa não disse o nome); extras é quantos são.
export interface RsvpRow { event_id: string; email: string; going: boolean; extras: number; names?: string[] }
export const EXTRAS_MAX = 20;
// Quem o líder tirou da lista de convidados de um evento (por padrão todo membro ativo é convidado).
export interface SkipRow { event_id: string; email: string }
export const invitedOf = (members: string[], skips: SkipRow[], eventId: string) => members.filter(m => !skips.some(s => s.event_id === eventId && s.email === m));

// Acompanhantes válidos: inteiro de 0 a EXTRAS_MAX (qualquer outra coisa vira 0).
export const cleanExtras = (n: unknown) => { const v = Math.floor(Number(n)); return Number.isFinite(v) ? Math.min(Math.max(v, 0), EXTRAS_MAX) : 0; };

// Prazo de confirmação encerrado? (sem prazo: nunca encerra)
export const rsvpClosed = (e: {rsvp_until?: string | null}, now = Date.now()) => !!e.rsvp_until && new Date(e.rsvp_until).getTime() < now;
// Fim do dia escolhido (AAAA-MM-DD) como prazo, no horário de quem criou o evento.
export const deadlineOf = (day: string) => day ? new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10), 23, 59, 59).toISOString() : null;
// Limite de acompanhantes do evento (sem limite: o teto geral).
export const extrasCap = (e: {max_extras?: number | null}) => e.max_extras == null ? EXTRAS_MAX : Math.min(Math.max(e.max_extras, 0), EXTRAS_MAX);
// Lista de acompanhantes de uma resposta com exatamente "extras" itens (completa com vazios ou corta).
export const namesOf = (r?: Pick<RsvpRow, "extras" | "names">) => Array.from({length: r?.extras || 0}, (_, i) => r?.names?.[i] || "");

// Acompanhantes só valem com nome: tira os em branco (e espaços), corta em 40 letras e no teto de 20.
export const cleanNames = (names: string[]) => names.map(n => n.trim().slice(0, 40)).filter(Boolean).slice(0, EXTRAS_MAX);

// Totais do evento. Quem não vai nunca soma acompanhantes. waiting: membros (ativos) que ainda não responderam.
export function rsvpTotals(rows: RsvpRow[], eventId: string, members: string[]){
  const mine = rows.filter(r => r.event_id === eventId && members.includes(r.email));
  const yes = mine.filter(r => r.going), extras = yes.reduce((s, r) => s + cleanExtras(r.extras), 0);
  const answered = new Set(mine.map(r => r.email));
  return {going: yes.length, no: mine.length - yes.length, extras, total: yes.length + extras, waiting: members.filter(m => !answered.has(m))};
}

// Rateio: valor por pessoa do evento. Quem vai paga por si e por cada acompanhante; o líder marca quem já pagou.
// amount vazio = pagou o valor todo; com número, é quanto o líder anotou (parcial ou a mais).
export interface PaidRow { event_id: string; email: string; amount?: number | null }
// Texto digitado ("45", "45,50", "R$ 45.5") vira número com 2 casas; vazio ou inválido vira null (sem rateio).
export function parseCost(v: string){
  const s = v.replace(/[^\d,.]/g, "").replace(/\.(?=.*[.,])/g, "").replace(",", "."), n = Math.round(parseFloat(s) * 100) / 100;
  return Number.isFinite(n) && n > 0 && n < 100000 ? n : null;
}
// Quanto esta resposta deve (quem não vai não deve nada).
export const owedBy = (cost: number | null | undefined, r?: Pick<RsvpRow, "going" | "extras">) => cost && r?.going ? Math.round(cost * (1 + cleanExtras(r.extras)) * 100) / 100 : 0;
// Quanto esta pessoa já pagou: sem registro é 0; registro sem valor é o devido inteiro.
export const paidOf = (cost: number | null | undefined, r: Pick<RsvpRow, "going" | "extras"> | undefined, row?: Pick<PaidRow, "amount">) => row ? (row.amount ?? owedBy(cost, r)) : 0;
// Situação do pagamento de uma pessoa: tudo pago, parcial ou nada.
export const payState = (owed: number, paid: number) => paid <= 0 ? "none" as const : paid >= owed ? "full" as const : "part" as const;
// Totais do rateio entre quem vai: previsto, já recebido e quem ainda não pagou tudo.
export function costTotals(rows: RsvpRow[], paid: PaidRow[], cost: number | null | undefined, eventId: string, members: string[]){
  const going = rows.filter(r => r.event_id === eventId && r.going && members.includes(r.email));
  const got = (r: RsvpRow) => paidOf(cost, r, paid.find(p => p.event_id === eventId && p.email === r.email));
  const full = (r: RsvpRow) => payState(owedBy(cost, r), got(r)) === "full";
  return {total: Math.round(going.reduce((s, r) => s + owedBy(cost, r), 0) * 100) / 100, received: Math.round(going.reduce((s, r) => s + got(r), 0) * 100) / 100,
    open: going.filter(r => !full(r)).map(r => r.email), paidN: going.filter(full).length};
}
// Valor em reais no idioma de quem olha.
export const money = (n: number, loc = "pt-BR") => new Intl.NumberFormat(loc, {style: "currency", currency: "BRL"}).format(n);
