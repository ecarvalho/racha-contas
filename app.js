import * as L from './logic.js';
import * as data from './data.js';

const $ = id => document.getElementById(id);
const LAST_GROUP = 'racha-contas:grupo';

let me = null;
let groups = [];
let group = null;       // grupo aberto
let expenses = null;    // null enquanto carrega
let expensesFailed = false;
let watchedId = null;   // grupo cujas despesas estão sendo ouvidas
let canCreate = false;  // está na lista de quem cria grupos
let stopGroups = () => {}, stopExpenses = () => {}, stopCanCreate = () => {};

// Rascunho do formulário de despesa: sobrevive a atualizações vindas de outras pessoas.
let unchecked = new Set();
let typed = { percent: {}, exact: {} };
// Despesa em edição: { expense, people }; null quando o formulário lança uma nova.
let editing = null;

/** Cria elemento. Textos entram como texto, nunca como HTML. */
function h(tag, props = {}, ...children) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children.filter(c => c != null));
  return el;
}

/* ---------- nomes ---------- */

const everyone = () => [...new Set([
  ...(group?.members ?? []),
  ...(expenses ?? []).flatMap(e => [e.payer, ...e.participants]),
])];
const plainName = (email, all = everyone()) => L.shortName(email, all);
const nameOf = (email, all) => (email === me ? 'Você' : plainName(email, all));

/* ---------- avisos, confirmação e gravação ---------- */

let toastTimer;
function toast(text) {
  clearTimeout(toastTimer);
  $('toast').textContent = text;
  toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 5000);
}

function ask(title, text, yes) {
  const d = $('confirm');
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  $('confirm-yes').textContent = yes;
  d.returnValue = 'no';
  d.showModal();
  return new Promise(done => d.addEventListener('close', () => done(d.returnValue === 'yes'), { once: true }));
}

function explain(err) {
  console.error(err);
  if (err?.code === 'permission-denied') return 'Você não tem acesso a este grupo ou os dados foram recusados.';
  if (err?.code === 'resource-exhausted') return 'O limite diário gratuito do Firebase acabou. Tente amanhã.';
  return 'Não deu certo. Confira a internet e tente de novo.';
}

