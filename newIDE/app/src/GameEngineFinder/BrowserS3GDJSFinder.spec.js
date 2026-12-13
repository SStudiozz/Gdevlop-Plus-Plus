// @flow
import { findGDJS } from './BrowserS3GDJSFinder';

jest.mock('../Utils/Window', () => ({
  __esModule: true,
  default: { isDev: () => false },
}));

const APP_ORIGIN = 'https://appassets.androidplatform.net';
const BUNDLED_RUNTIME_URL = `${APP_ORIGIN}/GDJS/Runtime/index.html`;

const RUNTIME_INDEX_HTML =
  '<!DOCTYPE html><html><head><!-- GDJS_CODE_FILES --></head></html>';

const createResponse = (text: string) => ({
  ok: true,
  status: 200,
  text: () => Promise.resolve(text),
});

const createNotFoundResponse = () => ({
  ok: false,
  status: 404,
  text: () => Promise.resolve('Not found'),
});

const originalFetch = global.fetch;
const originalWindow = global.window;

beforeEach(() => {
  // $FlowFixMe[incompatible-type]
  global.window = {
    location: { origin: APP_ORIGIN, hostname: 'appassets.androidplatform.net' },
  };
});

afterEach(() => {
  global.fetch = originalFetch;
  global.window = originalWindow;
});

describe('findGDJS', () => {
  it('uses the runtime shipped with the application when there is one', async () => {
    const requestedUrls = [];
    // $FlowFixMe[incompatible-type]
    global.fetch = (url: string) => {
      requestedUrls.push(url);
      return Promise.resolve({
        ...createResponse(RUNTIME_INDEX_HTML),
        ok: true,
        status: 200,
      });
    };

    const { gdjsRoot } = await findGDJS('preview');

    expect(gdjsRoot).toBe(`${APP_ORIGIN}/GDJS`);
    expect(requestedUrls).toEqual([
      BUNDLED_RUNTIME_URL,
      `${APP_ORIGIN}/GDJS/Runtime/index.html`,
    ]);
    expect(
      requestedUrls.filter(
        url => url.indexOf('resources.gdevelop-app.com') !== -1
      )
    ).toEqual([]);
  });

  it('falls back to the GDevelop servers when no runtime is shipped', async () => {
    // $FlowFixMe[incompatible-type]
    global.fetch = (url: string) => {
      if (url === BUNDLED_RUNTIME_URL) {
        return Promise.resolve(createNotFoundResponse());
      }
      return Promise.resolve(createResponse(RUNTIME_INDEX_HTML));
    };

    const { gdjsRoot, filesContent } = await findGDJS('preview');

    expect(gdjsRoot.indexOf('https://resources.gdevelop-app.com/GDJS-')).toBe(
      0
    );
    expect(filesContent.length).toBe(1);
    expect(filesContent[0].text).toBe(RUNTIME_INDEX_HTML);
  });

  it('does not use the application page served for an unknown URL', async () => {
    // A "single page application" deployment answers any URL with its own
    // page: this must not be mistaken for a GDJS runtime.
    // $FlowFixMe[incompatible-type]
    global.fetch = (url: string) => {
      if (url === BUNDLED_RUNTIME_URL) {
        return Promise.resolve(createResponse('<html><div id="root"></div>'));
      }
      return Promise.resolve(createResponse(RUNTIME_INDEX_HTML));
    };

    const { gdjsRoot } = await findGDJS('preview');

    expect(gdjsRoot.indexOf('https://resources.gdevelop-app.com/GDJS-')).toBe(
      0
    );
  });
});
