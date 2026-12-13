// @flow
/**
 * Storage of projects on the device itself (browser/app storage).
 *
 * Projects are stored as a complete JSON document (scenes, objects, behaviors,
 * events, variables, extensions, resources with their content, project
 * properties...) inside an IndexedDB database. IndexedDB is used instead of
 * localStorage because:
 * - it is not limited to a few megabytes,
 * - it can store big strings without blocking the UI,
 * - write transactions are atomic: a project is either fully saved or not at
 *   all, which gives protection against interrupted saves.
 *
 * Nothing here requires a network connection or a GDevelop account.
 */

export type DeviceLocalProjectMetadata = {|
  id: string,
  name: string,
  createdAt: number,
  lastModifiedDate: number,
  sizeBytes: number,
  /**
   * For a copy of a project saved on GDevelop Cloud: the email of the account
   * owning the project. Empty for a project stored only on this device.
   */
  ownerEmail?: string,
|};

export type DeviceLocalProjectRecord = {|
  id: string,
  name: string,
  createdAt: number,
  lastModifiedDate: number,
  projectJson: string,
  sizeBytes: number,
  /**
   * The previous content of the project, kept when a new save replaces an
   * existing project. This allows to recover a project if the new content
   * appears to be broken (or if the user wants the content before the last
   * save - see the recovery dialog in the projects list).
   */
  backupProjectJson?: string,
  backupLastModifiedDate?: number,
  ownerEmail?: string,
|};

export type DeviceLocalAutosave = {|
  id: string,
  projectJson: string,
  savedAt: number,
|};

const DATABASE_NAME = 'gdevelop-device-projects';
const DATABASE_VERSION = 1;
const PROJECTS_STORE_NAME = 'projects';
const AUTOSAVES_STORE_NAME = 'autosaves';

let cachedDatabasePromise: ?Promise<IDBDatabase> = null;

export const isDeviceLocalStorageAvailable = (): boolean => {
  try {
    return typeof window !== 'undefined' && !!window.indexedDB;
  } catch (error) {
    return false;
  }
};

const openDatabase = (): Promise<IDBDatabase> => {
  if (cachedDatabasePromise) return cachedDatabasePromise;

  cachedDatabasePromise = new Promise((resolve, reject) => {
    if (!isDeviceLocalStorageAvailable()) {
      reject(
        new Error(
          'This device does not allow applications to store files locally.'
        )
      );
      return;
    }

    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(PROJECTS_STORE_NAME)) {
        database.createObjectStore(PROJECTS_STORE_NAME, { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains(AUTOSAVES_STORE_NAME)) {
        database.createObjectStore(AUTOSAVES_STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      // If another version of the app wants to upgrade the database, close it
      // so that it's not blocked forever.
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () =>
      reject(
        request.error || new Error('Unable to open the local project database.')
      );
    request.onblocked = () =>
      reject(
        new Error(
          'The local project database is in use by another window of the application.'
        )
      );
  });

  // Do not cache a failed attempt.
  cachedDatabasePromise.catch(() => {
    cachedDatabasePromise = null;
  });

  return cachedDatabasePromise;
};

const requestToPromise = <T>(request: IDBRequest): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error || new Error('An unknown storage error happened.'));
  });

const waitForTransaction = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(
        transaction.error || new Error('Unable to write to the local storage.')
      );
    transaction.onabort = () =>
      reject(
        transaction.error ||
          new Error('The write to the local storage was interrupted.')
      );
  });

const toMetadata = (
  record: DeviceLocalProjectRecord
): DeviceLocalProjectMetadata => {
  const metadata: DeviceLocalProjectMetadata = {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    lastModifiedDate: record.lastModifiedDate,
    sizeBytes: record.sizeBytes,
  };
  if (record.ownerEmail) metadata.ownerEmail = record.ownerEmail;
  return metadata;
};

export const listDeviceLocalProjects = async (): Promise<
  Array<DeviceLocalProjectMetadata>
