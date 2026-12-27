// Lógica pura: sem DOM e sem Firebase. Todo dinheiro é inteiro, em centavos.

export const MAX_CENTS = 10_000_000_000; // R$ 100.000.000,00 (mesmo teto das regras)

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatCents = cents => brl.format(cents / 100);
/** Centésimos → texto de campo, sem símbolo nem milhar: 31240 → "312,40". */
export const toInput = hundredths => (hundredths / 100).toFixed(2).replace('.', ',');
export const formatPercent = bp => `${toInput(bp)}%`;

/** Quanto falta (ou passa) para a soma das partes fechar no total. */
export const remainingText = (sum, total, format) =>
  sum < total ? `Falta: ${format(total - sum)}.`
    : sum > total ? `Passou: ${format(sum - total)}.`
      : 'Fechou certinho.';

export const normalizeEmail = email => String(email ?? '').trim().toLowerCase();
export const isValidEmail = email => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

/** "1.234,56", "1234,5", "12.50" ou "1.234" → centavos; null se não der para entender. */
export function parseMoney(text) {
  const s = String(text ?? '').replace(/R\$|\s/g, '');
  const grouped = /^(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(s);
  const plain = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(s);
  const m = grouped ?? plain;
  if (!m) return null;
  const cents = Number(m[1].replaceAll('.', '')) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return cents <= MAX_CENTS ? cents : null;
}

/** "33,33" → 3333 (centésimos de ponto percentual); null se inválido. */
export function parsePercent(text) {
  const m = /^(\d{1,3})(?:[.,](\d{1,2}))?%?$/.exec(String(text ?? '').replace(/\s/g, ''));
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

/** Partes iguais; os centavos que sobram vão para os primeiros da lista. */
export function splitEqual(total, participants) {
  const base = Math.floor(total / participants.length);
  const rest = total - base * participants.length;
  return Object.fromEntries(participants.map((p, i) => [p, base + (i < rest ? 1 : 0)]));
}

const sum = values => values.reduce((a, b) => a + b, 0);

/** percents: {email: centésimos de %}. ok só se somar exatamente 100%. */
export function splitPercent(total, participants, percents) {
  const got = sum(participants.map(p => percents[p] ?? 0));
  if (got !== 10000) return { ok: false, sum: got };
  const shares = Object.fromEntries(
    participants.map(p => [p, Math.floor((total * (percents[p] ?? 0)) / 10000)]));
  let rest = total - sum(Object.values(shares));
  // Quem ficou com 0% nunca recebe centavo de sobra.
  for (const p of participants) if (rest > 0 && percents[p] > 0) { shares[p]++; rest--; }
  return { ok: true, sum: got, shares };
}

/** values: {email: centavos}. ok só se somar exatamente o total. */
export function splitExact(total, participants, values) {
  const shares = Object.fromEntries(participants.map(p => [p, values[p] ?? 0]));
  const got = sum(Object.values(shares));
  return got === total ? { ok: true, sum: got, shares } : { ok: false, sum: got };
}

export const sharesOf = e => e.sharesCents ?? splitEqual(e.amountCents, e.participants);

/**
 * Porcentagens de uma despesa já lançada. Só os centavos ficam gravados, então elas são
 * deduzidas: vale a versão mais redonda (inteira, 1 ou 2 casas) que dá as mesmas partes.
 * Em valores baixos pode não haver nenhuma; aí vem a mais próxima. Sempre soma 100%.
 */
export function percentsOf(e) {
  const shares = sharesOf(e);
  let percents;
  for (const step of [100, 10, 1]) {
    const units = 10000 / step;
    const parts = e.participants.map(p => {
      const exact = shares[p] * units;
      return { p, n: Math.floor(exact / e.amountCents), rest: exact % e.amountCents };
    });
    let missing = units - sum(parts.map(x => x.n));
    for (const x of [...parts].sort((a, b) => b.rest - a.rest)) if (missing > 0) { x.n++; missing--; }
    percents = Object.fromEntries(parts.map(x => [x.p, x.n * step]));
    const again = splitPercent(e.amountCents, e.participants, percents).shares;
    if (e.participants.every(p => again[p] === shares[p])) break;
  }
  return percents;
}

/**
 * splitPercent para uma despesa em edição. Se a divisão não foi mexida, devolve as partes
 * gravadas: corrigir só a descrição nunca pode mudar um centavo dos saldos.
 */
export function resplitPercent(e, total, participants, percents) {
  const old = percentsOf(e);
  const same = e.splitMode === 'percent' && total === e.amountCents
    && participants.length === e.participants.length
    && participants.every(p => percents[p] === old[p]);
  return same ? { ok: true, sum: 10000, shares: sharesOf(e) } : splitPercent(total, participants, percents);
}

/**
 * Saldo em centavos por e-mail (pagou − devia). Inclui quem já saiu do grupo
 * mas aparece em despesas antigas.
 */
export function balances(members, expenses) {
  const b = new Map(members.map(m => [m, 0]));
  const add = (who, cents) => b.set(who, (b.get(who) ?? 0) + cents);
  for (const e of expenses) {
    add(e.payer, e.amountCents);
    for (const [who, cents] of Object.entries(sharesOf(e))) add(who, -cents);
  }
  return b;
}

/** Guloso: maior devedor paga maior credor até zerar. Empates por e-mail. */
export function settlements(balanceMap) {
  const open = [...balanceMap].map(([who, cents]) => ({ who, cents }));
  const biggest = sign => open
    .filter(x => x.cents * sign > 0)
    .sort((a, b) => (b.cents - a.cents) * sign || (a.who < b.who ? -1 : 1))[0];
  const out = [];
  for (;;) {
    const debtor = biggest(-1), creditor = biggest(1);
    if (!debtor || !creditor) return out;
    const cents = Math.min(-debtor.cents, creditor.cents);
    debtor.cents += cents;
    creditor.cents -= cents;
    out.push({ from: debtor.who, to: creditor.who, cents });
  }
}

/** Nome curto (antes do @); usa o e-mail inteiro se dois nomes curtos coincidirem. */
export function shortName(email, everyone) {
  const short = email.split('@')[0];
  return everyone.some(o => o !== email && o.split('@')[0] === short) ? email : short;
}

/** Mais recente primeiro: data da despesa e, no mesmo dia, ordem de lançamento. */
export const sortExpenses = list =>
  [...list].sort((a, b) => b.date.localeCompare(a.date) || b.createdMs - a.createdMs);

/** Data local (não UTC: à noite no Brasil o UTC já virou o dia). */
export function todayISO(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
