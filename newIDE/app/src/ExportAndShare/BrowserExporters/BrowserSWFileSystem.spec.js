// @flow
import BrowserSWFileSystem from './BrowserSWFileSystem';
import {
  deleteFilesWithPrefix,
  putFile,
} from './BrowserSWPreviewLauncher/BrowserSWPreviewIndexedDB';

// IndexedDB does not exist in the Node test environment: the service worker
// storage is mocked so that only the native writing is tested.
jest.mock('./BrowserSWPreviewLauncher/BrowserSWPreviewIndexedDB', () => ({
  putFile: jest.fn(() => Promise.resolve()),
  deleteFilesWithPrefix: jest.fn(() => Promise.resolve(0)),
}));

const PREVIEW_ROOT_URL =
  'https://appassets.androidplatform.net/browser_sw_preview/';

const makeNativeBridge = () => ({
  writePreviewFile: jest.fn(() => 'ok'),
  clearPreviewFiles: jest.fn(() => 'ok'),
});

describe('BrowserSWFileSystem', () => {
  beforeEach(() => {
    // $FlowFixMe - mocked functions.
    putFile.mockClear();
    // $FlowFixMe - mocked functions.
    deleteFilesWithPrefix.mockClear();
  });

  afterEach(() => {
    // $FlowFixMe - the native bridge only exists in the Android application.
    delete global.window;
  });

  it('writes preview files to the device storage when a native bridge exists', async () => {
    const nativeBridge = makeNativeBridge();
    // $FlowFixMe - simulate the Android application.
    global.window = { GDevelopNative: nativeBridge };

    const fileSystem = new BrowserSWFileSystem({
      filesContent: [],
      rootUrl: PREVIEW_ROOT_URL,
    });
    fileSystem.writeToFile(
      `${PREVIEW_ROOT_URL}1/in-game-editor-preview/index.html`,
      '<html></html>'
    );

    await expect(fileSystem.applyPendingOperations()).resolves.toBeUndefined();

    expect(nativeBridge.writePreviewFile).toHaveBeenCalledTimes(1);
    expect(nativeBridge.writePreviewFile).toHaveBeenCalledWith(
      '/1/in-game-editor-preview/index.html',
      'PGh0bWw+PC9odG1sPg=='
    );
    expect(putFile).toHaveBeenCalledTimes(1);
  });

  it('clears the device preview directory when a directory is cleared', async () => {
    const nativeBridge = makeNativeBridge();
    // $FlowFixMe - simulate the Android application.
    global.window = { GDevelopNative: nativeBridge };

    const fileSystem = new BrowserSWFileSystem({
      filesContent: [],
      rootUrl: PREVIEW_ROOT_URL,
    });
    fileSystem.clearDir(`${PREVIEW_ROOT_URL}1/in-game-editor-preview`);

    await expect(fileSystem.applyPendingOperations()).resolves.toBeUndefined();

    expect(nativeBridge.clearPreviewFiles).toHaveBeenCalledWith(
      '/1/in-game-editor-preview/'
    );
    expect(deleteFilesWithPrefix).toHaveBeenCalledWith(
      '/1/in-game-editor-preview/'
    );
  });

  it('keeps the preview loadable when the device storage fails', async () => {
    const nativeBridge = makeNativeBridge();
    nativeBridge.writePreviewFile.mockImplementation(() => 'error:no-space');
    // $FlowFixMe - simulate the Android application.
    global.window = { GDevelopNative: nativeBridge };

    const fileSystem = new BrowserSWFileSystem({
      filesContent: [],
      rootUrl: PREVIEW_ROOT_URL,
    });
    fileSystem.writeToFile(`${PREVIEW_ROOT_URL}1/preview/index.html`, 'test');

    // The service worker storage is the fallback: the preview is still usable.
    await expect(fileSystem.applyPendingOperations()).resolves.toBeUndefined();
    expect(putFile).toHaveBeenCalledTimes(1);
  });
});
