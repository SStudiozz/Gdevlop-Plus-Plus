// @flow
import {
  type ObjectTemplate,
  sanitizeTemplateForImport,
} from './TemplateModel';
import builtInTemplates from './BuiltInTemplates';

const DATABASE_NAME = 'gdevelop-templates';
const DATABASE_VERSION = 1;
const TEMPLATES_STORE_NAME = 'templates';
const META_STORE_NAME = 'meta';
const BUILT_IN_TEMPLATES_VERSION = 2;

let cachedDatabasePromise: ?Promise<IDBDatabase> = null;
let seededBuiltInTemplatesPromise: ?Promise<void> = null;

const openDatabase = (): Promise<IDBDatabase> => {
  if (cachedDatabasePromise) return cachedDatabasePromise;

  cachedDatabasePromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(
        new Error('This device does not allow applications to store templates.')
      );
      return;
    }
    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(TEMPLATES_STORE_NAME)) {
        database.createObjectStore(TEMPLATES_STORE_NAME, { keyPath: 'id' });
      }
      if (!database.objectStoreNames.contains(META_STORE_NAME)) {
        database.createObjectStore(META_STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () =>
      reject(
        request.error || new Error('Unable to open the template database.')
      );
  });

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
      reject(transaction.error || new Error('Unable to save the template.'));
    transaction.onabort = () =>
      reject(
        transaction.error || new Error('The template save was interrupted.')
      );
  });

/**
 * Built-in templates are written once in the database so that they can be
 * edited, duplicated or removed by the user (and restored later).
 */
const seedBuiltInTemplatesIfNeeded = async (): Promise<void> => {
  if (seededBuiltInTemplatesPromise) return seededBuiltInTemplatesPromise;

  seededBuiltInTemplatesPromise = (async () => {
    const database = await openDatabase();
    const metaTransaction = database.transaction(META_STORE_NAME, 'readonly');
    const meta = await requestToPromise(
      metaTransaction
        .objectStore(META_STORE_NAME)
        .get('builtInTemplatesVersion')
    );
    if (
      meta &&
      typeof meta.value === 'number' &&
      meta.value >= BUILT_IN_TEMPLATES_VERSION
    ) {
      return;
    }

    const transaction = database.transaction(
      [TEMPLATES_STORE_NAME, META_STORE_NAME],
      'readwrite'
    );
    const templatesStore = transaction.objectStore(TEMPLATES_STORE_NAME);
    builtInTemplates.forEach(template => {
      templatesStore.put(template);
    });
    transaction.objectStore(META_STORE_NAME).put({
      key: 'builtInTemplatesVersion',
      value: BUILT_IN_TEMPLATES_VERSION,
    });
    await waitForTransaction(transaction);
  })().catch(error => {
    seededBuiltInTemplatesPromise = null;
    throw error;
  });

  return seededBuiltInTemplatesPromise;
};

export const listTemplates = async (): Promise<Array<ObjectTemplate>> => {
  await seedBuiltInTemplatesIfNeeded();
  const database = await openDatabase();
  const transaction = database.transaction(TEMPLATES_STORE_NAME, 'readonly');
  const templates: Array<ObjectTemplate> = await requestToPromise(
    transaction.objectStore(TEMPLATES_STORE_NAME).getAll()
  );
  return templates.sort((a, b) => {
    const categoryComparison = a.category.localeCompare(b.category);
    if (categoryComparison !== 0) return categoryComparison;
    if (a.isBuiltIn !== b.isBuiltIn) return a.isBuiltIn ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
};

export const getTemplate = async (id: string): Promise<?ObjectTemplate> => {
  await seedBuiltInTemplatesIfNeeded();
  const database = await openDatabase();
  const transaction = database.transaction(TEMPLATES_STORE_NAME, 'readonly');
  const template: ?ObjectTemplate = await requestToPromise(
    transaction.objectStore(TEMPLATES_STORE_NAME).get(id)
  );
  return template || null;
};

export const saveTemplate = async (
  template: ObjectTemplate
): Promise<ObjectTemplate> => {
  await seedBuiltInTemplatesIfNeeded();
  const database = await openDatabase();
  const transaction = database.transaction(TEMPLATES_STORE_NAME, 'readwrite');
  const templateToSave = { ...template, updatedAt: Date.now() };
  await requestToPromise(
    transaction.objectStore(TEMPLATES_STORE_NAME).put(templateToSave)
  );
  await waitForTransaction(transaction);
  return templateToSave;
};

export const deleteTemplate = async (id: string): Promise<void> => {
  const database = await openDatabase();
  const transaction = database.transaction(TEMPLATES_STORE_NAME, 'readwrite');
  await requestToPromise(
    transaction.objectStore(TEMPLATES_STORE_NAME).delete(id)
  );
  await waitForTransaction(transaction);
};

export const generateTemplateId = (): string =>
  `template-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;

export const duplicateTemplate = async (
  template: ObjectTemplate
): Promise<ObjectTemplate> => {
  const now = Date.now();
  const copy: ObjectTemplate = {
    ...template,
    id: generateTemplateId(),
    name: `${template.name} - Copy`,
    isBuiltIn: false,
    createdAt: now,
    updatedAt: now,
  };
  return saveTemplate(copy);
};

/**
 * Import templates from a pack, keeping the existing ones: templates with the
 * same name are renamed so that nothing is silently overwritten.
 */
export const importTemplates = async (
  rawTemplates: Array<any>
): Promise<Array<ObjectTemplate>> => {
  const existingTemplates = await listTemplates();
  const existingNames = new Set(
    existingTemplates.map(template => template.name)
  );

  const importedTemplates: Array<ObjectTemplate> = [];
  rawTemplates.forEach(rawTemplate => {
    const template = sanitizeTemplateForImport(rawTemplate);
    if (!template) return;

    let uniqueName = template.name;
    let suffix = 2;
    while (existingNames.has(uniqueName)) {
      uniqueName = `${template.name} (${suffix})`;
      suffix++;
    }
    existingNames.add(uniqueName);

    const now = Date.now();
    const importedTemplate: ObjectTemplate = {
      ...template,
      id: generateTemplateId(),
      name: uniqueName,
      isBuiltIn: false,
      createdAt: now,
      updatedAt: now,
    };
    importedTemplates.push(importedTemplate);
  });

  if (!importedTemplates.length) return [];

  const database = await openDatabase();
  const transaction = database.transaction(TEMPLATES_STORE_NAME, 'readwrite');
  const store = transaction.objectStore(TEMPLATES_STORE_NAME);
  importedTemplates.forEach(template => store.put(template));
  await waitForTransaction(transaction);

  return importedTemplates;
};
