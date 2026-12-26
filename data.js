// Única parte que fala com o Firebase (login e Firestore).
// Ao trocar a versão do SDK, troque também em sw.js.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithPopup, signOut, GoogleAuthProvider, connectAuthEmulator,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  getFirestore, connectFirestoreEmulator, collection, doc, query, where, orderBy, onSnapshot,
  addDoc, updateDoc, deleteDoc, getDocsFromServer, writeBatch, serverTimestamp, arrayUnion, arrayRemove,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import { normalizeEmail } from './logic.js';

// Desenvolvimento: http://localhost:PORTA/?emulador usa os emuladores locais.
export const emulated = ['localhost', '127.0.0.1'].includes(location.hostname)
  && new URLSearchParams(location.search).has('emulador');

export const isConfigured = emulated || !firebaseConfig.apiKey.includes('COLE_AQUI');

let auth, db;
if (isConfigured) {
  const app = initializeApp(emulated
    ? { apiKey: 'demo', authDomain: 'localhost', projectId: 'demo-racha-contas' }
    : firebaseConfig);
  auth = getAuth(app);
  auth.languageCode = 'pt-BR';
  db = getFirestore(app);
  if (emulated) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
}

/** cb(e-mail em minúsculas | null) */
export const onUser = cb => onAuthStateChanged(auth, u => cb(u ? normalizeEmail(u.email) : null));

export function login() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}
export const logout = () => signOut(auth);

/**
 * cb(true | false): se o e-mail está na lista de quem cria grupos. Se a consulta for negada
 * (regras sem a lista), devolve true: quem decide de fato são as regras ao gravar.
 */
export function watchCanCreate(email, cb) {
  return onSnapshot(doc(db, 'criadores', email), { includeMetadataChanges: true }, snap => {
    if (!snap.metadata.fromCache) cb(snap.exists());
  }, () => cb(true));
}

const expensesOf = groupId => collection(db, 'groups', groupId, 'expenses');

/**
 * Sem conexão, o Firestore entrega uma lista vazia ou parcial "do cache". Até a primeira
 * resposta do servidor ela é ignorada, para nunca mostrar "Tudo acertado" sem saber.
 */
function listen(q, onData, onError) {
  let synced = false;
  return onSnapshot(q, { includeMetadataChanges: true }, snap => {
    synced ||= !snap.metadata.fromCache;
    if (synced) onData(snap.docs);
  }, onError);
}

export function watchGroups(email, onData, onError) {
  const q = query(collection(db, 'groups'), where('members', 'array-contains', email));
  return listen(q, docs => onData(docs.map(d => ({
    ...d.data(), id: d.id, pending: d.metadata.hasPendingWrites,
  }))), onError);
}

export function watchExpenses(groupId, onData, onError) {
  const q = query(expensesOf(groupId), orderBy('date', 'desc'));
  return listen(q, docs => onData(docs.map(d => {
    const data = d.data({ serverTimestamps: 'estimate' });
    return { ...data, id: d.id, pending: d.metadata.hasPendingWrites, createdMs: data.createdAt?.toMillis() ?? 0 };
  })), onError);
}

export const createGroup = (name, me) =>
  addDoc(collection(db, 'groups'), { name, members: [me], createdBy: me, createdAt: serverTimestamp() });

// arrayUnion/arrayRemove: duas pessoas mexendo ao mesmo tempo não se sobrescrevem.
export const addMember = (groupId, email) =>
  updateDoc(doc(db, 'groups', groupId), { members: arrayUnion(email) });
export const removeMember = (groupId, email) =>
  updateDoc(doc(db, 'groups', groupId), { members: arrayRemove(email) });

/**
 * Exclui as despesas e o grupo. O grupo vai no último lote, porque sem ele as regras não
 * deixam mais mexer nas despesas. Até 499 despesas é um lote só: ou apaga tudo, ou nada.
 */
export async function deleteGroup(groupId) {
  const { docs } = await getDocsFromServer(expensesOf(groupId));
  const refs = [...docs.map(d => d.ref), doc(db, 'groups', groupId)];
  for (let i = 0; i < refs.length; i += 500) {
    const batch = writeBatch(db);
    refs.slice(i, i + 500).forEach(ref => batch.delete(ref));
    await batch.commit();
  }
}

export const addExpense = (groupId, expense, me) =>
  addDoc(expensesOf(groupId), { ...expense, createdBy: me, createdAt: serverTimestamp() });
/** Troca os campos digitados; autor e data de lançamento continuam os originais. */
export const updateExpense = (groupId, id, expense) => updateDoc(doc(expensesOf(groupId), id), expense);
export const deleteExpense = (groupId, id) => deleteDoc(doc(expensesOf(groupId), id));
