// Confraternização: totais de quem vai e dos acompanhantes.
import { test } from "vitest";
import assert from "node:assert/strict";
import { rsvpTotals, cleanExtras, rsvpClosed, deadlineOf, extrasCap, namesOf, cleanNames, parseCost, owedBy, costTotals, payState, type RsvpRow } from "../src/lib/rsvp";

const row = (email: string, going: boolean, extras: number, event_id = "e1"): RsvpRow => ({event_id, email, going, extras});

test("soma quem vai e os acompanhantes; quem não vai não leva ninguém", () => {
  const rows = [row("a@x.com", true, 2), row("b@x.com", true, 0), row("c@x.com", false, 5), row("d@x.com", true, 1, "outro")];
  const t = rsvpTotals(rows, "e1", ["a@x.com", "b@x.com", "c@x.com", "e@x.com"]);
  assert.deepEqual({going: t.going, no: t.no, extras: t.extras, total: t.total}, {going: 2, no: 1, extras: 2, total: 4});
  assert.deepEqual(t.waiting, ["e@x.com"]);
});

test("resposta de quem saiu do grupo não entra na conta", () => {
  const t = rsvpTotals([row("a@x.com", true, 3)], "e1", ["b@x.com"]);
  assert.equal(t.total, 0);
  assert.deepEqual(t.waiting, ["b@x.com"]);
});

test("acompanhantes ficam entre 0 e 20", () => {
  assert.equal(cleanExtras(-3), 0);
  assert.equal(cleanExtras(2.7), 2);
  assert.equal(cleanExtras(99), 20);
  assert.equal(cleanExtras("abc"), 0);
});

test("prazo: sem prazo nunca encerra; com prazo encerra depois do fim do dia", () => {
  assert.equal(rsvpClosed({}), false);
  assert.equal(rsvpClosed({rsvp_until: null}), false);
  const until = deadlineOf("2026-12-18")!;
  assert.equal(rsvpClosed({rsvp_until: until}, new Date(2026, 11, 18, 23, 0).getTime()), false);
  assert.equal(rsvpClosed({rsvp_until: until}, new Date(2026, 11, 19, 0, 1).getTime()), true);
  assert.equal(deadlineOf(""), null);
});

test("limite de acompanhantes: sem limite vale o teto de 20", () => {
  assert.equal(extrasCap({}), 20);
  assert.equal(extrasCap({max_extras: 3}), 3);
  assert.equal(extrasCap({max_extras: 0}), 0);
  assert.equal(extrasCap({max_extras: 99}), 20);
});

test("lista de nomes sempre tem um item por acompanhante", () => {
  assert.deepEqual(namesOf(undefined), []);
  assert.deepEqual(namesOf({extras: 3, names: ["Ana"]}), ["Ana", "", ""]);
  assert.deepEqual(namesOf({extras: 1, names: ["Ana", "Bia"]}), ["Ana"]);
});

test("acompanhante sem nome não é salvo", () => {
  assert.deepEqual(cleanNames(["Ana", "", "  ", " Bia "]), ["Ana", "Bia"]);
  assert.deepEqual(cleanNames(["x".repeat(60)]), ["x".repeat(40)]);
  assert.equal(cleanNames(Array.from({length: 30}, (_, i) => "n" + i)).length, 20);
});

test("convidados: por padrão todos; quem o líder tirou sai, só deste evento", async () => {
  const { invitedOf } = await import("../src/lib/rsvp");
  const skips = [{event_id: "e1", email: "b@x.com"}, {event_id: "e2", email: "a@x.com"}];
  assert.deepEqual(invitedOf(["a@x.com", "b@x.com"], skips, "e1"), ["a@x.com"]);
  assert.deepEqual(invitedOf(["a@x.com", "b@x.com"], [], "e1"), ["a@x.com", "b@x.com"]);
});

test("valor do rateio aceita vírgula, ponto e R$; inválido vira null", () => {
  assert.equal(parseCost("45"), 45); assert.equal(parseCost("45,5"), 45.5); assert.equal(parseCost("R$ 1.250,00"), 1250);
  assert.equal(parseCost(""), null); assert.equal(parseCost("0"), null);
});

test("rateio: cada um paga por si e pelos acompanhantes; mostra recebido e quem falta", () => {
  const rows = [row("a@x.com", true, 2), row("b@x.com", true, 0), row("c@x.com", false, 3)];
  assert.equal(owedBy(30, rows[0]), 90); assert.equal(owedBy(30, rows[2]), 0); assert.equal(owedBy(null, rows[0]), 0);
  const c = costTotals(rows, [{event_id: "e1", email: "a@x.com"}], 30, "e1", ["a@x.com", "b@x.com", "c@x.com"]);
  assert.deepEqual({total: c.total, received: c.received, open: c.open, paidN: c.paidN}, {total: 120, received: 90, open: ["b@x.com"], paidN: 1});
});

test("rateio: valor pago informado (parcial) conta no recebido e a pessoa segue em aberto", () => {
  const rows = [row("a@x.com", true, 2), row("b@x.com", true, 0)];
  const c = costTotals(rows, [{event_id: "e1", email: "a@x.com", amount: 50}, {event_id: "e1", email: "b@x.com", amount: null}], 30, "e1", ["a@x.com", "b@x.com"]);
  assert.deepEqual({received: c.received, open: c.open, paidN: c.paidN}, {received: 80, open: ["a@x.com"], paidN: 1});
  assert.equal(payState(90, 0), "none"); assert.equal(payState(90, 50), "part"); assert.equal(payState(90, 90), "full");
});
