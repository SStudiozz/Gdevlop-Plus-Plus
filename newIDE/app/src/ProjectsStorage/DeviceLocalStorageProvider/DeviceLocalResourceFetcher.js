// @flow
/**
 * Resources fetching for projects stored on the device.
 *
 * A project stored on the device must be self-contained: it is saved with all
 * its resources embedded (see `inlineProjectResources`). Resources that are
 * not embedded yet - typically assets added from the store, or resources of a
 * project imported from a file - are downloaded here and stored as data URLs,
 * so that the project can still be opened later, without any connection.
 */
import {
  convertBlobToDataURL,
  downloadUrlsToBlobs,
} from '../../Utils/BlobDownloader';
import {
  type FetchAllProjectResourcesOptions,
  type FetchAllProjectResourcesResult,
} from '../ResourceFetcher';
import { isURL } from '../../ResourcesList/ResourceUtils';

type ResourceToFetch = {|
  name: string,
  resource: gdResource,
  url: string,
|};

export const embedUrlResourcesInDeviceProject = async ({
  project,
  onProgress,
}: FetchAllProjectResourcesOptions): Promise<FetchAllProjectResourcesResult> => {
  const erroredResources = [];
  const resourcesManager = project.getResourcesManager();
  const resourceNames: Array<string> = resourcesManager
    .getAllResourceNames()
    .toJSArray();

  const resourcesToFetch: Array<ResourceToFetch> = [];

  resourceNames.forEach((resourceName: string) => {
    const resource = resourcesManager.getResource(resourceName);
    const file = resource.getFile();
    if (!file) return;

    if (file.startsWith('data:')) {
      // Already stored inside the project.
      return;
    }

    if (!isURL(file)) {
      // A resource stored outside of the project can't be read from the
      // application storage: the user must be told so.
      // $FlowFixMe[incompatible-type]
      erroredResources.push({
        resourceName: resource.getName(),
        error: new Error(
          'Unsupported relative file. Open the project from a folder or an archive to import its resources.'
        ),
      });
      return;
    }

    resourcesToFetch.push({ name: resource.getName(), resource, url: file });
  });

  if (!resourcesToFetch.length) return { erroredResources };

  const total = resourcesToFetch.length;
  const results = await downloadUrlsToBlobs({
    urlContainers: resourcesToFetch,
    onProgress: (count: number) => onProgress(count, total * 2),
  });

  for (let index = 0; index < results.length; index++) {
    const { item, blob, error } = results[index];
    if (!blob || error) {
      // $FlowFixMe[incompatible-type]
      erroredResources.push({
        resourceName: item.name,
        error:
          error || new Error('Unknown error while downloading the resource.'),
      });
      continue;
    }

    try {
      item.resource.setFile(await convertBlobToDataURL(blob));
    } catch (dataUrlError) {
      // $FlowFixMe[incompatible-type]
      erroredResources.push({
        resourceName: item.name,
        error: dataUrlError,
      });
    }
    onProgress(total + index + 1, total * 2);
  }

  return { erroredResources };
};