> => {
  const database = await openDatabase();
  const transaction = database.transaction(PROJECTS_STORE_NAME, 'readonly');
  const store = transaction.objectStore(PROJECTS_STORE_NAME);
  const records: Array<DeviceLocalProjectRecord> = await requestToPromise(
    store.getAll()
  );
  return records
    .map(toMetadata)
    .sort((a, b) => b.lastModifiedDate - a.lastModifiedDate);
};

export const getDeviceLocalProject = async (
  id: string
): Promise<?DeviceLocalProjectRecord> => {
  const database = await openDatabase();
  const transaction = database.transaction(PROJECTS_STORE_NAME, 'readonly');
  const store = transaction.objectStore(PROJECTS_STORE_NAME);
  const record: ?DeviceLocalProjectRecord = await requestToPromise(
    store.get(id)
  );
  return record || null;
};

/**
 * Save the content of a project. If a project with this id already exists, its
 * previous content is kept as a backup (allowing to recover it).
 * The whole operation happens in a single transaction: it's either fully
 * applied or not applied at all.
 */
export const saveDeviceLocalProject = async ({
  id,
  name,
  projectJson,
  createdAt,
  ownerEmail,
}: {|
  id: string,
  name: string,
  projectJson: string,
  createdAt?: number,
  ownerEmail?: string,
|}): Promise<DeviceLocalProjectMetadata> => {
  const database = await openDatabase();
  const now = Date.now();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(PROJECTS_STORE_NAME, 'readwrite');
    const store = transaction.objectStore(PROJECTS_STORE_NAME);

    let savedMetadata: ?DeviceLocalProjectMetadata = null;

    transaction.oncomplete = () => {
      if (!savedMetadata) {
        reject(new Error('The project could not be saved on this device.'));
        return;
      }
      resolve(savedMetadata);
    };
    transaction.onerror = () =>
      reject(transaction.error || new Error('Unable to save the project.'));
    transaction.onabort = () =>
      reject(
        transaction.error ||
          new Error(
            'The save was interrupted. The previous version of the project was kept.'
          )
      );

    const existingRequest = store.get(id);
    existingRequest.onsuccess = () => {
      const existing: ?DeviceLocalProjectRecord = existingRequest.result;
      const record: DeviceLocalProjectRecord = {
        id,
        name: name.trim() ? name.trim() : 'Untitled project',
        createdAt: existing ? existing.createdAt : createdAt || now,
        lastModifiedDate: now,
        projectJson,
        sizeBytes: projectJson.length,
      };
      const recordOwnerEmail =
        ownerEmail || (existing ? existing.ownerEmail : null);
      if (recordOwnerEmail) record.ownerEmail = recordOwnerEmail;
      if (existing && existing.projectJson !== projectJson) {
        // Keep the content currently stored, in case the new one has to be
        // recovered (or the user wants to get back the previous content).
        record.backupProjectJson = existing.projectJson;
        record.backupLastModifiedDate = existing.lastModifiedDate;
      }
      const putRequest = store.put(record);
      putRequest.onsuccess = () => {
        savedMetadata = toMetadata(record);
      };
      putRequest.onerror = () =>
        reject(putRequest.error || new Error('Unable to save the project.'));
    };
    existingRequest.onerror = () =>
      reject(existingRequest.error || new Error('Unable to read the project.'));
  });
};

export const renameDeviceLocalProject = async (
  id: string,
  name: string
): Promise<void> => {
  const trimmedName = name.trim();
  if (!trimmedName) throw new Error('A project must have a name.');

  const database = await openDatabase();
  const transaction = database.transaction(PROJECTS_STORE_NAME, 'readwrite');
  const store = transaction.objectStore(PROJECTS_STORE_NAME);
  const record: ?DeviceLocalProjectRecord = await requestToPromise(
    store.get(id)
  );
  if (!record) throw new Error('This project does not exist anymore.');
  await requestToPromise(
    store.put({
      ...record,
      name: trimmedName,
      // Renaming is a modification of the project, but not of its content:
      // keep the content date so that the project is not considered as needing
      // to be saved again.
    })
  );
  await waitForTransaction(transaction);
};

