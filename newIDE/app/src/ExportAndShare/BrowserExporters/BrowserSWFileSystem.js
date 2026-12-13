// @flow
import path from 'path-browserify';
import {
  deleteFilesWithPrefix,
  putFile,
} from './BrowserSWPreviewLauncher/BrowserSWPreviewIndexedDB';
const gd: libGDevelop = global.gd;

export type TextFileDescriptor = {|
  filePath: string,
  text: string,
|};

type ConstructorArgs = {|
  filesContent: Array<TextFileDescriptor>,
  rootUrl: string,
|};

const isURL = (filename: string) => {
  return (
    filename.startsWith('http://') ||
    filename.startsWith('https://') ||
    filename.startsWith('ftp://') ||
    filename.startsWith('blob:') ||
    filename.startsWith('data:')
  );
};

/**
 * Determines the content type based on file extension.
 */
const getContentType = (filePath: string): string => {
  const ext = path.extname(filePath).toLowerCase();
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
  };
  return mimeTypes[ext] || 'application/octet-stream';
};

/**
 * Returns the native bridge of the Android application, when the editor is
 * running inside it, so that preview files can also be written to the
 * application files (and served by the WebView without a service worker).
 */
const getNativePreviewBridge = (): any => {
  if (typeof window === 'undefined') return null;
  const nativeBridge = (window: any).GDevelopNative;
  return nativeBridge && typeof nativeBridge.writePreviewFile === 'function'
    ? nativeBridge
    : null;
};

/**
 * Encodes a text as base64, in chunks (a single call on a multi-megabyte
 * string would exceed the maximum call stack size).
 */
const encodeTextAsBase64 = (text: string): string => {
  const bytes = new TextEncoder().encode(text);
  const chunkSize = 0x8000;
  let binary = '';
  for (let start = 0; start < bytes.length; start += chunkSize) {
    const end = Math.min(start + chunkSize, bytes.length);
    let chunk = '';
    for (let index = start; index < end; index++) {
      chunk += String.fromCharCode(bytes[index]);
    }
    binary += chunk;
  }
  return btoa(binary);
};

/**
 * Writes a preview file to the device storage (Android application), so that
 * the WebView can serve it without a service worker - and so that exports can
 * read it back from the device.
 *
 * `relativePath` is a path relative to the preview root URL (it starts with
 * the preview instance id, like the paths stored in IndexedDB).
 *
 * Returns true when the file was written.
 */
export const writePreviewFileToDevice = (
  relativePath: string,
  content: string
): boolean => {
  const nativeBridge = getNativePreviewBridge();
  if (!nativeBridge) return false;

  try {
    const result = nativeBridge.writePreviewFile(
      relativePath.startsWith('/') ? relativePath : `/${relativePath}`,
      encodeTextAsBase64(content)
    );
    return typeof result !== 'string' || result.indexOf('ok') === 0;
  } catch (error) {
    console.warn(
      '[BrowserSWFileSystem] Unable to write a preview file to the device:',
      relativePath,
      error
    );
    return false;
  }
};

/**
 * An in-memory "file system" that stores files in IndexedDB
 * and serves them via a service worker for GDevelop previews.
 *
 * When running in the Android application, the files are also written to the
 * application storage: a WebView does not always have a service worker
 * controlling the page, and a preview request that is not handled by it goes
 * to the network, where the virtual origin does not resolve.
 */
export default class BrowserSWFileSystem {
  rootUrl: string;

  _nativeBridge: any = getNativePreviewBridge();

  _pendingNativeFiles: Array<{ path: string, content: string }> = [];

  // Number of preview files successfully written to the device storage.
  _nativeFilesWritten: number = 0;

  // Store the content of some files.
  _indexedFilesContent: { [string]: TextFileDescriptor };

  // Store all the files that should be written to IndexedDB.
  _pendingFiles: Array<{|
    path: string,
    content: string,
    contentType: string,
  |}> = [];

  _pendingDeleteOperations: Array<Promise<any>> = [];

  // Store a set of all external URLs copied so that we can simulate
  // readDir result.
  _allCopiedExternalUrls: Set<string> = new Set<string>();

  constructor({ filesContent, rootUrl }: ConstructorArgs) {
    this.rootUrl = rootUrl;

    this._indexedFilesContent = {};
    filesContent.forEach(textFileDescriptor => {
      this._indexedFilesContent[
        textFileDescriptor.filePath
      ] = textFileDescriptor;
    });
  }

  /**
   * Uploads all pending files to IndexedDB.
   */
  applyPendingOperations = async (): Promise<void> => {
    this.writePendingNativeFiles();

    try {
      await Promise.all(this._pendingDeleteOperations);
    } catch (error) {
      console.error(
        '[BrowserSWFileSystem] Error while deleting files in IndexedDB. Ignoring.',
        error
      );
    }

    try {
      console.log(
        `[BrowserSWFileSystem] Storing ${
          this._pendingFiles.length
        } files in IndexedDB for preview...`
      );

      let totalBytes = 0;
      const uploadPromises = this._pendingFiles.map(async file => {
        const fullPath = `/${file.path}`;
        const encoder = new TextEncoder();
        const bytes = encoder.encode(file.content).buffer;

        totalBytes += bytes.byteLength;

        await putFile(fullPath, bytes, file.contentType);
      });

      await Promise.all(uploadPromises);

      console.log(
        `[BrowserSWFileSystem] Successfully stored all ${
          this._pendingFiles.length
        } preview files in IndexedDB (${Math.ceil(totalBytes / 1000)} kB).`
      );
    } catch (error) {
      // A service worker may be unavailable (or unable to store the preview):
      // the preview can still be loaded from the files written to the device.
      if (this._nativeFilesWritten > 0) {
        console.warn(
          "[BrowserSWFileSystem] Can't store all files in IndexedDB, using the files written on the device:",
          error
        );
        return;
      }
      console.error(
        "[BrowserSWFileSystem] Can't store all files in IndexedDB:",
        error
      );
      throw error;
    }
  };

