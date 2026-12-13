// @flow
/**
 * Build a self-contained, single-file version of an exported HTML5 game.
 *
 * Why: a normal HTML5 export is a folder of files. Browsers refuse to load
 * files (resources, scripts) through `fetch`/XHR from a `file://` page, and on
 * Android an exported game opened from the device storage doesn't have a web
 * server. A single HTML file with the runtime, the game data and all the
 * resources embedded as data URLs has no such problem: it can be opened
 * directly from the device storage (or a `file://` URL) and works offline,
 * with no server and no CDN.
 *
 * The existing in-editor preview is not touched: this only post-processes the
 * files produced by the HTML5 export.
 */

export type OfflineExportFile = {|
  filePath: string,
  text: string,
|};

export type OfflineExportBlobFile = {|
  filePath: string,
  blob: Blob,
|};

const normalizePath = (filePath: string): string =>
  filePath.replace(/^\/+/, '').replace(/^export\//, '');

const getRelativePath = (filePath: string): string => {
  const normalized = normalizePath(filePath);
  const indexHtmlDirectory = normalized.endsWith('index.html')
    ? normalized.substring(0, normalized.length - 'index.html'.length)
    : '';
  return normalized.substring(indexHtmlDirectory.length);
};

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const convertBlobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () =>
      reject(reader.error || new Error('Unable to read an exported file.'));
    reader.readAsDataURL(blob);
  });

/**
 * This small script is kept at the end of the file so that it can be reviewed:
 * it maps the paths of the resources of the game to the data URLs embedded in
 * this file, and answers the requests of the game runtime from them, in case a
 * resource path was built at runtime (and so could not be replaced by its data
 * URL when building this file).
 */
const buildAssetShimScript = (assetMap: { [string]: string }): string => `
<script>
(function () {
  var assets = ${JSON.stringify(assetMap)};
  function findAsset(url) {
    if (typeof url !== 'string' || !url) return null;
    var cleaned = url.split('?')[0].split('#')[0];
    if (assets[cleaned]) return assets[cleaned];
    var withoutLeading = cleaned.replace(/^\\/+/, '');
    if (assets[withoutLeading]) return assets[withoutLeading];
    var relativeToResources = withoutLeading.replace(/^.*(res\\/)/, '$1');
    if (assets[relativeToResources]) return assets[relativeToResources];
    var baseName = withoutLeading.substring(withoutLeading.lastIndexOf('/') + 1);
    return assets[baseName] || null;
  }
  var originalFetch = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : input && input.url;
    var dataUrl = findAsset(url);
    if (dataUrl && originalFetch) {
      return originalFetch.call(window, dataUrl, init);
    }
    return originalFetch ? originalFetch.apply(window, arguments) : Promise.reject(new Error('fetch is not available'));
  };
  var OriginalXHR = window.XMLHttpRequest;
  if (OriginalXHR && OriginalXHR.prototype) {
    var originalOpen = OriginalXHR.prototype.open;
    var originalSend = OriginalXHR.prototype.send;
    OriginalXHR.prototype.open = function (method, url) {
      this.__offlineAssetUrl = url;
      return originalOpen.apply(this, arguments);
    };
    OriginalXHR.prototype.send = function () {
      var self = this;
      var dataUrl = findAsset(self.__offlineAssetUrl);
      if (!dataUrl) return originalSend.apply(self, arguments);
      var request = new OriginalXHR();
      originalOpen.call(request, 'GET', dataUrl, true);
      if (self.responseType) request.responseType = self.responseType;
      request.onload = function () {
        try {
          Object.defineProperty(self, 'readyState', { value: 4, configurable: true });
          Object.defineProperty(self, 'status', { value: 200, configurable: true });
          Object.defineProperty(self, 'response', { value: request.response, configurable: true });
          Object.defineProperty(self, 'responseText', {
            value: request.responseType && request.responseType !== 'text' ? '' : request.responseText,
            configurable: true,
          });
          if (self.onreadystatechange) self.onreadystatechange();
          if (self.onload) self.onload();
        } catch (error) {
          if (self.onerror) self.onerror(error);
        }
      };
      request.onerror = function () {
        if (self.onerror) self.onerror();
      };
      request.send();
    };
  }
})();
</script>
`;

export type OfflineGameBuildResult = {|
  html: string,
  embeddedResourceCount: number,
  totalSize: number,
  warnings: Array<string>,
|};

const MAX_EMBEDDED_SIZE = 200 * 1024 * 1024;

/**
 * Build the single HTML file. Returns the content of the file, ready to be
 * added to the export archive.
 */
