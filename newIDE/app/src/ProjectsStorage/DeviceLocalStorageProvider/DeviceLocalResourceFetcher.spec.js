// @flow
import { embedUrlResourcesInDeviceProject } from './DeviceLocalResourceFetcher';

// The tests of the app run in the "node" environment, which has neither Blob
// nor FileReader: use the Node implementation of Blob and the minimal part of
// the FileReader API used to convert a Blob to a data URL.
if (typeof Blob === 'undefined') {
  // $FlowFixMe[prop-missing]
  global.Blob = require('buffer').Blob;
}

if (typeof FileReader === 'undefined') {
  // $FlowFixMe[prop-missing]
  global.FileReader = class FileReaderPolyfill {
    constructor() {
      this.result = null;
      this.onload = null;
      this.onerror = null;
    }

    readAsDataURL(blob: Blob) {
      blob
        .arrayBuffer()
        .then((buffer: ArrayBuffer) => {
          const base64 = Buffer.from(buffer).toString('base64');
          this.result = `data:${blob.type ||
            'application/octet-stream'};base64,${base64}`;
          if (this.onload) this.onload();
        })
        .catch((error: Error) => {
          if (this.onerror) this.onerror(error);
        });
    }
  };
}

const createFakeResource = (name: string, file: string) => {
  const resource = {
    name,
    file,
    getName: () => resource.name,
    getFile: () => resource.file,
    setFile: (newFile: string) => {
      resource.file = newFile;
    },
  };
  return resource;
};

const createFakeProject = (resources: Array<any>) => ({
  getResourcesManager: () => ({
    getAllResourceNames: () => ({
      toJSArray: () => resources.map(resource => resource.name),
    }),
    getResource: (name: string) =>
      resources.find(resource => resource.name === name),
  }),
});

const noopProgress = () => {};

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

describe('embedUrlResourcesInDeviceProject', () => {
  it('embeds URL resources as data URLs', async () => {
    const fetchedUrls = [];
    // $FlowFixMe[incompatible-type]
    global.fetch = (url: string) => {
      fetchedUrls.push(url);
      return Promise.resolve({
        ok: true,
        status: 200,
        blob: () => Promise.resolve(new Blob(['image'], { type: 'image/png' })),
      });
    };

    const resource = createFakeResource(
      'Player',
      'https://example.com/player.png'
    );
    const project = createFakeProject([resource]);

    const { erroredResources } = await embedUrlResourcesInDeviceProject({
      // $FlowFixMe[incompatible-type]
      project,
      onProgress: noopProgress,
    });

    expect(erroredResources).toEqual([]);
    // The downloader adds a parameter to avoid CORS issues with the browser
    // cache (see `downloadUrlsToBlobs`).
    expect(fetchedUrls).toEqual([
      'https://example.com/player.png?gdUsage=export',
    ]);
    expect(resource.file.indexOf('data:image/png;base64,')).toBe(0);
  });

  it('leaves resources already embedded in the project untouched', async () => {
    let fetchCount = 0;
    // $FlowFixMe[incompatible-type]
    global.fetch = () => {
      fetchCount++;
      return Promise.reject(new Error('Should not be called.'));
    };

    const dataUrl = 'data:image/png;base64,cG5n';
    const resource = createFakeResource('Player', dataUrl);
    const project = createFakeProject([resource]);

    const { erroredResources } = await embedUrlResourcesInDeviceProject({
      // $FlowFixMe[incompatible-type]
      project,
      onProgress: noopProgress,
    });

    expect(erroredResources).toEqual([]);
    expect(fetchCount).toBe(0);
    expect(resource.file).toBe(dataUrl);
  });

  it('reports resources that cannot be read from the device', async () => {
    global.fetch = originalFetch;
    const resource = createFakeResource('Player', 'assets/player.png');
    const project = createFakeProject([resource]);

    const { erroredResources } = await embedUrlResourcesInDeviceProject({
      // $FlowFixMe[incompatible-type]
      project,
      onProgress: noopProgress,
    });

    expect(erroredResources.length).toBe(1);
    expect(erroredResources[0].resourceName).toBe('Player');
    expect(resource.file).toBe('assets/player.png');
  });

  it('reports resources that cannot be downloaded', async () => {
    // $FlowFixMe[incompatible-type]
    global.fetch = () => Promise.resolve({ ok: false, status: 403 });

    const resource = createFakeResource(
      'Player',
      'https://example.com/player.png'
    );
    const project = createFakeProject([resource]);

    const { erroredResources } = await embedUrlResourcesInDeviceProject({
      // $FlowFixMe[incompatible-type]
      project,
      onProgress: noopProgress,
    });

    expect(erroredResources.length).toBe(1);
    expect(erroredResources[0].resourceName).toBe('Player');
    expect(erroredResources[0].error.message).toContain('403');
    expect(resource.file).toBe('https://example.com/player.png');
  });
});