export const duplicateDeviceLocalProject = async (
  id: string,
  name: string
): Promise<DeviceLocalProjectMetadata> => {
  const record = await getDeviceLocalProject(id);
  if (!record) throw new Error('This project does not exist anymore.');

  const now = Date.now();
  const newId = `device-project-${now}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  const newRecord: DeviceLocalProjectRecord = {
    id: newId,
    name: name.trim() || `${record.name} - Copy`,
    createdAt: now,
    lastModifiedDate: now,
    projectJson: record.projectJson,
    sizeBytes: record.sizeBytes,
  };

  const database = await openDatabase();
  const transaction = database.transaction(PROJECTS_STORE_NAME, 'readwrite');
  await requestToPromise(
    transaction.objectStore(PROJECTS_STORE_NAME).put(newRecord)
  );
  await waitForTransaction(transaction);

  return toMetadata(newRecord);
};

export const deleteDeviceLocalProject = async (id: string): Promise<void> => {
  const database = await openDatabase();
  const transaction = database.transaction(
    [PROJECTS_STORE_NAME, AUTOSAVES_STORE_NAME],
    'readwrite'
  );
  await requestToPromise(
    transaction.objectStore(PROJECTS_STORE_NAME).delete(id)
  );
  await requestToPromise(
    transaction.objectStore(AUTOSAVES_STORE_NAME).delete(id)
  );
  await waitForTransaction(transaction);
};

export const saveDeviceLocalAutosave = async ({
  id,
  projectJson,
}: {|
  id: string,
  projectJson: string,
|}): Promise<void> => {
  const database = await openDatabase();
  const transaction = database.transaction(AUTOSAVES_STORE_NAME, 'readwrite');
  await requestToPromise(
    transaction.objectStore(AUTOSAVES_STORE_NAME).put({
      id,
      projectJson,
      savedAt: Date.now(),
    })
  );
  await waitForTransaction(transaction);
};

export const getDeviceLocalAutosave = async (
  id: string
): Promise<?DeviceLocalAutosave> => {
  const database = await openDatabase();
  const transaction = database.transaction(AUTOSAVES_STORE_NAME, 'readonly');
  const record: ?DeviceLocalAutosave = await requestToPromise(
    transaction.objectStore(AUTOSAVES_STORE_NAME).get(id)
  );
  return record || null;
};

export const deleteDeviceLocalAutosave = async (id: string): Promise<void> => {
  const database = await openDatabase();
  const transaction = database.transaction(AUTOSAVES_STORE_NAME, 'readwrite');
  await requestToPromise(
    transaction.objectStore(AUTOSAVES_STORE_NAME).delete(id)
  );
  await waitForTransaction(transaction);
};

/**
 * Copies of the projects saved on GDevelop Cloud are kept on the device, so
 * that they are not lost when the user logs out: they are stored with the
 * email of their owner and can be opened again from the projects list.
 */
export const CLOUD_PROJECT_COPY_ID_PREFIX = 'cloud-copy-';
// A copy that is too big would fill the device storage for nothing.
const MAXIMUM_CLOUD_COPY_SIZE_IN_CHARS = 40 * 1000 * 1000;

export const saveCloudProjectCopyOnDevice = async ({
  cloudProjectId,
  name,
  projectJson,
  ownerEmail,
}: {|
  cloudProjectId: string,
  name: string,
  projectJson: string,
  ownerEmail: string,
|}): Promise<?DeviceLocalProjectMetadata> => {
  if (projectJson.length > MAXIMUM_CLOUD_COPY_SIZE_IN_CHARS) {
    console.info(
      'The project is too big to be copied on the device: no copy was kept.'
    );
    return null;
  }
  return saveDeviceLocalProject({
    id: CLOUD_PROJECT_COPY_ID_PREFIX + cloudProjectId,
    name,
    projectJson,
    ownerEmail,
  });
};

export const getDeviceLocalStorageUsage = async (): Promise<number | null> => {
  try {
    if (!navigator.storage || !navigator.storage.estimate) return null;
    const { usage } = await navigator.storage.estimate();
    return typeof usage === 'number' ? usage : null;
  } catch (error) {
    return null;
  }
};

export const generateDeviceLocalProjectId = (): string =>
  `device-project-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
