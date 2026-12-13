// @flow
import Window from '../Utils/Window';
import { getIDEVersionWithHash } from '../Version';

type FileSet =
  | 'preview'
  | 'cordova'
  | 'electron'
  | 'web'
  | 'cocos2d-js'
  | 'facebook-instant-games';

const filesToDownload: { [FileSet]: Array<string> } = {
  preview: ['/Runtime/index.html'],
  web: ['/Runtime/index.html', '/Runtime/Electron/LICENSE.GDevelop.txt'],
  'cocos2d-js': [
    '/Runtime/Cocos2d/cocos2d-js-v3.10.js',
    '/Runtime/Cocos2d/index.html',
    '/Runtime/Cocos2d/main.js',
    '/Runtime/Cocos2d/project.json',
  ],
  'facebook-instant-games': [
    '/Runtime/FacebookInstantGames/fbapp-config.json',
    '/Runtime/FacebookInstantGames/index.html',
  ],
  cordova: [
    '/Runtime/Cordova/www/index.html',
    '/Runtime/Cordova/www/LICENSE.GDevelop.txt',
    '/Runtime/Cordova/config.xml',
    '/Runtime/Cordova/package.json',
  ],
  electron: [
    '/Runtime/index.html',
    '/Runtime/Electron/main.js',
    '/Runtime/Electron/package.json',
    '/Runtime/Electron/LICENSE.GDevelop.txt',
  ],
};

/**
 * The GDJS runtime can be shipped with the application itself (in the `GDJS`
 * folder of the build, see `copy-GDJS-Runtime-to-build.js`). This is what
 * allows previews and exports to work without any connection, and with a
 * version of the game engine that is guaranteed to match the editor.
 */
const getBundledGDJSRoot = (): string => `${window.location.origin}/GDJS`;

/**
 * Check that a GDJS runtime is really served by this application (and not,
 * for example, the application page itself returned for an unknown URL).
 */
const hasBundledGDJSRuntime = async (): Promise<boolean> => {
  try {
    const response = await fetch(`${getBundledGDJSRoot()}/Runtime/index.html`, {
      cache: 'no-store',
    });
    if (!response.ok) return false;
    const text = await response.text();
    // This placeholder is replaced by the game engine files when a game is
    // exported: its presence means this is a GDJS runtime template.
    return text.indexOf('GDJS_CODE_FILES') !== -1;
  } catch (error) {
    return false;
  }
};

const downloadFiles = (
  gdjsRoot: string,
  fileSet: FileSet
): Promise<Array<{ filePath: string, text: string }>> => {
  return Promise.all(
    filesToDownload[fileSet].map(relativeFilePath => {
      const url = gdjsRoot + relativeFilePath;

      // Don't do any caching, rely on the browser cache only.
      return fetch(url).then(response => {
        if (!response.ok) {
          console.error(`Error while downloading "${url}"`, response);
          throw new Error(
            `Error while downloading "${url}" (status: ${response.status})`
          );
        }
        return response.text().then(text => ({
          filePath: url,
          text,
        }));
      });
    })
  );
};

const getGDJSRoots = async (): Promise<Array<string>> => {
  const gdjsRoots = [];

  if (Window.isDev()) {
    gdjsRoots.push(
      window.location.hostname === 'localhost'
        ? // Served by `watch-serve-GDJS-runtime.js` when running the IDE locally.
          `http://localhost:5002`
        : // On a deployed development build (e.g. editor-dev), use the runtime
          // bundled with the build (see `copy-GDJS-Runtime-to-build.js`).
          // Fetching localhost from a public origin would trigger the browser
          // "Local Network Access" permission prompt and fail for anyone
          // not running a local server.
          getBundledGDJSRoot()
    );
  } else if (await hasBundledGDJSRuntime()) {
    // Prefer the runtime shipped with this application: it matches the editor
    // and doesn't require any connection.
    gdjsRoots.push(getBundledGDJSRoot());
  }

  // Get GDJS for this version from the GDevelop servers, as a fallback (or as
  // the only source when no runtime is shipped with the application). If you
  // updated the version, run `newIDE/web-app/scripts/deploy-GDJS-Runtime`.
  gdjsRoots.push(
    `https://resources.gdevelop-app.com/GDJS-${getIDEVersionWithHash()}`
  );

  return gdjsRoots;
};

export const findGDJS = async (
  fileSet: FileSet
): Promise<{|
  gdjsRoot: string,
  filesContent: Array<{ filePath: string, text: string }>,
|}> => {
  const gdjsRoots = await getGDJSRoots();
  let lastError = null;

  for (const gdjsRoot of gdjsRoots) {
    try {
      const filesContent = await downloadFiles(gdjsRoot, fileSet);
      return {
        gdjsRoot,
        filesContent,
      };
    } catch (error) {
      lastError = error;
      if (gdjsRoots.length > 1) {
        console.warn(
          `Unable to get the game engine from "${gdjsRoot}", trying another location.`,
          error
        );
      }
    }
  }

  throw lastError || new Error('Unable to find the game engine.');
};
