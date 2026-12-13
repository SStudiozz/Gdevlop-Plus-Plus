// @flow
import * as React from 'react';
import { t, Trans } from '@lingui/macro';
import {
  type FileMetadata,
  type SaveAsLocation,
  type SaveAsOptions,
  type SaveProjectOptions,
} from '../index';
import { serializeToJSON } from '../../Utils/Serializer';
import { inlineProjectResources } from './DeviceLocalProjectSerializer';
import {
  saveDeviceLocalProject,
  saveDeviceLocalAutosave,
  getDeviceLocalAutosave,
  generateDeviceLocalProjectId,
} from './DeviceLocalProjectStore';
import type { MessageDescriptor } from '../../Utils/i18n/MessageDescriptor.flow';
import SaveAsOptionsDialog from '../SaveAsOptionsDialog';
import {
  type ShowAlertFunction,
  type ShowConfirmFunction,
} from '../../UI/Alert/AlertContext';

export const DEVICE_PROJECT_NAME_MAX_LENGTH = 120;

const warnAboutResourcesThatCouldNotBeStored = async (
  actions: {| showAlert: ShowAlertFunction |},
  failedResourceNames: Array<string>
) => {
  if (!failedResourceNames.length) return;

  const resourcesList = failedResourceNames.slice(0, 10).join(', ');
  await actions.showAlert({
    title: t`Some resources could not be stored`,
    message: t`The project was saved on this device, but ${
      failedResourceNames.length
    } resource(s) could not be read and are still referring to a file outside of the project: ${resourcesList}. Open the project, check these resources in the Resources editor and add them again if they are missing.`,
  });
};

export const onSaveProject = async (
  project: gdProject,
  fileMetadata: FileMetadata,
  options?: SaveProjectOptions,
  actions?: {|
    showAlert: ShowAlertFunction,
    showConfirmation: ShowConfirmFunction,
  |}
): Promise<{| wasSaved: boolean, fileMetadata: FileMetadata |}> => {
  if (!fileMetadata.fileIdentifier) {
    throw new Error('No location was chosen to save this project.');
  }

  const { projectJson, failedResourceNames } = await inlineProjectResources(
    serializeToJSON(project)
  );

  const metadata = await saveDeviceLocalProject({
    id: fileMetadata.fileIdentifier,
    name: project.getName(),
    projectJson,
  });


  if (actions) {
    await warnAboutResourcesThatCouldNotBeStored(actions, failedResourceNames);
  }

  return {
    wasSaved: true,
    fileMetadata: {
      ...fileMetadata,
      name: metadata.name,
      lastModifiedDate: metadata.lastModifiedDate,
    },
  };
};

export const generateOnChooseSaveProjectAsLocation = ({
  setDialog,
  closeDialog,
}: {|
  setDialog: (() => React.Node) => void,
  closeDialog: () => void,
|}): (({
  project: gdProject,
  fileMetadata: ?FileMetadata,
  displayOptionToGenerateNewProjectUuid: boolean,
}) => Promise<{|
  saveAsLocation: ?SaveAsLocation,
  saveAsOptions: ?SaveAsOptions,
|}>) => async ({
  project,
  fileMetadata,
  displayOptionToGenerateNewProjectUuid,
}: {|
  project: gdProject,
  fileMetadata: ?FileMetadata,
  displayOptionToGenerateNewProjectUuid: boolean,
|}): Promise<{|
  saveAsLocation: ?SaveAsLocation,
  saveAsOptions: ?SaveAsOptions,
|}> => {
  const options = await new Promise(resolve => {
    setDialog(() => (
      <SaveAsOptionsDialog
        onCancel={() => {
          closeDialog();
          resolve(null);
        }}
        nameMaxLength={DEVICE_PROJECT_NAME_MAX_LENGTH}
        nameSuggestion={
          fileMetadata ? `${project.getName()} - Copy` : project.getName()
        }
        displayOptionToGenerateNewProjectUuid={
          displayOptionToGenerateNewProjectUuid
        }
        onSave={saveAsOptions => {
          closeDialog();
          resolve(saveAsOptions);
        }}
      />
    ));
  });

  if (!options) return { saveAsLocation: null, saveAsOptions: null };

  return {
    saveAsLocation: {
      // $FlowFixMe[incompatible-use]
      name: options.name,
    },
    saveAsOptions: {
      // $FlowFixMe[incompatible-use]
      generateNewProjectUuid: options.generateNewProjectUuid,
      setProjectNameFromLocation: true,
    },
  };
};