  /**
   * Writes the files queued for the native storage (Android application).
   * These writes are synchronous, so the preview can be displayed as soon as
   * the export is done.
   */
  writePendingNativeFiles = (): void => {
    if (!this._nativeBridge || !this._pendingNativeFiles.length) return;

    let failures = 0;
    this._pendingNativeFiles.forEach(({ path, content }) => {
      if (!writePreviewFileToDevice(path, content)) failures++;
    });

    this._nativeFilesWritten += this._pendingNativeFiles.length - failures;
    console.log(
      `[BrowserSWFileSystem] Wrote ${this._pendingNativeFiles.length -
        failures} preview files to the device storage (${failures} failed).`
    );
    this._pendingNativeFiles = [];
  };

  mkDir = (path: string) => {
    // Assume required directories always exist in a virtual file system.
  };

  dirExists = (path: string): any => {
    // Assume required directories always exist.
    return true;
  };

  clearDir = (path: string) => {
    console.info(`[BrowserSWFileSystem] Clearing directory: ${path}...`);
    const relativePath = path.replace(this.rootUrl, '');
    const normalizedPrefix = relativePath.startsWith('/')
      ? relativePath
      : `/${relativePath}`;
    const prefixWithTrailingSlash = normalizedPrefix.endsWith('/')
      ? normalizedPrefix
      : `${normalizedPrefix}/`;
    this._pendingDeleteOperations.push(
      deleteFilesWithPrefix(prefixWithTrailingSlash)
    );
    if (this._nativeBridge) {
      try {
        this._nativeBridge.clearPreviewFiles(prefixWithTrailingSlash);
      } catch (error) {
        console.warn(
          '[BrowserSWFileSystem] Unable to clear the device preview directory:',
          error
        );
      }
    }
  };

  getTempDir = (): any => {
    return '/virtual-unused-tmp-dir';
  };

  fileNameFrom = (fullpath: string): any => {
    if (isURL(fullpath)) return fullpath;
    return path.basename(fullpath);
  };

  dirNameFrom = (fullpath: string): any => {
    if (isURL(fullpath)) return '';
    return path.dirname(fullpath);
  };

  makeAbsolute = (filename: string, baseDirectory: string): any => {
    if (isURL(filename)) return filename;

    if (!this.isAbsolute(baseDirectory))
      baseDirectory = path.resolve(baseDirectory);

    if (isURL(baseDirectory)) {
      return baseDirectory + '/' + filename;
    }

    return path.resolve(baseDirectory, path.normalize(filename));
  };

  makeRelative = (filename: string, baseDirectory: string): any => {
    if (isURL(filename)) return filename;
    return path.relative(baseDirectory, path.normalize(filename));
  };

  isAbsolute = (fullpath: string): any => {
    if (isURL(fullpath)) return true;
    if (fullpath.length === 0) return true;
    return (
      (fullpath.length > 0 && fullpath.charAt(0) === '/') ||
      (fullpath.length > 1 && fullpath.charAt(1) === ':')
    );
  };

  copyFile = (source: string, dest: string): any => {
    // URLs are not copied, just tracked.
    if (isURL(source)) {
      this._allCopiedExternalUrls.add(source);
      return true;
    }

    console.warn(
      '[BrowserSWFileSystem] Copy not done from',
      source,
      'to',
      dest
    );
    return true;
  };

  writeToFile = (fullPath: string, contents: string): any => {
    // Remove the base URL to get the relative path
    const relativePath = fullPath.replace(this.rootUrl, '');
    const contentType = getContentType(fullPath);

    // Queue the file to be written to IndexedDB
    this._pendingFiles.push({
      path: relativePath,
      content: contents,
      contentType,
    });

    // Also write it to the device storage when running in the Android
    // application, so that previews do not depend on a service worker.
    if (this._nativeBridge) {
      // Paths below the preview directory start with a slash, like the URLs
      // the WebView requests.
      this._pendingNativeFiles.push({
        path: relativePath.startsWith('/') ? relativePath : `/${relativePath}`,
        content: contents,
      });
    }

    return true;
  };

  readFile = (file: string): any => {
    if (!!this._indexedFilesContent[file])
      return this._indexedFilesContent[file].text;

    console.error(
      `[BrowserSWFileSystem] Unknown file ${file}, returning an empty string`
    );
    return '';
  };

  readDir = (path: string, ext: string): any => {
    ext = ext.toUpperCase();
    var output = new gd.VectorString();

    // Simulate ReadDir by returning all external URLs
    // with the filename matching the extension.
    this._allCopiedExternalUrls.forEach(url => {
      const upperCaseUrl = url.toUpperCase();
      if (upperCaseUrl.indexOf(ext) === upperCaseUrl.length - ext.length) {
        output.push_back(url);
      }
    });

    return output;
  };

  fileExists = (filename: string): any => {
    if (isURL(filename)) return true;

    // Assume all files asked for exist.
    return true;
  };
}
