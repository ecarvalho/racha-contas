// Roda contra o emulador do Firestore: npm run test:rules (ver README).
import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, addDoc, query, where, orderBy,
  serverTimestamp, arrayUnion, arrayRemove, deleteField, writeBatch,
} from 'firebase/firestore';

const [ANA, BIA, EVA] = ['ana@gmail.com', 'bia@gmail.com', 'eva@gmail.com'];
let env;
const as = (email, verified = true) =>
  env.authenticatedContext(email, { email, email_verified: verified }).firestore();
const groupData = extra => ({ name: 'Apê', members: [ANA, BIA], createdBy: ANA, createdAt: serverTimestamp(), ...extra });
const expenseData = extra => ({
  desc: 'Mercado', amountCents: 1000, payer: ANA, participants: [ANA, BIA],
  sharesCents: { [ANA]: 500, [BIA]: 500 }, splitMode: 'equal', date: '2026-01-02',
  createdBy: ANA, createdAt: serverTimestamp(), ...extra,
});
const g = db => doc(db, 'groups/g1');
const exps = db => collection(db, 'groups/g1/expenses');
const mine = (db, email) => query(collection(db, 'groups'), where('members', 'array-contains', email));

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-racha-contas', firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
after(() => env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async c => {
    await setDoc(doc(c.firestore(), 'criadores', ANA), { nome: 'Ana' });
    await setDoc(g(c.firestore()), groupData());
    await setDoc(doc(c.firestore(), 'groups/g1/expenses/e1'), expenseData());
  });
});

test('sem login: nada', async () => {
  const db = env.unauthenticatedContext().firestore();
  await assertFails(getDoc(g(db)));
  await assertFails(getDocs(exps(db)));
  await assertFails(getDocs(collection(db, 'groups')));
  await assertFails(addDoc(collection(db, 'groups'), groupData()));
  await assertFails(addDoc(exps(db), expenseData()));
});

test('e-mail não verificado: nada', async () => {
  await assertFails(getDoc(g(as(ANA, false))));
  await assertFails(addDoc(exps(as(ANA, false)), expenseData()));
});

test('membro lê grupo, despesas e a consulta dos seus grupos', async () => {
  const db = as(BIA);
  await assertSucceeds(getDoc(g(db)));
  await assertSucceeds(getDocs(query(exps(db), orderBy('date', 'desc'))));
  const snap = await assertSucceeds(getDocs(mine(db, BIA)));
  if (snap.size !== 1) throw new Error('esperava 1 grupo');
});

test('e-mail do login com maiúsculas é a mesma pessoa', async () => {
  await assertSucceeds(getDoc(g(as('Ana@Gmail.com'))));
  await assertSucceeds(getDocs(mine(as('Ana@Gmail.com'), ANA)));
});

test('quem é de fora não acessa nada, mesmo sabendo o ID', async () => {
  const db = as(EVA);
  await assertFails(getDoc(g(db)));
  await assertFails(getDocs(exps(db)));
  await assertFails(getDoc(doc(db, 'groups/g1/expenses/e1')));
  await assertFails(addDoc(exps(db), expenseData({ createdBy: EVA })));
  await assertFails(deleteDoc(doc(db, 'groups/g1/expenses/e1')));
  await assertFails(updateDoc(g(db), { members: arrayUnion(EVA) }));
  await assertFails(getDocs(collection(db, 'groups')));
  await assertFails(getDocs(mine(db, ANA)));
});

test('criar grupo exige estar nele e dados válidos', async () => {
  const col = collection(as(ANA), 'groups');
  await assertSucceeds(addDoc(col, groupData({ members: [ANA] })));
  await assertFails(addDoc(col, groupData({ members: [BIA] })));
  await assertFails(addDoc(col, groupData({ createdBy: BIA })));
  await assertFails(addDoc(col, groupData({ name: '' })));
  await assertFails(addDoc(col, groupData({ members: [ANA, 5] })));
  await assertFails(addDoc(col, groupData({ members: [ANA, 'BIA@gmail.com'] })));
  await assertFails(addDoc(col, groupData({ members: ANA })));
  await assertFails(addDoc(col, groupData({ admin: true })));
});

test('só quem está na lista de criadores cria grupo', async () => {
  const novo = email => groupData({ members: [email], createdBy: email });
  await assertFails(addDoc(collection(as(BIA), 'groups'), novo(BIA))); // membro, mas fora da lista
  await assertFails(addDoc(collection(as(EVA), 'groups'), novo(EVA)));
  await assertSucceeds(addDoc(collection(as('Ana@Gmail.com'), 'groups'), novo(ANA)));
  await env.withSecurityRulesDisabled(c => deleteDoc(doc(c.firestore(), 'criadores', ANA)));
  await assertFails(addDoc(collection(as(ANA), 'groups'), novo(ANA)));
});

test('lista de criadores: cada um vê só o próprio e-mail e ninguém altera', async () => {
  await assertSucceeds(getDoc(doc(as(ANA), 'criadores', ANA)));
  await assertSucceeds(getDoc(doc(as(EVA), 'criadores', EVA)));
  await assertFails(getDoc(doc(as(EVA), 'criadores', ANA)));
  await assertFails(getDocs(collection(as(ANA), 'criadores')));
  await assertFails(setDoc(doc(as(EVA), 'criadores', EVA), { nome: 'Eva' }));
  await assertFails(setDoc(doc(as(ANA), 'criadores', EVA), { nome: 'Eva' }));
  await assertFails(deleteDoc(doc(as(ANA), 'criadores', ANA)));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'criadores', ANA)));
});