export const buildOfflineGameHtml = async ({
  textFiles,
  blobFiles,
  onProgress,
}: {|
  textFiles: Array<OfflineExportFile>,
  blobFiles: Array<OfflineExportBlobFile>,
  onProgress?: (progress: number, message: string) => void,
|}): Promise<OfflineGameBuildResult> => {
  const warnings = [];

  const indexHtmlFile = textFiles.find(file =>
    normalizePath(file.filePath).endsWith('index.html')
  );
  if (!indexHtmlFile) {
    throw new Error('The exported game does not contain an index.html file.');
  }

  const textFilesByRelativePath: { [string]: string } = {};
  textFiles.forEach(file => {
    textFilesByRelativePath[getRelativePath(file.filePath)] = file.text;
  });

  // 1. Embed all the resources as data URLs.
  const assetMap: { [string]: string } = {};
  let totalSize = indexHtmlFile.text.length;
  for (let index = 0; index < blobFiles.length; index++) {
    const blobFile = blobFiles[index];
    if (onProgress) {
      onProgress(
        index / Math.max(1, blobFiles.length),
        `Embedding ${getRelativePath(blobFile.filePath)}...`
      );
    }
    const relativePath = getRelativePath(blobFile.filePath);
    try {
      const dataUrl = await convertBlobToDataUrl(blobFile.blob);
      assetMap[relativePath] = dataUrl;
      totalSize += dataUrl.length;
    } catch (error) {
      warnings.push(`The file "${relativePath}" could not be embedded.`);
    }
  }
  if (totalSize > MAX_EMBEDDED_SIZE) {
    warnings.push(
      'This game is very big: the single offline file may be too large to be opened by some browsers.'
    );
  }

  // 2. Inline the scripts and stylesheets referenced by the page.
  let html = indexHtmlFile.text;

  const scriptsToInline: Array<{ path: string, content: string }> = [];
  html = html.replace(
    /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
    (match, src) => {
      if (/^(https?:)?\/\//i.test(src)) {
        warnings.push(
          `The script "${src}" is loaded from the internet and was not embedded.`
        );
        return match;
      }
      const relativePath = getRelativePath(src);
      const content = textFilesByRelativePath[relativePath];
      if (content === undefined) return match;
      scriptsToInline.push({ path: relativePath, content });
      return `<!-- inlined: ${relativePath} -->`;
    }
  );

  const stylesToInline: Array<{ path: string, content: string }> = [];
  html = html.replace(
    /<link\b[^>]*\brel=["']stylesheet["'][^>]*\bhref=["']([^"']+)["'][^>]*>/gi,
    (match, href) => {
      if (/^(https?:)?\/\//i.test(href)) {
        warnings.push(
          `The stylesheet "${href}" is loaded from the internet and was not embedded.`
        );
        return match;
      }
      const relativePath = getRelativePath(href);
      const content = textFilesByRelativePath[relativePath];
      if (content === undefined) return match;
      stylesToInline.push({ path: relativePath, content });
      return `<!-- inlined: ${relativePath} -->`;
    }
  );

  // Other files linked by the page (icons, manifests) can't be kept inside a
  // single file: remove them (they are not needed to play).
  html = html.replace(
    /<link\b[^>]*\brel=["'](manifest|icon|apple-touch-icon|shortcut icon)["'][^>]*>/gi,
    ''
  );

  if (onProgress) onProgress(0.5, 'Embedding the game runtime...');

  // 3. Replace, in the scripts and in the page, the paths of the resources by
  // their data URL. This makes the game load its resources directly, without
  // any request - which is what allows the game to work from a local file.
  const replaceResourcePaths = (text: string): string => {
    let result = text;
    Object.keys(assetMap).forEach(resourcePath => {
      if (!resourcePath) return;
      const pattern = new RegExp(
        `(["'\`])${escapeRegExp(resourcePath)}(["'\`])`,
        'g'
      );
      result = result.replace(pattern, (match, before, after) => {
        return `${before}${assetMap[resourcePath]}${after}`;
      });
    });
    return result;
  };

  const inlinedScriptsContent = scriptsToInline
    .map(({ path, content }) => {
      const safeContent = replaceResourcePaths(content).replace(
        /<\/script>/gi,
        '<\\/script>'
      );
      return `<!-- ${path} -->\n<script>\n${safeContent}\n</script>`;
    })
    .join('\n');

  const inlinedStylesContent = stylesToInline
    .map(
      ({ path, content }) =>
        `<!-- ${path} -->\n<style>\n${replaceResourcePaths(content)}\n</style>`
    )
    .join('\n');

  // Put the inlined scripts and styles where the first inlined script was,
  // keeping the order of the page.
  const insertionPoint = html.indexOf('<!-- inlined:');
  if (insertionPoint !== -1) {
    html =
      html.substring(0, insertionPoint) +
      inlinedStylesContent +
      '\n' +
      inlinedScriptsContent +
      '\n' +
      html.substring(insertionPoint);
  } else {
    // Fallback: add everything before the end of the head.
    html = html.replace(
      '</head>',
      `${inlinedStylesContent}\n${inlinedScriptsContent}\n</head>`
    );
  }
  html = html.replace(/<!-- inlined: [^>]*-->/g, '');

  // 4. Replace any remaining resource path in the page itself.
  // This must be done *before* adding the shim: the shim maps the original
  // resource paths to the embedded data URLs, so its keys must be kept as-is.
  html = replaceResourcePaths(html);

  // 5. Add the resource shim, before the game is started.
  const shim = buildAssetShimScript(assetMap);
  if (html.indexOf('</body>') !== -1) {
    html = html.replace('</body>', `${shim}\n</body>`);
  } else {
    html += shim;
  }

  html = html.replace(
    '<head>',
    `<head>\n<!-- Self-contained offline build generated by GDevelop. All the runtime, game data and resources are embedded in this file. -->`
  );

  if (onProgress) onProgress(1, 'Offline game file ready.');

  return {
    html,
    embeddedResourceCount: Object.keys(assetMap).length,
    totalSize: html.length,
    warnings,
  };
};
