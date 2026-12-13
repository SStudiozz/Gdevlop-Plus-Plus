// @flow
import * as React from 'react';
import { type FileMetadata } from '../index';
import {
  getDeviceLocalProject,
  getDeviceLocalAutosave,
} from './DeviceLocalProjectStore';
import DeviceLocalProjectsDialog from './DeviceLocalProjectsDialog';

const AUTOSAVE_PREFIX = 'autosave:';

export const onOpen = async (
  fileMetadata: FileMetadata
): Promise<{| content: Object |}> => {
  const fileIdentifier = fileMetadata.fileIdentifier;

  if (fileIdentifier.indexOf(AUTOSAVE_PREFIX) === 0) {
    const projectId = fileIdentifier.substring(AUTOSAVE_PREFIX.length);
    const autosave = await getDeviceLocalAutosave(projectId);
    if (!autosave) {
      throw new Error('The autosave of this project does not exist anymore.');
    }
    try {
      return { content: JSON.parse(autosave.projectJson) };
    } catch (error) {
      throw new Error('The autosave of this project is not readable.');
    }
  }

  const record = await getDeviceLocalProject(fileIdentifier);
  if (!record) {
    throw new Error(
      'This project is not stored on this device anymore. It may have been deleted.'
    );
  }

  try {
    return { content: JSON.parse(record.projectJson) };
  } catch (error) {
    throw new Error(
      'The project stored on this device is not readable (invalid JSON).'
    );
  }
};

export const generateOnOpenWithPicker = ({
  setDialog,
  closeDialog,
}: {|
  setDialog: (() => React.Node) => void,
  closeDialog: () => void,
|}): (() => Promise<?FileMetadata>) => () =>
  new Promise(resolve => {
    setDialog(() => (
      <DeviceLocalProjectsDialog
        onChooseProject={(fileMetadata: FileMetadata) => {
          closeDialog();
          resolve(fileMetadata);
        }}
        onCancel={() => {
          closeDialog();
          resolve(null);
        }}
      />
    ));
  });