export const onSaveProjectAs = async (
  project: gdProject,
  saveAsLocation: ?SaveAsLocation,
  options: {|
    onStartSaving: () => void,
    onMoveResources: ({|
      newFileMetadata: FileMetadata,
    |}) => Promise<void>,
  |}
): Promise<{| wasSaved: boolean, fileMetadata: ?FileMetadata |}> => {
  if (!saveAsLocation) {
    throw new Error('No location was chosen before saving as.');
  }
  const name = saveAsLocation.name || project.getName();
  if (!name || !name.trim()) {
    throw new Error('A name was not chosen before saving as.');
  }

  options.onStartSaving();

  const id = saveAsLocation.fileIdentifier || generateDeviceLocalProjectId();
  const { projectJson, failedResourceNames } = await inlineProjectResources(
    serializeToJSON(project)
  );
  const metadata = await saveDeviceLocalProject({
    id,
    name: name.trim(),
    projectJson,
  });


  const newFileMetadata: FileMetadata = {
    fileIdentifier: id,
    name: metadata.name,
    lastModifiedDate: metadata.lastModifiedDate,
  };

  // Resources are stored inside the project itself, so there is no resource to
  // move to a new location: this is a no-op, but kept for the generic flow.
  await options.onMoveResources({ newFileMetadata });

  if (failedResourceNames.length) {
    console.warn(
      'Some resources could not be stored in the project saved on this device:',
      failedResourceNames
    );
  }

  return { wasSaved: true, fileMetadata: newFileMetadata };
};

export const onAutoSaveProject = async (
  project: gdProject,
  fileMetadata: FileMetadata
): Promise<void> => {
  if (!fileMetadata.fileIdentifier) return;

  const { projectJson } = await inlineProjectResources(
    serializeToJSON(project)
  );
  await saveDeviceLocalAutosave({
    id: fileMetadata.fileIdentifier,
    projectJson,
  });
};

export const getAutoSaveCreationDate = async (
  fileMetadata: FileMetadata,
  compareLastModified?: boolean
): Promise<?number> => {
  if (!fileMetadata.fileIdentifier) return null;
  const autosave = await getDeviceLocalAutosave(fileMetadata.fileIdentifier);
  if (!autosave) return null;
  // Do not offer an auto-save that is older than the last manual save: it
  // would only ask the user to restore out of date content.
  if (
    compareLastModified &&
    fileMetadata.lastModifiedDate &&
    autosave.savedAt <= fileMetadata.lastModifiedDate
  ) {
    return null;
  }
  return autosave.savedAt;
};

export const onGetAutoSave = async (
  fileMetadata: FileMetadata
): Promise<FileMetadata> => ({
  ...fileMetadata,
  fileIdentifier: `autosave:${fileMetadata.fileIdentifier || ''}`,
  name: fileMetadata.name,
});

export const getWriteErrorMessage = (error: Error): MessageDescriptor => {
  const message = error && error.message ? error.message : '';
  if (/quota|exceeded|space/i.test(message)) {
    return t`There is not enough space left on this device to save the project. Delete some projects or resources, then try again.`;
  }
  if (/interrupted|abort/i.test(message)) {
    return t`The save was interrupted. The previous version of the project was kept: open the project again and save it once more.`;
  }
  return t`The project could not be saved on this device. Check that the application is allowed to use the device storage, then try again.`;
};

export const canFileMetadataBeSafelySavedAs = async (): Promise<boolean> =>
  true;

export const renderNewProjectSaveAsLocationChooser = ({
  projectName,
  saveAsLocation,
  setSaveAsLocation,
}: {|
  projectName: string,
  saveAsLocation: ?SaveAsLocation,
  setSaveAsLocation: (?SaveAsLocation) => void,
  newProjectsDefaultFolder?: string,
|}): null => {
  if (!saveAsLocation || saveAsLocation.name !== projectName) {
    setSaveAsLocation({ name: projectName });
  }
  return null;
};

export const getProjectLocation = ({
  projectName,
}: {|
  projectName: string,
  saveAsLocation: ?SaveAsLocation,
  newProjectsDefaultFolder?: string,
|}): SaveAsLocation => ({ name: projectName });

// Used by the projects list dialog.
export const deviceLocalSaveWarning = (
  <Trans>
    Projects are stored on this device and do not need any connection.
  </Trans>
);
