/**
 * Playground chat history, kept in this browser (IndexedDB) and separated by
 * signed-in user. IndexedDB is used rather than localStorage because chats can
 * hold generated images (base64) and videos (Blobs), which are far larger than
 * localStorage allows. Nothing here is sent to the server.
 *
 * Chat: { id, userId, title, providerId, mode, createdAt, updatedAt, messages }
 */

const DB_NAME = 'apitradex-playground';
const STORE = 'chats';
const MAX_CHATS = 100;

let dbPromise = null;

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('Chat history is not available in this browser.'));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('userId', 'userId');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

function run(mode, fn) {
  return openDb().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const result = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(result?.result ?? result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

export function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The first prompt, shortened, names the chat. */
export function chatTitle(messages) {
  const first = messages.find((m) => m.role === 'user')?.content || 'New chat';
  const line = first.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 57)}…` : line;
}

/** Object URLs only live for one page load: store videos as their Blob instead. */
function forStorage(messages) {
  return messages.map((m) => (m.video ? { ...m, video: { ...m.video, url: undefined } } : m));
}

/** Recreate playable links for stored videos. */
export function fromStorage(messages) {
  return (messages || []).map((m) => (m.video?.blob ? { ...m, video: { ...m.video, url: URL.createObjectURL(m.video.blob) } } : m));
}

/** All of a user's chats, newest first, without their messages. */
export async function listChats(userId) {
  const all = await run('readonly', (s) => s.index('userId').getAll(userId));
  return (all || [])
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ messages, ...meta }) => ({ ...meta, count: messages?.length ?? 0 }));
}

export async function getChat(userId, id) {
  const chat = await run('readonly', (s) => s.get(id));
  return chat && chat.userId === userId ? chat : null;
}

export async function saveChat(chat) {
  await run('readwrite', (s) => s.put({ ...chat, messages: forStorage(chat.messages) }));
  // Keep the newest MAX_CHATS chats.
  const list = await listChats(chat.userId);
  if (list.length > MAX_CHATS) await Promise.all(list.slice(MAX_CHATS).map((c) => deleteChat(chat.userId, c.id)));
}

export async function deleteChat(userId, id) {
  const chat = await getChat(userId, id);
  if (chat) await run('readwrite', (s) => s.delete(id));
}

export async function deleteAllChats(userId) {
  const list = await listChats(userId);
  await Promise.all(list.map((c) => deleteChat(userId, c.id)));
}

const lastKey = (userId) => `atx-pg-last:${userId}`;
export const getLastChatId = (userId) => {
  try {
    return localStorage.getItem(lastKey(userId));
  } catch {
    return null;
  }
};
export const setLastChatId = (userId, id) => {
  try {
    if (id) localStorage.setItem(lastKey(userId), id);
    else localStorage.removeItem(lastKey(userId));
  } catch {
    /* storage disabled */
  }
};
