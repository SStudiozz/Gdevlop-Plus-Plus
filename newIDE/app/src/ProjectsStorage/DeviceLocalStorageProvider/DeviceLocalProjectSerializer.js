// @flow
/**
 * Serialization helpers for projects saved on the device.
 *
 * A project saved on the device must not depend on any external file: all the
 * resources (images, audio, fonts, 3D models...) are stored inside the project
 * JSON document as data URLs. This way, opening a project later - even without
 * any network connection - restores the complete project: scenes, objects,
 * behaviors, events, variables, extensions and all their resources.
 */
import { initializeZipJs } from '../../Utils/Zip.js';
import { sanitizeFilename } from '../../Utils/Filename';
import { isURL } from '../../ResourcesList/ResourceUtils';

export type InlinedProject = {|
  projectJson: string,
  inlinedResourceCount: number,
  alreadyEmbeddedResourceCount: number,
  failedResourceNames: Array<string>,
|};

/**
 * Data URLs of the resources already read during this session. Saving a
 * project again (including autosaves) doesn't have to read the resources
 * again, which keeps saving fast even for projects with big resources.
 */
const embeddedResourceCache: Map<string, string> = new Map();

const mimeTypeToExtension: { [string]: string } = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/webm': 'webm',
  'font/ttf': 'ttf',
  'font/otf': 'otf',
  'font/woff': 'woff',
  'font/woff2': 'woff2',
  'application/json': 'json',
  'model/gltf+json': 'gltf',
  'model/gltf-binary': 'glb',
};

const getExtensionFromMimeType = (mimeType: string): string => {
  const normalizedMimeType = (mimeType || '').split(';')[0].trim();
  return mimeTypeToExtension[normalizedMimeType] || '';
};

const getExtensionFromFilename = (filename: string): string => {
  const match = /\.([a-zA-Z0-9]+)(?:\?|#|$)/.exec(filename);
  return match ? match[1].toLowerCase() : '';
};

export const convertDataUrlToBlob = (dataUrl: string): Blob => {
  const parts = dataUrl.split(',');
  if (parts.length < 2) throw new Error('Invalid data URL.');
  const header = parts[0];
  const isBase64 = header.indexOf(';base64') !== -1;
  const mimeType =
    header.substring(5, header.indexOf(';')) || 'application/octet-stream';
  const content = parts.slice(1).join(',');

  if (!isBase64) {
    return new Blob([decodeURIComponent(content)], { type: mimeType });
  }

  const binary = window.atob(content);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
};

const convertBlobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () =>
      reject(reader.error || new Error('Unable to read a resource file.'));
    reader.readAsDataURL(blob);
  });

const getProjectResources = (projectContent: Object): Array<Object> => {
  if (
    projectContent &&
    projectContent.resources &&
    Array.isArray(projectContent.resources.resources)
  ) {
    return projectContent.resources.resources;
  }
  return [];
};

/**
 * Replace every resource file that is not already embedded by a data URL
 * containing the content of the resource. Resources that can't be read are
 * left untouched and reported, so that the user can be warned instead of
 * silently losing them.
 */