test('adicionar e remover pessoa; não a si mesmo; não mudar o resto', async () => {
  const db = as(ANA);
  await assertSucceeds(updateDoc(g(db), { members: arrayUnion(EVA) }));
  await assertSucceeds(getDoc(g(as(EVA))));
  await assertSucceeds(updateDoc(g(db), { members: arrayRemove(EVA) }));
  await assertFails(getDoc(g(as(EVA))));
  await assertFails(updateDoc(g(db), { members: arrayRemove(ANA) }));
  await assertFails(updateDoc(g(db), { members: arrayUnion('sem-arroba') }));
  await assertFails(updateDoc(g(db), { createdBy: BIA }));
});

test('excluir grupo: só quem criou, e enquanto for membro', async () => {
  await assertFails(deleteDoc(g(as(BIA)))); // membro, mas não criou
  await assertFails(deleteDoc(g(as(EVA))));
  await assertFails(deleteDoc(g(env.unauthenticatedContext().firestore())));
  await updateDoc(g(as(BIA)), { members: arrayRemove(ANA) });
  await assertFails(deleteDoc(g(as(ANA)))); // criou, mas saiu do grupo
  await updateDoc(g(as(BIA)), { members: arrayUnion(ANA) });
  await assertSucceeds(deleteDoc(g(as(ANA))));
});

test('excluir grupo com 499 despesas num lote só; membro comum não consegue', async () => {
  await env.withSecurityRulesDisabled(async c => {
    const seed = writeBatch(c.firestore());
    for (let i = 2; i <= 499; i++) seed.set(doc(c.firestore(), `groups/g1/expenses/e${i}`), expenseData());
    await seed.commit();
  });
  const wipe = db => {
    const batch = writeBatch(db);
    for (let i = 1; i <= 499; i++) batch.delete(doc(db, `groups/g1/expenses/e${i}`));
    return batch.delete(g(db)).commit();
  };
  await assertFails(wipe(as(BIA)));
  await assertSucceeds(getDoc(doc(as(BIA), 'groups/g1/expenses/e1'))); // nada foi apagado
  await assertSucceeds(wipe(as(ANA)));
  await env.withSecurityRulesDisabled(async c => {
    if ((await getDocs(exps(c.firestore()))).size) throw new Error('sobraram despesas');
  });
});

test('membro removido perde as despesas', async () => {
  await updateDoc(g(as(ANA)), { members: arrayRemove(BIA) });
  await assertFails(getDocs(exps(as(BIA))));
});

test('lançar e excluir despesa', async () => {
  const db = as(BIA);
  await assertSucceeds(addDoc(exps(db), expenseData({ createdBy: BIA })));
  await assertSucceeds(addDoc(exps(db), expenseData({ createdBy: BIA, sharesCents: null })));
  // acerto de quem já saiu do grupo
  await assertSucceeds(addDoc(exps(db), expenseData({ createdBy: BIA, payer: EVA, participants: [ANA], sharesCents: { [ANA]: 1000 } })));
  await assertSucceeds(deleteDoc(doc(db, 'groups/g1/expenses/e1')));
});

const invalid = [
  { amountCents: 0 }, { amountCents: -5 }, { amountCents: 10.5 }, { amountCents: '10' },
  { payer: 'x' }, { payer: 5 }, { participants: [] }, { participants: 'x' },
  { sharesCents: { [ANA]: 1000 } }, { sharesCents: { [ANA]: 1, [BIA]: 1, [EVA]: 1 } },
  { splitMode: 'outro' }, { date: '02/01/2026' }, { desc: '' }, { createdBy: BIA }, { extra: 1 },
  { createdAt: new Date(0) },
];

test('despesa inválida é recusada', async () => {
  await Promise.all(invalid.map(x => assertFails(addDoc(exps(as(ANA)), expenseData(x)))));
});

const e1 = db => doc(db, 'groups/g1/expenses/e1');

test('qualquer membro edita a despesa, e autor e lançamento ficam os originais', async () => {
  const db = as(BIA); // quem lançou foi a Ana
  const before = (await getDoc(e1(db))).data();
  const changes = {
    desc: 'Feira', amountCents: 900, payer: BIA, participants: [ANA], sharesCents: { [ANA]: 900 },
    splitMode: 'exact', date: '2026-01-03',
  };
  await assertSucceeds(updateDoc(e1(db), changes));
  assert.deepEqual((await getDoc(e1(db))).data(), { ...before, ...changes });
  // despesa com quem já saiu do grupo
  await assertSucceeds(updateDoc(e1(db), { payer: EVA }));
});

test('editar despesa: recusa dados inválidos e troca de autor ou de lançamento', async () => {
  const db = as(ANA);
  await Promise.all([...invalid, { createdAt: serverTimestamp() }].map(x => assertFails(updateDoc(e1(db), x))));
  await assertFails(updateDoc(e1(as(BIA)), { createdBy: BIA }));
  await assertFails(updateDoc(e1(db), { desc: deleteField() }));
});

test('editar despesa: só membro atual, com login e e-mail verificado', async () => {
  const change = { desc: 'Feira' };
  await assertFails(updateDoc(e1(as(EVA)), change));
  await assertFails(updateDoc(e1(as(ANA, false)), change));
  await assertFails(updateDoc(e1(env.unauthenticatedContext().firestore()), change));
  await updateDoc(g(as(BIA)), { members: arrayRemove(ANA) });
  await assertFails(updateDoc(e1(as(ANA)), change)); // lançou, mas saiu do grupo
});
