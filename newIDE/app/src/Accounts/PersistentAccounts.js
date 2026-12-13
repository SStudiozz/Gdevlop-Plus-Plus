// @flow

/**
 * Persistent local accounts backed by the device's shared Documents folder
 * (via the Storage Access Framework on Android).
 *
 * This module is the JavaScript side of "part 2": it orchestrates the
 * backup and restore of editor data (projects, assets, settings, progress)
 * to and from a per-account folder under Documents/YourApp/Accounts/.
 *
 * On platforms without the native bridge (browser, Electron) every function
 * is a safe no-op that reports "unavailable", so the editor keeps working.
 */

export const PERSISTENT_ACCOUNTS_SUBFOLDERS = [
  'projects',
  'assets',
  'settings',
  'progress',
];

const getNativeBridge = (): ?Object => {
  try {
    return (window: any).GDevelopNative || null;
  } catch (error) {
    return null;
  }
};

export const isPersistentAccountsAvailable = (): boolean => {
  const bridge = getNativeBridge();
  return !!bridge && typeof bridge.accountsList === 'function';
};

export const persistentAccountsPickRoot = (): Promise<string> => {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.accountsPickRoot !== 'function') {
    return Promise.resolve('');
  }
  return new Promise(resolve => {
    const previousCallback = (window: any).onAccountsRootPicked;
    (window: any).onAccountsRootPicked = uri => {
      (window: any).onAccountsRootPicked = previousCallback;
      const result = typeof uri === 'string' ? uri : '';
      if (result) notifyPersistentAccountsChanged();
      resolve(result);
    };
    try {
      bridge.accountsPickRoot();
    } catch (error) {
      (window: any).onAccountsRootPicked = previousCallback;
      resolve('');
    }
  });
};

export const persistentAccountsGetRootUri = (): string => {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.accountsGetRootUri !== 'function') return '';
  try {
    return bridge.accountsGetRootUri() || '';
  } catch (error) {
    return '';
  }
};

export const persistentAccountsList = (): Array<string> => {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.accountsList !== 'function') return [];
  try {
    const raw = bridge.accountsList();
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
};

export const persistentAccountsDetect = (): Array<string> => {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.accountsDetect !== 'function') {
    return persistentAccountsList();
  }
  try {
    const raw = bridge.accountsDetect();
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return persistentAccountsList();
  }
};

export const persistentAccountsCreate = (accountId: string): string => {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.accountsCreate !== 'function') return 'error:unavailable';
  try {
    const result = bridge.accountsCreate(accountId) || 'error:unknown';
    if (result === 'ok' || result === 'exists') {
      notifyPersistentAccountsChanged();
    }
    return result;
  } catch (error) {
    return 'error:' + (error && error.message ? error.message : 'unknown');
  }
};

export const persistentAccountsGetAccountUri = (accountId: string): string => {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.accountsGetAccountUri !== 'function') return '';
  try {
    return bridge.accountsGetAccountUri(accountId) || '';
  } catch (error) {
    return '';
  }
};

export const persistentAccountsEnsureSubfolders = (accountId: string): string => {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.accountsEnsureSubfolders !== 'function') {
    return 'error:unavailable';
  }
  try {
    return bridge.accountsEnsureSubfolders(accountId) || 'error:unknown';
  } catch (error) {
    return 'error:' + (error && error.message ? error.message : 'unknown');
  }
};

export const persistentAccountsListFiles = (
  accountId: string,
  subfolder: string
): Array<string> => {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.accountsListFiles !== 'function') return [];
  try {
    const raw = bridge.accountsListFiles(accountId, subfolder);
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
};

export const persistentAccountsFileExists = (
  accountId: string,
  subfolder: string,
  fileName: string
): boolean => {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.accountsFileExists !== 'function') return false;
  try {
    return bridge.accountsFileExists(accountId, subfolder, fileName) === 'true';
  } catch (error) {
    return false;
  }
};

export const persistentAccountsReadFile = (
  accountId: string,
  subfolder: string,
  fileName: string
): string => {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.accountsReadFile !== 'function') return '';
  try {
    return bridge.accountsReadFile(accountId, subfolder, fileName) || '';
  } catch (error) {
    return '';
  }
};

/**
 * Writes a file (base64 content) into an account subfolder.
 *
 * @param overwrite when true an existing file is replaced; when false an
 *   existing file is left untouched and "exists" is returned.
 */
export const persistentAccountsWriteFile = (
  accountId: string,
  subfolder: string,
  fileName: string,
  base64Data: string,
  overwrite: boolean = false
): string => {
  const bridge = getNativeBridge();
  if (!bridge || typeof bridge.accountsWriteFile !== 'function') {
    return 'error:unavailable';
  }
  try {
    return (
      bridge.accountsWriteFile(
        accountId,
        subfolder,
        fileName,
        base64Data,
        overwrite ? 'true' : 'false'
      ) || 'error:unknown'
    );
  } catch (error) {
    return 'error:' + (error && error.message ? error.message : 'unknown');
  }
};

// ---------------------------------------------------------------------------
// Higher-level helpers for the four supported data kinds.
// ---------------------------------------------------------------------------

const textToBase64 = (text: string): string => {
  try {
    return btoa(unescape(encodeURIComponent(text || '')));
  } catch (error) {
    return '';
  }
};

const base64ToText = (base64: string): string => {
  try {
    return decodeURIComponent(escape(atob(base64 || '')));
  } catch (error) {
    return '';
  }
};