export const inlineProjectResources = async (
  projectJson: string,
  {
    onProgress,
  }: {|
    onProgress?: (progress: number, message: string) => void,
  |} = {}
): Promise<InlinedProject> => {
  let projectContent: Object;
  try {
    projectContent = JSON.parse(projectJson);
  } catch (error) {
    throw new Error('The project could not be serialized correctly.');
  }

  const resources = getProjectResources(projectContent);
  const failedResourceNames = [];
  let inlinedResourceCount = 0;
  let alreadyEmbeddedResourceCount = 0;

  for (let index = 0; index < resources.length; index++) {
    const resource = resources[index];
    const file =
      resource && typeof resource.file === 'string' ? resource.file : '';
    if (onProgress) {
      onProgress(
        index / Math.max(1, resources.length),
        `Storing ${resource && resource.name ? resource.name : 'resource'}...`
      );
    }
    if (!file) continue;

    if (file.startsWith('data:')) {
      alreadyEmbeddedResourceCount++;
      continue;
    }

    const cachedDataUrl = embeddedResourceCache.get(file);
    if (cachedDataUrl) {
      resource.file = cachedDataUrl;
      alreadyEmbeddedResourceCount++;
      continue;
    }

    try {
      const response = await fetch(file);
      if (!response.ok && !isURL(file)) {
        // A relative path that can't be read from this application: the file
        // was probably stored outside of the project. Keep it as is.
        failedResourceNames.push(resource.name || file);
        continue;
      }
      if (!response.ok) {
        failedResourceNames.push(resource.name || file);
        continue;
      }
      const blob = await response.blob();
      if (!blob || blob.size === 0) {
        failedResourceNames.push(resource.name || file);
        continue;
      }
      const dataUrl = await convertBlobToDataUrl(blob);
      embeddedResourceCache.set(file, dataUrl);
      resource.file = dataUrl;
      inlinedResourceCount++;
    } catch (error) {
      console.warn(
        `Unable to store the resource "${resource.name ||
          file}" inside the project:`,
        error
      );
      failedResourceNames.push(resource.name || file);
    }
  }

  if (onProgress) onProgress(1, 'Project ready to be saved.');

  return {
    projectJson: JSON.stringify(projectContent),
    inlinedResourceCount,
    alreadyEmbeddedResourceCount,
    failedResourceNames,
  };
};

const getResourceExtension = (resource: Object, mimeType: string): string => {
  const name = typeof resource.name === 'string' ? resource.name : '';
  const extensionFromName = getExtensionFromFilename(name);
  if (extensionFromName) return extensionFromName;
  const userSpecified = resource.userSpecifiedRelativePath;
  if (typeof userSpecified === 'string') {
    const extension = getExtensionFromFilename(userSpecified);
    if (extension) return extension;
  }
  return getExtensionFromMimeType(mimeType) || 'bin';
};

export type ProjectArchive = {|
  blob: Blob,
  /** The project JSON, with resources pointing to the files of the archive. */
  projectJson: string,
  exportedResourceCount: number,
|};

/**
 * Build a ZIP archive containing the project file and all its resources as
 * separate files, like a project stored in a folder. This archive can be kept
 * as a backup, opened by another installation of GDevelop or unzipped to be
 * hosted/published.
 */
export type ProjectFile = {|
  /** Path inside the project folder, for example "assets/hero.png". */
  path: string,
  blob: Blob,
|};

export type ProjectFiles = {|
  files: Array<ProjectFile>,
  /** The project JSON, with resources pointing to the files of the list. */
  projectJson: string,
  exportedResourceCount: number,
|};

/**
 * Splits a project into its project file and its resources, as separate files
 * whose path is relative to the project folder. Resources stored as data URLs
 * are written as real files: the project can then be browsed, downloaded or
 * saved in a cloud folder of the user (Google Drive).
 */
export const createProjectFiles = async (
  projectJson: string,
  {
    onProgress,
  }: {|
    onProgress?: (progress: number, message: string) => void,
  |} = {}
): Promise<ProjectFiles> => {
  const projectContent = JSON.parse(projectJson);
  const resources = getProjectResources(projectContent);

  const files: Array<ProjectFile> = [];
  const usedPaths = new Set();

  for (let index = 0; index < resources.length; index++) {
    const resource = resources[index];
    const file =
      resource && typeof resource.file === 'string' ? resource.file : '';
    if (onProgress) {
      onProgress(
        index / Math.max(1, resources.length),
        `Exporting ${resource && resource.name ? resource.name : 'resource'}...`
      );
    }
    if (!file) continue;

    let blob: ?Blob = null;
    let mimeType = '';
    try {
      if (file.startsWith('data:')) {
        blob = convertDataUrlToBlob(file);
        mimeType = blob.type;
      } else {
        const response = await fetch(file);
        if (response.ok) {
          blob = await response.blob();
          mimeType = blob.type;
        }
      }
    } catch (error) {
      console.warn(`Unable to export the resource "${resource.name}":`, error);
    }

    if (!blob) {
      // Keep the original path: the resource can't be included.
      continue;
    }

    const extension = getResourceExtension(resource, mimeType);
    const baseName = sanitizeFilename(
      (resource.name || `resource-${index}`).replace(/\.[a-zA-Z0-9]+$/, '')
    );
    let path = `assets/${baseName}.${extension}`;
    let suffix = 1;
    while (usedPaths.has(path)) {
      path = `assets/${baseName}-${suffix}.${extension}`;
      suffix++;
    }
    usedPaths.add(path);
    files.push({ path, blob });
    resource.file = path;
  }

  const projectFile = JSON.stringify(projectContent, null, 2);
  files.unshift({
    path: 'game.json',
    blob: new Blob([projectFile], { type: 'application/json' }),
  });

  if (onProgress) onProgress(1, 'Project ready.');
  return {
    files,
    projectJson: projectFile,
    exportedResourceCount: files.length - 1,
  };
};

