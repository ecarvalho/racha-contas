import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';

const [A, B, C, D] = ['ana@x.com', 'bia@x.com', 'caio@x.com', 'davi@x.com'];
const total = o => Object.values(o).reduce((a, b) => a + b, 0);
const exp = (payer, amountCents, sharesCents) =>
  ({ payer, amountCents, sharesCents, participants: Object.keys(sharesCents) });
/** Aplica os pagamentos sugeridos como despesas de acerto. */
const settle = list => list.map(s => exp(s.from, s.cents, { [s.to]: s.cents }));

test('valores em reais: vírgula, ponto e milhar', () => {
  const cases = { '1.234,56': 123456, '1234,5': 123450, '12.50': 1250, '1.234': 123400,
    '0,01': 1, 'R$ 10': 1000, '312,40': 31240, '1.234.567,89': 123456789 };
  for (const [k, v] of Object.entries(cases)) assert.equal(L.parseMoney(k), v, k);
  for (const k of ['', 'abc', '-5', '1,234', '1.23,4', '12.3456', '1e3', ',5', '999999999999'])
    assert.equal(L.parseMoney(k), null, k);
});

test('porcentagem digitada', () => {
  assert.equal(L.parsePercent('33,33'), 3333);
  assert.equal(L.parsePercent('33.3%'), 3330);
  assert.equal(L.parsePercent('100'), 10000);
  assert.equal(L.parsePercent('33,333'), null);
  assert.equal(L.parsePercent('-1'), null);
});

test('formatação pt-BR', () => {
  assert.equal(L.formatCents(123456).replace(/\s/g, ' '), 'R$ 1.234,56');
});

test('divisão igual: centavos restantes para os primeiros', () => {
  assert.deepEqual(L.splitEqual(10000, [A, B, C]), { [A]: 3334, [B]: 3333, [C]: 3333 });
  assert.deepEqual(L.splitEqual(2, [A, B, C]), { [A]: 1, [B]: 1, [C]: 0 });
});

test('divisão igual e por % sempre somam o total', () => {
  for (let cents = 1; cents < 3000; cents++) {
    assert.equal(total(L.splitEqual(cents, [A, B, C, D])), cents);
    const r = L.splitPercent(cents, [A, B, C, D], { [A]: 3333, [B]: 3333, [C]: 3334, [D]: 0 });
    assert.equal(total(r.shares), cents);
    assert.equal(r.shares[D], 0);
  }
});

test('porcentagem: precisa fechar em 100% e informa a soma', () => {
  assert.deepEqual(L.splitPercent(10000, [A, B], { [A]: 7000, [B]: 3000 }).shares, { [A]: 7000, [B]: 3000 });
  assert.deepEqual(L.splitPercent(10000, [A, B, C], { [A]: 3333, [B]: 3333, [C]: 3333 }), { ok: false, sum: 9999 });
  assert.deepEqual(L.splitPercent(10000, [A, B], { [A]: 7000, [B]: 4000 }), { ok: false, sum: 11000 });
});

test('valor exato: precisa fechar no total', () => {
  assert.deepEqual(L.splitExact(1000, [A, B], { [A]: 999, [B]: 1 }).shares, { [A]: 999, [B]: 1 });
  assert.deepEqual(L.splitExact(1000, [A, B], { [A]: 999 }), { ok: false, sum: 999 });
});

test('restante para fechar a divisão', () => {
  assert.equal(L.remainingText(7000, 10000, L.formatPercent), 'Falta: 30,00%.');
  assert.equal(L.remainingText(9999, 10000, L.formatPercent), 'Falta: 0,01%.');
  assert.equal(L.remainingText(11000, 10000, L.formatPercent), 'Passou: 10,00%.');
  assert.equal(L.remainingText(2500, 10000, L.formatCents), `Falta: ${L.formatCents(7500)}.`);
  assert.equal(L.remainingText(10000, 10000, L.formatCents), 'Fechou certinho.');
});

test('saldos do exemplo do protótipo, somando zero', () => {
  const b = L.balances([A, B, C], [
    exp(A, 31240, L.splitEqual(31240, [A, B, C])),
    exp(B, 11990, L.splitEqual(11990, [A, B, C]))]);
  assert.deepEqual([...b.values()], [16829, -2420, -14409]);
});

test('sharesCents null é derivado como divisão igual', () => {
  const b = L.balances([A, B], [{ payer: A, amountCents: 101, participants: [A, B], sharesCents: null }]);
  assert.deepEqual([b.get(A), b.get(B)], [50, -50]);
});

test('acerto zera os saldos', () => {
  const list = [exp(A, 9000, { [A]: 3000, [B]: 3000, [C]: 3000 })];
  const s = L.settlements(L.balances([A, B, C], list));
  assert.deepEqual(s, [{ from: B, to: A, cents: 3000 }, { from: C, to: A, cents: 3000 }]);
  // só um acerto: resta o outro
  const partial = L.settlements(L.balances([A, B, C], [...list, ...settle(s.slice(0, 1))]));
  assert.deepEqual(partial, [{ from: C, to: A, cents: 3000 }]);
  const after = L.balances([A, B, C], [...list, ...settle(s)]);
  assert.ok([...after.values()].every(v => v === 0));
  assert.deepEqual(L.settlements(after), []);
});

test('simplificação elimina cadeia: A deve a B, B deve a C → A paga C', () => {
  const s = L.settlements(L.balances([A, B, C], [exp(B, 1000, { [A]: 1000 }), exp(C, 1000, { [B]: 1000 })]));
  assert.deepEqual(s, [{ from: A, to: C, cents: 1000 }]);
});