export const backupAccountProject = (
  accountId: string,
  projectId: string,
  projectJson: string
): string => {
  if (!accountId || !projectId) return 'error:missing-argument';
  persistentAccountsEnsureSubfolders(accountId);
  const fileName = projectId + '.json';
  return persistentAccountsWriteFile(
    accountId,
    'projects',
    fileName,
    textToBase64(projectJson || '{}'),
    true
  );
};

export const restoreAccountProjects = (
  accountId: string
): Array<{ id: string, projectJson: string }> => {
  const result = [];
  if (!accountId) return result;
  const files = persistentAccountsListFiles(accountId, 'projects');
  for (const fileName of files) {
    if (!fileName || !fileName.endsWith('.json')) continue;
    const base64 = persistentAccountsReadFile(accountId, 'projects', fileName);
    if (!base64) continue;
    const projectJson = base64ToText(base64);
    if (!projectJson) continue;
    result.push({ id: fileName.replace(/\.json$/, ''), projectJson });
  }
  return result;
};

export const backupAccountSettings = (
  accountId: string,
  settings: Object
): string => {
  if (!accountId) return 'error:missing-argument';
  persistentAccountsEnsureSubfolders(accountId);
  let json = '{}';
  try {
    json = JSON.stringify(settings || {});
  } catch (error) {
    json = '{}';
  }
  return persistentAccountsWriteFile(
    accountId,
    'settings',
    'settings.json',
    textToBase64(json),
    true
  );
};

export const restoreAccountSettings = (accountId: string): ?Object => {
  if (!accountId) return null;
  if (!persistentAccountsFileExists(accountId, 'settings', 'settings.json')) {
    return null;
  }
  const base64 = persistentAccountsReadFile(
    accountId,
    'settings',
    'settings.json'
  );
  if (!base64) return null;
  try {
    return JSON.parse(base64ToText(base64));
  } catch (error) {
    return null;
  }
};

export const backupAccountProgress = (
  accountId: string,
  progress: Object
): string => {
  if (!accountId) return 'error:missing-argument';
  persistentAccountsEnsureSubfolders(accountId);
  let json = '{}';
  try {
    json = JSON.stringify(progress || {});
  } catch (error) {
    json = '{}';
  }
  return persistentAccountsWriteFile(
    accountId,
    'progress',
    'progress.json',
    textToBase64(json),
    true
  );
};

export const restoreAccountProgress = (accountId: string): ?Object => {
  if (!accountId) return null;
  if (!persistentAccountsFileExists(accountId, 'progress', 'progress.json')) {
    return null;
  }
  const base64 = persistentAccountsReadFile(
    accountId,
    'progress',
    'progress.json'
  );
  if (!base64) return null;
  try {
    return JSON.parse(base64ToText(base64));
  } catch (error) {
    return null;
  }
};

export const backupAccountAsset = (
  accountId: string,
  fileName: string,
  base64Data: string
): string => {
  if (!accountId || !fileName) return 'error:missing-argument';
  persistentAccountsEnsureSubfolders(accountId);
  return persistentAccountsWriteFile(
    accountId,
    'assets',
    fileName,
    base64Data || '',
    false
  );
};

export const restoreAccountAssets = (
  accountId: string
): Array<{ name: string, base64: string }> => {
  const result = [];
  if (!accountId) return result;
  const files = persistentAccountsListFiles(accountId, 'assets');
  for (const fileName of files) {
    const base64 = persistentAccountsReadFile(accountId, 'assets', fileName);
    if (!base64) continue;
    result.push({ name: fileName, base64 });
  }
  return result;
};

/**
 * Detect accounts available on the device (after a reinstall, once the user
 * has re-picked the shared Documents root). Returns the list of account ids.
 * Never deletes or mixes files from different accounts.
 */
export const detectPersistentAccounts = (): Array<string> => {
  if (!isPersistentAccountsAvailable()) return [];
  if (!persistentAccountsGetRootUri()) return [];
  return persistentAccountsDetect();
};

// ---------------------------------------------------------------------------
// Change notification: lets the UI re-render when the account root or the
// set of accounts changes (for example after picking a root folder).
// ---------------------------------------------------------------------------
const _persistentAccountsListeners = new Set();

export const subscribePersistentAccountsChanges = (listener: () => void): (() => void) => {
  if (typeof listener !== 'function') return () => {};
  _persistentAccountsListeners.add(listener);
  return () => {
    _persistentAccountsListeners.delete(listener);
  };
};

export const notifyPersistentAccountsChanged = (): void => {
  _persistentAccountsListeners.forEach(listener => {
    try {
      listener();
    } catch (error) {
      // Ignore listener errors.
    }
  });
};

// Expose the (already defined internally) base64 helpers for callers that
// need to decode account files outside of this module.
export const persistentAccountsBase64ToText = base64ToText;
export const persistentAccountsTextToBase64 = textToBase64;

export default {
  isPersistentAccountsAvailable,
  persistentAccountsPickRoot,
  persistentAccountsGetRootUri,
  persistentAccountsList,
  persistentAccountsDetect,
  persistentAccountsCreate,
  persistentAccountsGetAccountUri,
  persistentAccountsEnsureSubfolders,
  persistentAccountsListFiles,
  persistentAccountsFileExists,
  persistentAccountsReadFile,
  persistentAccountsWriteFile,
  backupAccountProject,
  restoreAccountProjects,
  backupAccountSettings,
  restoreAccountSettings,
  backupAccountProgress,
  restoreAccountProgress,
  backupAccountAsset,
  restoreAccountAssets,
  detectPersistentAccounts,
  subscribePersistentAccountsChanges,
  notifyPersistentAccountsChanged,
  persistentAccountsBase64ToText,
  persistentAccountsTextToBase64,
};