/**
 * Build a ZIP archive containing the project file and all its resources as
 * separate files, like a project stored in a folder. This archive can be kept
 * as a backup, opened by another installation of GDevelop or unzipped to be
 * hosted/published.
 */
export const createProjectArchive = async (
  projectJson: string,
  {
    onProgress,
  }: {|
    onProgress?: (progress: number, message: string) => void,
  |} = {}
): Promise<ProjectArchive> => {
  const {
    files,
    projectJson: archivedProjectJson,
    exportedResourceCount,
  } = await createProjectFiles(projectJson, { onProgress });

  const zipJs: ZipJs = await initializeZipJs();
  const archiveBlob: Blob = await new Promise((resolve, reject) => {
    // $FlowFixMe[invalid-constructor]
    zipJs.createWriter(
      new zipJs.BlobWriter('application/zip'),
      zipWriter => {
        let currentIndex = 0;
        const addNextFile = () => {
          if (currentIndex >= files.length) {
            zipWriter.close(resolve);
            return;
          }
          const { path, blob } = files[currentIndex];
          currentIndex++;
          // $FlowFixMe[invalid-constructor]
          const reader = new zipJs.BlobReader(blob);
          zipWriter.add(path, reader, addNextFile, () => {
            console.warn(`Unable to add ${path} to the archive.`);
            addNextFile();
          });
        };
        addNextFile();
      },
      error => {
        console.error('Unable to create the project archive:', error);
        reject(
          new Error('The project archive could not be created on this device.')
        );
      }
    );
  });

  if (onProgress) onProgress(1, 'Archive ready.');
  return {
    blob: archiveBlob,
    projectJson: archivedProjectJson,
    exportedResourceCount,
  };
};

/**
 * Read a project file chosen by the user: either a GDevelop project JSON
 * (.json/.gdevelop) or an archive (.zip) containing a game.json file.
 */
export const readProjectFileContent = async (file: File): Promise<Object> => {
  const isZip = /\.zip$/i.test(file.name) || file.type === 'application/zip';

  let text: string;
  if (isZip) {
    const zipJs: ZipJs = await initializeZipJs();
    text = await new Promise((resolve, reject) => {
      // $FlowFixMe[invalid-constructor]
      zipJs.createReader(
        new zipJs.BlobReader(file),
        zipReader => {
          zipReader.getEntries(entries => {
            const projectEntry =
              entries.find(entry => /(^|\/)game\.json$/.test(entry.filename)) ||
              entries.find(entry => /\.(json|gdevelop)$/i.test(entry.filename));
            if (!projectEntry) {
              reject(
                new Error(
                  'This archive does not contain a GDevelop project file.'
                )
              );
              return;
            }
            // $FlowFixMe[invalid-constructor]
            projectEntry.getData(new zipJs.TextWriter(), resolve);
          });
        },
        error => {
          reject(
            new Error(
              'This file could not be opened as a project archive. Check that it is a valid ZIP file.'
            )
          );
        }
      );
    });
  } else {
    text = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () =>
        reject(reader.error || new Error('Unable to read this file.'));
      reader.readAsText(file);
    });
  }

  let content: Object;
  try {
    content = JSON.parse(text);
  } catch (error) {
    throw new Error(
      'This file is not a valid GDevelop project (invalid JSON).'
    );
  }
  if (!content || !content.gdVersion || !content.properties) {
    throw new Error('This file is not a GDevelop project.');
  }
  return content;
};

export const getProjectNameFromContent = (content: Object): string => {
  const name =
    content && content.properties && content.properties.name
      ? String(content.properties.name)
      : '';
  return name.trim() || 'Imported project';
};
