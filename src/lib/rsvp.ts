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