test('simplificação: no máximo n−1 pagamentos e sempre zera (aleatório com semente)', () => {
  let seed = 7;
  const rnd = n => (seed = (seed * 48271) % 2147483647) % n;
  const people = [A, B, C, D, 'eva@x.com'];
  for (let i = 0; i < 500; i++) {
    const list = Array.from({ length: 6 }, () => {
      const cents = 1 + rnd(99999);
      return exp(people[rnd(5)], cents, L.splitEqual(cents, people.slice(0, 1 + rnd(5))));
    });
    const s = L.settlements(L.balances(people, list));
    assert.ok(s.length <= 4);
    assert.ok(s.every(x => x.cents > 0 && x.from !== x.to));
    assert.ok([...L.balances(people, [...list, ...settle(s)]).values()].every(v => v === 0));
  }
});

test('remover membro não muda o saldo histórico', () => {
  const list = [exp(A, 9000, { [A]: 3000, [B]: 3000, [C]: 3000 })];
  const before = L.balances([A, B, C], list), after = L.balances([A, B], list);
  for (const p of [A, B, C]) assert.equal(after.get(p), before.get(p));
  assert.ok(L.settlements(after).some(s => s.from === C));
});

test('texto de campo volta ao mesmo valor', () => {
  assert.equal(L.toInput(123456), '1234,56');
  for (const cents of [1, 10, 31240, L.MAX_CENTS]) assert.equal(L.parseMoney(L.toInput(cents)), cents);
});

test('editar despesa refaz os saldos com o valor, o pagador e a divisão novos', () => {
  const other = exp(B, 3000, L.splitEqual(3000, [A, B, C]));
  const old = { ...exp(A, 9000, L.splitEqual(9000, [A, B, C])), id: 'e1' };
  const edited = { ...old, payer: B, amountCents: 5000, participants: [A, B], sharesCents: L.splitExact(5000, [A, B], { [A]: 4000, [B]: 1000 }).shares };
  assert.deepEqual([...L.balances([A, B, C], [old, other]).values()], [5000, -1000, -4000]);
  assert.deepEqual([...L.balances([A, B, C], [edited, other]).values()], [-5000, 6000, -1000]);
});

test('porcentagens deduzidas: a versão mais redonda que dá as mesmas partes', () => {
  const back = (cents, percents) => {
    const participants = Object.keys(percents);
    return L.percentsOf({ amountCents: cents, participants, sharesCents: L.splitPercent(cents, participants, percents).shares });
  };
  assert.deepEqual(back(1001, { [A]: 7000, [B]: 3000 }), { [A]: 7000, [B]: 3000 });
  assert.deepEqual(back(31240, { [A]: 3333, [B]: 3333, [C]: 3334 }), { [A]: 3333, [B]: 3333, [C]: 3334 });
  assert.deepEqual(back(31240, { [A]: 10000, [B]: 0 }), { [A]: 10000, [B]: 0 });
});

test('editar sem mexer na divisão por % não muda nenhum centavo', () => {
  const participants = [A, B, C, D];
  for (let cents = 1; cents < 3000; cents++) {
    const e = { amountCents: cents, participants, splitMode: 'percent',
      sharesCents: L.splitPercent(cents, participants, { [A]: 1234, [B]: 3333, [C]: 5433, [D]: 0 }).shares };
    const percents = L.percentsOf(e);
    assert.equal(total(percents), 10000);
    assert.equal(percents[D], 0);
    assert.deepEqual(L.resplitPercent(e, cents, participants, percents).shares, e.sharesCents);
  }
});

test('editar mexendo na divisão por % recalcula e continua exigindo 100%', () => {
  const e = { amountCents: 1000, participants: [A, B], splitMode: 'percent', sharesCents: { [A]: 700, [B]: 300 } };
  assert.deepEqual(L.resplitPercent(e, 2000, [A, B], { [A]: 7000, [B]: 3000 }).shares, { [A]: 1400, [B]: 600 });
  assert.deepEqual(L.resplitPercent(e, 1000, [A, B], { [A]: 5000, [B]: 5000 }).shares, { [A]: 500, [B]: 500 });
  assert.deepEqual(L.resplitPercent(e, 1000, [A], { [A]: 7000 }), { ok: false, sum: 7000 });
  // era divisão igual e virou porcentagem
  assert.deepEqual(L.resplitPercent({ ...e, splitMode: 'equal' }, 1000, [A, B], { [A]: 7000, [B]: 3000 }).shares, { [A]: 700, [B]: 300 });
});

test('e-mail: normaliza e valida', () => {
  assert.equal(L.normalizeEmail('  Ana@Gmail.COM '), 'ana@gmail.com');
  for (const e of ['ana', 'ana@', 'a b@x.com', 'ana@x', 'a@b@c.com']) assert.equal(L.isValidEmail(e), false, e);
  assert.ok(L.isValidEmail('ana.b+c@x.com.br'));
});

test('nome curto não confunde e-mails com o mesmo começo', () => {
  assert.equal(L.shortName(A, [A, B]), 'ana');
  assert.equal(L.shortName(A, [A, 'ana@y.com']), A);
});

test('lista: data mais recente e depois ordem de lançamento', () => {
  const s = L.sortExpenses([{ date: '2026-01-01', createdMs: 9 }, { date: '2026-01-02', createdMs: 1 }, { date: '2026-01-02', createdMs: 2 }]);
  assert.deepEqual(s.map(e => e.createdMs), [2, 1, 9]);
});

test('hoje usa a data local', () => {
  assert.equal(L.todayISO(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});