/** Executa uma gravação com o botão travado. Devolve true se o servidor confirmou. */
async function run(button, action) {
  if (!navigator.onLine) { toast('Sem internet: nada foi gravado.'); return false; }
  const label = button.textContent;
  button.disabled = true;
  button.textContent = 'Salvando…';
  try {
    await action();
    return true;
  } catch (err) {
    toast(explain(err));
    return false;
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

function fieldError(errorId, message, field) {
  const form = $(errorId).closest('form');
  form.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  $(errorId).textContent = message;
  if (message && field) { field.setAttribute('aria-invalid', 'true'); field.focus(); }
}

/* ---------- grupos ---------- */

function openGroup(id) {
  const next = groups.find(g => g.id === id) ?? groups[0] ?? null;
  const changed = next?.id !== group?.id;
  group = next;
  if (changed) {
    expenses = null;
    expensesFailed = false;
    resetExpenseForm();
    fieldError('member-error', '');
    $('member-form').reset();
    if (group) localStorage.setItem(LAST_GROUP, group.id);
  }
  watchCurrent();
  render();
}

function watchCurrent() {
  // Grupo recém-criado só existe no servidor depois de confirmado; antes disso as
  // regras negariam a leitura das despesas.
  const id = group && !group.pending ? group.id : null;
  // Uma edição pendente (adicionar pessoa) não derruba a escuta que já existe.
  // Depois de uma falha, só o botão "Tentar de novo" ou trocar de grupo recomeça.
  if (expensesFailed || id === watchedId || (group && group.id === watchedId)) return;
  stopExpenses();
  stopExpenses = () => {};
  watchedId = id;
  if (!id) return;
  stopExpenses = data.watchExpenses(id, list => {
    expenses = L.sortExpenses(list);
    expensesFailed = false;
    if (editing && !currentVersion()) {
      resetExpenseForm();
      toast('A despesa que você estava editando foi excluída.');
    }
    render();
  }, err => {
    explain(err);
    expensesFailed = true;
    watchedId = null;
    render();
    // Acesso negado costuma ser grupo excluído: confere a lista de grupos no servidor.
    if (err.code === 'permission-denied') startGroups();
  });
}

function onGroups(list) {
  groups = list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  openGroup(group?.id ?? localStorage.getItem(LAST_GROUP));
}

/* ---------- desenho ---------- */

function render() {
  renderGroups();
  $('detail').hidden = !group;
  if (!group) return;
  renderBalances();
  renderMembers();
  renderExpenseForm();
  renderExpenses();
  $('delete-card').hidden = group.createdBy !== me;
}

function renderGroups() {
  $('group-form').hidden = !canCreate;
  $('groups').replaceChildren(...(groups.length ? groups.map(g => {
    const btn = h('button', { type: 'button', className: 'group' },
      h('strong', {}, g.name),
      h('div', { className: 'muted' },
        `${g.members.length} ${g.members.length === 1 ? 'pessoa' : 'pessoas'} · ${g.members.map(m => nameOf(m, g.members)).join(', ')}`));
    btn.setAttribute('aria-pressed', String(g.id === group?.id));
    btn.onclick = () => {
      openGroup(g.id);
      $('balances-card').scrollIntoView({ block: 'start' });
      $('balances-title').focus({ preventScroll: true });
    };
    return btn;
  }) : [h('p', { className: 'empty' }, `Você ainda não está em nenhum grupo. ${canCreate ? 'Crie um ou peça' : 'Peça'} pra alguém adicionar o seu e-mail.`)]));
}

/** Mensagem enquanto as despesas não chegaram; null se já dá para desenhar. */
function waiting() {
  if (expensesFailed) {
    const retry = h('button', { type: 'button', className: 'ghost' }, 'Tentar de novo');
    retry.onclick = () => { expensesFailed = false; watchCurrent(); render(); };
    return h('div', { className: 'empty' }, h('p', {}, 'Não deu pra carregar as despesas.'), retry);
  }
  return expenses ? null : h('p', { className: 'empty' }, 'Carregando…');
}

function renderBalances() {
  $('balances-title').textContent = `${group.name} — quem deve pra quem`;
  const wait = waiting();
  if (wait) return $('balances').replaceChildren(wait);

  const all = L.balances(group.members, expenses);
  const rows = [...all].filter(([who, cents]) => cents || group.members.includes(who)).map(([who, cents]) => {
    const status = cents > 0 ? 'tem a receber' : cents < 0 ? 'tem a pagar' : 'em dia';
    const left = group.members.includes(who) ? '' : ' · saiu do grupo';
    return h('div', { className: 'row' },
      h('div', {}, nameOf(who), h('div', { className: 'muted' }, `${who} · ${status}${left}`)),
      h('span', { className: `money ${cents > 0 ? 'pos' : cents < 0 ? 'neg' : ''}` }, L.formatCents(Math.abs(cents))));
  });
  const pays = L.settlements(all).map(s => {
    const btn = h('button', { type: 'button', className: 'settle' }, 'Acertar');
    btn.onclick = () => settle(btn, s);
    return h('div', { className: 'row' },
      h('div', {}, h('strong', {}, nameOf(s.from)), ' paga ', h('strong', {}, L.formatCents(s.cents)), ' pra ', h('strong', {}, nameOf(s.to))),
      btn);
  });
  $('balances').replaceChildren(...rows,
    ...(pays.length ? pays : [h('p', { className: 'empty' }, 'Tudo acertado 🎉')]));
}

function renderMembers() {
  $('members').replaceChildren(...group.members.map(m => {
    let action = h('span', { className: 'muted' }, 'você');
    if (m !== me) {
      action = h('button', { type: 'button', className: 'ghost danger', ariaLabel: `Remover ${m}` }, 'Remover');
      action.onclick = () => removeMember(action, m);
    }
    return h('div', { className: 'row' }, h('div', {}, nameOf(m), h('div', { className: 'muted' }, m)), action);
  }));
}

function renderExpenses() {
  const wait = waiting();
  if (wait) return $('expenses').replaceChildren(wait);
  if (!expenses.length) return $('expenses').replaceChildren(h('p', { className: 'empty' }, 'Nenhuma despesa ainda.'));
  const all = everyone();
  $('expenses').replaceChildren(...expenses.map(e => {
    const del = h('button', { type: 'button', className: 'ghost danger', ariaLabel: `Excluir ${e.desc}` }, 'Excluir');
    del.onclick = () => removeExpense(del, e);
    const edit = h('button', { type: 'button', className: 'ghost', ariaLabel: `Editar ${e.desc}` }, 'Editar');
    edit.onclick = () => editExpense(e);
    const shares = L.sharesOf(e);
    const date = e.date.split('-').reverse().join('/');
    return h('div', { className: 'row expense' },
      h('div', {}, h('strong', {}, e.desc),
        h('div', { className: 'muted' }, `${nameOf(e.payer, all)} pagou · ${date}${e.pending ? ' · enviando…' : ''}`),
        h('div', { className: 'muted' }, e.participants.map(p => `${nameOf(p, all)} ${L.formatCents(shares[p] ?? 0)}`).join(', '))),
      h('div', { className: 'money' }, L.formatCents(e.amountCents)),
      h('div', {}, edit, del));
  }));
}

/* ---------- formulário de despesa ---------- */

const mode = () => document.querySelector('[name=mode]:checked').value;
const formPeople = () => editing?.people ?? group.members;
const chosen = () => formPeople().filter(m => !unchecked.has(m));

function resetExpenseForm() {
  editing = null;
  $('expense-form').reset();
  $('date').value = L.todayISO();
  unchecked = new Set();
  typed = { percent: {}, exact: {} };
  $('payer').replaceChildren(); // volta ao padrão: quem está logado
  $('people').dataset.key = $('split-inputs').dataset.key = '';
  fieldError('expense-error', '');
}

/** Abre a despesa no mesmo formulário usado para lançar. */
function editExpense(e) {
  resetExpenseForm();
  // Participantes primeiro e na ordem gravada, para os centavos de sobra ficarem com as
  // mesmas pessoas. A lista não muda durante a edição: inclui quem já saiu do grupo e
  // ninguém que entre agora é marcado sem querer.
  editing = { expense: e, people: [...new Set([...e.participants, e.payer, ...group.members])] };
  unchecked = new Set(editing.people.filter(p => !e.participants.includes(p)));
  if (e.splitMode !== 'equal') {
    const values = e.splitMode === 'percent' ? L.percentsOf(e) : L.sharesOf(e);
    for (const p of e.participants) typed[e.splitMode][p] = L.toInput(values[p]);
  }
  $('desc').value = e.desc;
  $('amount').value = L.toInput(e.amountCents);
  $('date').value = e.date;
  document.querySelector(`[name=mode][value=${e.splitMode}]`).checked = true;
  renderExpenseForm();
  $('payer').value = e.payer;
  $('expense-card').scrollIntoView({ block: 'start' });
  $('expense-title').focus({ preventScroll: true });
}

/** A despesa em edição como está agora no grupo; undefined se alguém a excluiu. */
const currentVersion = () => expenses?.find(e => e.id === editing.expense.id);

const content = e => JSON.stringify([e.desc, e.amountCents, e.payer, e.date, e.splitMode,
  e.participants.map(p => [p, L.sharesOf(e)[p]])]);

/** Só refaz os controles quando a lista de pessoas ou o modo muda, para não perder o foco. */
function renderExpenseForm() {
  $('expense-title').textContent = editing ? 'Editar despesa' : 'Nova despesa';
  $('expense-cancel').hidden = !editing;
  const submit = $('expense-submit');
  if (!submit.disabled) submit.textContent = editing ? 'Salvar alterações' : 'Adicionar despesa'; // senão, "Salvando…"

  const people = formPeople();
  const key = JSON.stringify([group.id, people, people.map(m => nameOf(m))]);
  if ($('people').dataset.key !== key) {
    $('people').dataset.key = key;
    const payer = $('payer').value || me;
    $('payer').replaceChildren(...people.map(m => h('option', { value: m }, nameOf(m))));
    $('payer').value = people.includes(payer) ? payer : me;
    $('people').replaceChildren(...people.map(m => {
      const box = h('input', { type: 'checkbox', checked: !unchecked.has(m) });
      box.onchange = () => { box.checked ? unchecked.delete(m) : unchecked.add(m); renderSplit(); };
      return h('label', { className: 'chip' }, box, h('span', {}, nameOf(m)));
    }));
  }
  renderSplit();
}

function renderSplit() {
  const people = chosen(), m = mode();
  const key = JSON.stringify([group.id, people, people.map(p => nameOf(p)), m]);
  if ($('split-inputs').dataset.key !== key) {
    $('split-inputs').dataset.key = key;
    const hint = L.splitEqual(10000, people.length ? people : ['']);
    $('split-inputs').replaceChildren(...(m === 'equal' ? [] : people.flatMap((p, i) => {
      const input = h('input', {
        id: `share-${i}`, inputMode: 'decimal', autocomplete: 'off', value: typed[m][p] ?? '',
        placeholder: m === 'percent' ? L.toInput(hint[p]) : '0,00',
      });
      input.dataset.person = p;
      input.oninput = () => { typed[m][p] = input.value; renderHelp(); };
      return [h('label', { htmlFor: input.id }, `${nameOf(p)} — ${m === 'percent' ? 'porcentagem (%)' : 'valor (R$)'}`), input];
    })));
  }
  renderHelp();
}

/** Lê os campos por pessoa. Vazio vale zero; ilegível devolve o campo com problema. */
function readShares(m) {
  const values = {};
  for (const input of $('split-inputs').querySelectorAll('input')) {
    const v = input.value.trim() === '' ? 0 : (m === 'percent' ? L.parsePercent : L.parseMoney)(input.value);
    if (v === null) return { bad: input };
    values[input.dataset.person] = v;
  }
  return { values };
}

function renderHelp() {
  const people = chosen(), m = mode(), total = L.parseMoney($('amount').value);
  let text = '';
  if (!people.length) text = 'Escolha pelo menos uma pessoa.';
  else if (m === 'equal') {
    if (!total) text = `Dividido em ${people.length} ${people.length === 1 ? 'parte' : 'partes iguais'}.`;
    else {
      const [most, least] = [L.splitEqual(total, people)[people[0]], Math.floor(total / people.length)];
      text = most === least ? `${L.formatCents(least)} para cada pessoa.`
        : `${L.formatCents(least)} ou ${L.formatCents(most)} para cada pessoa (os centavos que sobram vão para as primeiras).`;
    }
  } else {
    const { values } = readShares(m);
    const sum = values && Object.values(values).reduce((a, b) => a + b, 0);
    if (!values) text = 'Confira os números digitados.';
    else if (m === 'percent') text = `Soma: ${L.formatPercent(sum)} de 100%. ${L.remainingText(sum, 10000, L.formatPercent)}`;
    else if (!total) text = `Soma: ${L.formatCents(sum)} de R$ 0,00.`; // sem o valor da despesa não há restante
    else text = `Soma: ${L.formatCents(sum)} de ${L.formatCents(total)}. ${L.remainingText(sum, total, L.formatCents)}`;
  }
  $('split-help').textContent = text;
}

/* ---------- ações ---------- */

$('group-form').onsubmit = async e => {
  e.preventDefault();
  const name = $('group-name').value.trim();
  if (!name) return fieldError('group-error', 'Dê um nome ao grupo.', $('group-name'));
  fieldError('group-error', '');
  let created;
  if (await run(e.submitter, async () => { created = await data.createGroup(name, me); })) {
    $('group-form').reset();
    openGroup(created.id);
    toast(`Grupo “${name}” criado.`);
  }
};

$('member-form').onsubmit = async e => {
  e.preventDefault();
  const email = L.normalizeEmail($('member-email').value);
  if (!L.isValidEmail(email)) return fieldError('member-error', 'Digite um e-mail válido, como pessoa@gmail.com.', $('member-email'));
  if (group.members.includes(email)) return fieldError('member-error', 'Essa pessoa já está no grupo.', $('member-email'));
  if (group.members.length >= 50) return fieldError('member-error', 'O grupo chegou ao limite de 50 pessoas.');
  fieldError('member-error', '');
  const { id } = group;
  if (await run(e.submitter, () => data.addMember(id, email))) {
    $('member-form').reset();
    toast(`${email} já pode ver o grupo.`);
  }
};

async function removeMember(button, email) {
  const { id, name } = group;
  const cents = expenses ? L.balances(group.members, expenses).get(email) : 0;
  const debt = cents ? ` Ainda há ${L.formatCents(Math.abs(cents))} ${cents > 0 ? 'a receber' : 'a pagar'}, e isso continua nos saldos.` : '';
  if (await ask(`Remover ${email}?`, `A pessoa deixa de ver “${name}”. As despesas antigas não mudam.${debt}`, 'Remover'))
    if (await run(button, () => data.removeMember(id, email))) toast(`${email} saiu do grupo.`);
}

$('delete-group').onclick = async e => {
  const button = e.currentTarget, { id, name } = group;
  if (!expenses) return toast('Espere as despesas carregarem e tente de novo.');
  const n = expenses.length;
  const lost = n === 0 ? 'O grupo não tem despesas.'
    : `${n === 1 ? 'A única despesa será apagada' : `As ${n} despesas serão apagadas`} junto.`;
  const debts = L.settlements(L.balances(group.members, expenses)).length ? ' Ainda há dívidas em aberto neste grupo.' : '';
  if (await ask(`Excluir “${name}”?`, `${lost}${debts} O grupo some para todos os membros e não dá pra desfazer.`, 'Excluir grupo'))
    if (await run(button, () => data.deleteGroup(id))) toast(`Grupo “${name}” excluído.`);
};

async function removeExpense(button, e) {
  const { id } = group;
  if (await ask('Excluir despesa?', `“${e.desc}”, de ${L.formatCents(e.amountCents)}, some para todo o grupo e os saldos são recalculados.`, 'Excluir'))
    if (await run(button, () => data.deleteExpense(id, e.id))) toast('Despesa excluída.');
}

async function settle(button, s) {
  const { id } = group;
  const ok = await run(button, () => data.addExpense(id, {
    // Sem "Você": a descrição é lida por todo o grupo.
    desc: `Acerto: ${plainName(s.from)} → ${plainName(s.to)}`.slice(0, 200),
    amountCents: s.cents, payer: s.from, participants: [s.to],
    sharesCents: { [s.to]: s.cents }, splitMode: 'equal', date: L.todayISO(),
  }, me));
  if (ok) toast('Acerto registrado.');
}

$('expense-form').onsubmit = async e => {
  e.preventDefault();
  const fail = (message, field) => fieldError('expense-error', message, field);
  const desc = $('desc').value.trim(), amountCents = L.parseMoney($('amount').value), date = $('date').value;
  const participants = chosen(), splitMode = mode();
  if (!desc) return fail('Escreva uma descrição.', $('desc'));
  if (!amountCents) return fail('Digite um valor maior que zero, como 312,40.', $('amount'));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('Escolha a data.', $('date'));
  if (!participants.length) return fail('Escolha pelo menos uma pessoa pra dividir.', $('people').querySelector('input'));

  let sharesCents;
  if (splitMode === 'equal') sharesCents = L.splitEqual(amountCents, participants);
  else {
    const { values, bad } = readShares(splitMode);
    if (bad) return fail('Confira este número. Use até duas casas decimais.', bad);
    const r = splitMode === 'exact' ? L.splitExact(amountCents, participants, values)
      : editing ? L.resplitPercent(editing.expense, amountCents, participants, values)
        : L.splitPercent(amountCents, participants, values);
    if (!r.ok) return fail(splitMode === 'percent'
      ? `As porcentagens somam ${L.formatPercent(r.sum)}. Precisa fechar em 100%.`
      : `Os valores somam ${L.formatCents(r.sum)}. Precisa fechar em ${L.formatCents(amountCents)}.`,
    $('split-inputs').querySelector('input'));
    sharesCents = r.shares;
  }
  fail('');
  const { id } = group, edited = editing;
  const expense = { desc, amountCents, payer: $('payer').value, participants, sharesCents, splitMode, date };
  if (edited && expenses && content(currentVersion()) !== content(edited.expense)
    && !await ask('Salvar por cima?', 'Outra pessoa mudou esta despesa enquanto você editava. As mudanças dela serão substituídas pelas suas.', 'Salvar as minhas')) return;
  // Enquanto a pergunta estava aberta, a despesa pode ter sido excluída.
  if (editing !== edited) return;
  const saved = await run($('expense-submit'), () => (edited
    ? data.updateExpense(id, edited.expense.id, expense)
    : data.addExpense(id, expense, me)));
  // Se a pessoa já abriu outra despesa ou outro grupo, o formulário novo fica como está.
  if (saved && group?.id === id && editing === edited) resetExpenseForm();
  if (group) renderExpenseForm();
  if (saved) toast(edited ? 'Despesa atualizada.' : 'Despesa adicionada.');
};
$('expense-cancel').onclick = () => { resetExpenseForm(); renderExpenseForm(); };
$('amount').oninput = renderHelp;
$('modes').onchange = renderSplit;

/* ---------- login ---------- */

$('login').onclick = async () => {
  $('login-error').textContent = '';
  try {
    await data.login();
  } catch (err) {
    if (err.code === 'auth/cancelled-popup-request') return; // segundo toque no botão
    console.error(err);
    const reason = {
      'auth/popup-closed-by-user': 'A janela do Google fechou antes de terminar o login. Tente de novo.',
      'auth/admin-restricted-operation': 'O cadastro de contas novas está desligado neste app.',
      'auth/user-disabled': 'Esta conta foi desativada neste app.',
      'auth/popup-blocked': 'O navegador bloqueou a janela do Google. Libere pop-ups para este site e tente de novo.',
      'auth/unauthorized-domain': 'Este endereço não está nos domínios autorizados do Firebase (veja o README).',
      'auth/operation-not-allowed': 'O login com Google não está ativado no Firebase (veja o README).',
      'auth/network-request-failed': 'Sem internet. Tente de novo quando conectar.',
    }[err.code] ?? 'Não deu pra entrar. Tente de novo.';
    $('login-error').textContent = `${reason} (${err.code ?? err.message})`;
  }
};
$('logout').onclick = async () => {
  localStorage.removeItem(LAST_GROUP);
  await data.logout();
};

function onUser(email) {
  stopGroups(); stopExpenses(); stopCanCreate();
  stopGroups = stopExpenses = stopCanCreate = () => {};
  canCreate = false;
  me = email; groups = []; group = null; expenses = null; watchedId = null;
  $('who').textContent = email ?? 'Divida as contas sem briga';
  $('logout').hidden = !email;
  $('login-card').hidden = !!email;
  $('home').hidden = true;
  $('loading').hidden = !email;
  $('loading-text').textContent = 'Carregando…';
  if ($('confirm').open) $('confirm').close('no');
  if (!email) return;
  stopCanCreate = data.watchCanCreate(email, yes => { canCreate = yes; renderGroups(); });
  startGroups();
}

function startGroups() {
  stopGroups();
  stopGroups = data.watchGroups(me, list => {
    $('loading').hidden = true;
    $('home').hidden = false;
    onGroups(list);
  }, err => {
    // Fica na tela: um aviso passageiro deixaria a página vazia, sem explicação.
    $('home').hidden = true;
    $('loading').hidden = false;
    $('loading-text').textContent = `Não deu pra carregar seus grupos. ${explain(err)} (${err.code})`;
  });
}

/* ---------- PWA ---------- */

const showOffline = () => { $('offline').hidden = navigator.onLine; };
addEventListener('online', showOffline);
addEventListener('offline', showOffline);
showOffline();

async function registerWorker() {
  const reg = await navigator.serviceWorker.register('sw.js');
  const offer = () => {
    // Sem controller é a primeira instalação, não uma atualização.
    if (!reg.waiting || !navigator.serviceWorker.controller) return;
    $('update').hidden = false;
    $('update-now').onclick = () => {
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
      reg.waiting.postMessage('ativar');
    };
  };
  offer();
  reg.addEventListener('updatefound', () => reg.installing.addEventListener('statechange', offer));
  // App instalado pode ficar dias aberto: procura versão nova ao voltar para ele.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
}
if ('serviceWorker' in navigator && !data.emulated) registerWorker().catch(console.error);

if (data.isConfigured) data.onUser(onUser);
else { $('loading').hidden = true; $('setup').hidden = false; }
