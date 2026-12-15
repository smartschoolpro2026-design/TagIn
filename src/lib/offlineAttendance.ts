export type CachedAttendanceStudent = {
  id: string;
  full_name: string;
  class_name: string | null;
  level: string | null;
  uses_bus?: boolean;
};

export type PendingOfflineCheckIn = {
  id: string;
  school_id: string;
  user_id: string;
  student_id: string;
  token_hash: string | null;
  captured_at: string;
  status: 'pending' | 'needs_review';
  attempts: number;
  last_error: string | null;
};

type CachedTag = { key: string; user_id: string; school_id: string; token_hash: string; student_id: string };
type CachedRegister = { key: string; user_id: string; school_id: string; students: CachedAttendanceStudent[]; saved_at: string };

const DB_NAME = 'tagin-offline-attendance';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('pending')) db.createObjectStore('pending', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('tags')) db.createObjectStore('tags', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('registers')) db.createObjectStore('registers', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open offline attendance storage.'));
  });
}

function scopedKey(userId: string, schoolId: string) {
  return userId + ':' + schoolId;
}

export async function saveAttendanceCache(
  userId: string,
  schoolId: string,
  students: CachedAttendanceStudent[],
  tags: Array<{ token_hash: string; student_id: string }>,
) {
  const db = await openDb();
  try {
    const tx = db.transaction(['registers', 'tags'], 'readwrite');
    tx.objectStore('registers').put({
      key: scopedKey(userId, schoolId),
      user_id: userId,
      school_id: schoolId,
      students,
      saved_at: new Date().toISOString(),
    } satisfies CachedRegister);

    const tagStore = tx.objectStore('tags');
    const cursorRequest = tagStore.openCursor();
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) return;
      const value = cursor.value as CachedTag;
      if (value.user_id === userId && value.school_id === schoolId) cursor.delete();
      cursor.continue();
    };
    for (const tag of tags) {
      if (!/^[0-9a-f]{64}$/.test(tag.token_hash)) continue;
      tagStore.put({
        key: scopedKey(userId, schoolId) + ':' + tag.token_hash,
        user_id: userId,
        school_id: schoolId,
        token_hash: tag.token_hash,
        student_id: tag.student_id,
      } satisfies CachedTag);
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Could not save offline attendance data.'));
      tx.onabort = () => reject(tx.error ?? new Error('Offline attendance cache update was cancelled.'));
    });
  } finally {
    db.close();
  }
}

export async function readAttendanceCache(userId: string, schoolId: string) {
  const db = await openDb();
  try {
    return await new Promise<CachedAttendanceStudent[]>((resolve, reject) => {
      const request = db.transaction('registers', 'readonly').objectStore('registers').get(scopedKey(userId, schoolId));
      request.onsuccess = () => resolve((request.result as CachedRegister | undefined)?.students ?? []);
      request.onerror = () => reject(request.error ?? new Error('Could not read the saved student register.'));
    });
  } finally {
    db.close();
  }
}

export async function findCachedStudentForToken(userId: string, schoolId: string, tokenHash: string) {
  const db = await openDb();
  try {
    return await new Promise<string | null>((resolve, reject) => {
      const request = db.transaction('tags', 'readonly').objectStore('tags')
        .get(scopedKey(userId, schoolId) + ':' + tokenHash);
      request.onsuccess = () => resolve((request.result as CachedTag | undefined)?.student_id ?? null);
      request.onerror = () => reject(request.error ?? new Error('Could not read the saved QR index.'));
    });
  } finally {
    db.close();
  }
}

export async function queueOfflineCheckIn(input: Omit<PendingOfflineCheckIn, 'id' | 'status' | 'attempts' | 'last_error'>) {
  const item: PendingOfflineCheckIn = {
    ...input,
    id: crypto.randomUUID(),
    status: 'pending',
    attempts: 0,
    last_error: null,
  };
  const db = await openDb();
  try {
    return await new Promise<PendingOfflineCheckIn>((resolve, reject) => {
      const tx = db.transaction('pending', 'readwrite');
      const store = tx.objectStore('pending');
      const request = store.getAll();
      let saved = item;
      request.onsuccess = () => {
        const existing = (request.result as PendingOfflineCheckIn[]).find((entry) =>
          entry.user_id === item.user_id && entry.school_id === item.school_id
          && entry.student_id === item.student_id
          && (entry.status === 'pending' || entry.status === 'needs_review')
        );
        if (existing) saved = existing;
        else store.add(item);
      };
      tx.oncomplete = () => resolve(saved);
      tx.onerror = () => reject(tx.error ?? new Error('Could not save the offline check-in.'));
      tx.onabort = () => reject(tx.error ?? new Error('Offline check-in was not saved.'));
    });
  } finally {
    db.close();
  }
}

export async function listOfflineCheckIns(userId: string, schoolId: string) {
  const db = await openDb();
  try {
    return await new Promise<PendingOfflineCheckIn[]>((resolve, reject) => {
      const request = db.transaction('pending', 'readonly').objectStore('pending').getAll();
      request.onsuccess = () => resolve((request.result as PendingOfflineCheckIn[])
        .filter((item) => item.user_id === userId && item.school_id === schoolId)
        .sort((a, b) => a.captured_at.localeCompare(b.captured_at)));
      request.onerror = () => reject(request.error ?? new Error('Could not read pending offline check-ins.'));
    });
  } finally {
    db.close();
  }
}

export async function updateOfflineCheckIn(item: PendingOfflineCheckIn) {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('pending', 'readwrite');
      tx.objectStore('pending').put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Could not update the offline check-in.'));
    });
  } finally {
    db.close();
  }
}

export async function removeOfflineCheckIn(id: string) {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('pending', 'readwrite');
      tx.objectStore('pending').delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Could not clear the confirmed offline check-in.'));
    });
  } finally {
    db.close();
  }
}
