// @flow
import {
  getCredentialsForCloudProject,
  type UploadedProjectResourceFiles,
  uploadProjectResourceFiles,
} from '../../Utils/GDevelopServices/Project';
import {
  convertBlobToFiles,
  downloadUrlsToBlobs,
  type ItemResult,
} from '../../Utils/BlobDownloader';
import { type FileMetadata } from '../index';
import { type AuthenticatedUser } from '../../Profile/AuthenticatedUserContext';
import {
  extractDecodedFilenameWithExtensionFromProductAuthorizedUrl,
  isProductAuthorizedResourceUrl,
} from '../../Utils/GDevelopServices/Shop';
import {
  isBlobURL,
  isURL,
  parseLocalFilePathOrExtensionFromMetadata,
} from '../../ResourcesList/ResourceUtils';
import { sanitizeFilename } from '../../Utils/Filename';

/**
 * Upload the files added from the device (kept as data URLs so that no account
 * and no Cloud save are needed to import them) into the Cloud resources of the
 * project. The resources then use the Cloud URLs, like the other resources of
 * the project. A file that cannot be uploaded stays in the project.
 */
export const uploadDataUrlResourcesToCloud = async ({
  project,
  fileMetadata,
  authenticatedUser,
}: {|
  project: gdProject,
  fileMetadata: FileMetadata,
  authenticatedUser: AuthenticatedUser,
|}): Promise<void> => {
  const resourcesManager = project.getResourcesManager();
  const resourcesToUpload = [];

  resourcesManager.getAllResourceNames().toJSArray().forEach(resourceName => {
    const resource = resourcesManager.getResource(resourceName);
    const file = resource.getFile();
    if (!file || !file.startsWith('data:')) return;
    resourcesToUpload.push(resource);
  });

  if (!resourcesToUpload.length) return;

  const files = [];
  const resourcesOfFiles = [];
  for (let index = 0; index < resourcesToUpload.length; index++) {
    const resource = resourcesToUpload[index];
    try {
      const response = await fetch(resource.getFile());
      const blob = await response.blob();
      const { extension } = parseLocalFilePathOrExtensionFromMetadata(resource);
      const file = new File(
        [blob],
        sanitizeFilename(resource.getName() + (extension || '')),
        { type: blob.type || 'application/octet-stream' }
      );
      files.push(file);
      resourcesOfFiles.push(resource);
    } catch (error) {
      console.warn(
        'Unable to prepare a file imported from the device for the Cloud:',
        resource.getName(),
        error
      );
    }
  }

  if (!files.length) return;

  try {
    const cloudProjectId = fileMetadata.fileIdentifier;
    await getCredentialsForCloudProject(authenticatedUser, cloudProjectId);
    const uploadedProjectResourceFiles = await uploadProjectResourceFiles(
      authenticatedUser,
      cloudProjectId,
      files,
      () => {}
    );
    uploadedProjectResourceFiles.forEach(({ url, error }, index) => {
      const resource = resourcesOfFiles[index];
      if (error || !url || !resource) return;
      resource.setFile(url);
    });
  } catch (error) {
    // The save must still work: the files stay inside the project.
    console.warn(
      'Unable to upload the files imported from the device to the Cloud:',
      error
    );
  }
};

export const moveUrlResourcesToCloudFilesIfPrivate = async ({
  project,
  fileMetadata,
  authenticatedUser,
  onProgress,
}: {|
  project: gdProject,
  fileMetadata: FileMetadata,
  authenticatedUser: AuthenticatedUser,
  onProgress: (number, number) => void,
|}): Promise<{ erroredResources: Array<empty> }> => {
  const result = {
    erroredResources: [],
  };

  type ResourceToFetchAndUpload = {|
    resource: gdResource,
    url: string,
    filename: string,
  |};

  const cloudProjectId = fileMetadata.fileIdentifier;

  /**
   * Find the resources stored on GDevelop Cloud that must be downloaded and
   * uploaded into the new project.
   */
  const getResourcesToFetchAndUpload = (
    project: gdProject
  ): Array<ResourceToFetchAndUpload> => {
    const resourcesManager = project.getResourcesManager();
    const allResourceNames = resourcesManager.getAllResourceNames().toJSArray();
    return allResourceNames
      .map(
        (resourceName: string): ?ResourceToFetchAndUpload => {
          const resource = resourcesManager.getResource(resourceName);
          const resourceFile = resource.getFile();

          if (isURL(resourceFile)) {
            if (isProductAuthorizedResourceUrl(resourceFile)) {
              // This is a file that is temporarily accessible thanks to a token,
              // so it should be downloaded and stored in the Cloud resources.
              const filenameWithExtension = extractDecodedFilenameWithExtensionFromProductAuthorizedUrl(
                resourceFile
              );
              return {
                resource,
                url: resourceFile,
                filename: filenameWithExtension,
              };
            } else if (isBlobURL(resourceFile)) {
              // This is a Blob URL which is surely a reference to a
              // resource that was just edited. It will be fetched and uploaded.
              const { extension } = parseLocalFilePathOrExtensionFromMetadata(
                resource
              );
              return {
                resource,
                url: resourceFile,
                filename: sanitizeFilename(
                  resource.getName() + (extension || '')
                ),
              };
            } else {
              // Public URL resource: nothing to do.
              return null;
            }
          } else {
            // Local resource: unsupported.
            // $FlowFixMe[incompatible-type]
            result.erroredResources.push({
              resourceName: resource.getName(),
              error: new Error('Unsupported relative file.'),
            });
            return null;
          }
        }
      )
      .filter(Boolean);
  };

  const resourcesToFetchAndUpload = getResourcesToFetchAndUpload(project);
  if (resourcesToFetchAndUpload.length === 0) return result;

  // Download all the project resources as blob (much like what is done during an export).
  const downloadedBlobsAndResourcesToUpload: Array<
    ItemResult<ResourceToFetchAndUpload>
    // $FlowFixMe[incompatible-type]
  > = await downloadUrlsToBlobs({
    urlContainers: resourcesToFetchAndUpload,
    onProgress: (count, total) => {
      onProgress(count, total * 2);
    },
  });

  // Transform Blobs into Files.
  // $FlowFixMe[incompatible-type]
  const downloadedFilesAndResourcesToUpload = convertBlobToFiles(
    downloadedBlobsAndResourcesToUpload,
    (resourceName, error) => {
      // $FlowFixMe[incompatible-type]
      result.erroredResources.push({
        resourceName,
        error,
      });
    }
  );

  // Upload the files just downloaded, for the new project.
  await getCredentialsForCloudProject(authenticatedUser, cloudProjectId);
  const uploadedProjectResourceFiles: UploadedProjectResourceFiles = await uploadProjectResourceFiles(
    authenticatedUser,
    cloudProjectId,
    downloadedFilesAndResourcesToUpload.map(({ file }) => file),
    (count, total) => {
      onProgress(total + count, total * 2);
    }
  );

  // Update resources with the newly created URLs.
  uploadedProjectResourceFiles.forEach(({ url, error }, index) => {
    const resource = downloadedFilesAndResourcesToUpload[index].resource;
    if (error || !url) {
      // $FlowFixMe[incompatible-type]
      result.erroredResources.push({
        resourceName: resource.getName(),
        error: error || new Error('Unknown error during upload.'),
      });
      return;
    }

    resource.setFile(url);
  });

  return result;
};
