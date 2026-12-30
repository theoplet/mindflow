/**
 * The last copied branch, for the other tabs and windows of this browser. The system clipboard
 * only holds what Word and Google Docs understand, which cannot be turned back into the same
 * nodes. It names the branch by a token, and the branch itself is kept here.
 */
const STORE = 'branch';
let database;

function openDatabase() {
  return database ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('mindflow_clipboard', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    database = null;
    throw error;
  });
}

async function transact(mode, act) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const request = act(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

/** Keep a copied branch, given as {token, branch, copiedAt}, in place of the one before. */
export async function shareBranch(copy) {
  try {
    await transact('readwrite', store => store.put(copy, 'last'));
  } catch (error) {
    console.warn('Other tabs cannot paste this branch:', error);
  }
}

/** The last branch copied in any tab, or null. */
export async function sharedBranch() {
  try {
    return await transact('readonly', store => store.get('last')) || null;
  } catch {
    return null;
  }
}
