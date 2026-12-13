// @flow
import * as React from 'react';
import { t } from '@lingui/macro';
import { type StorageProvider } from '../index';
import { generateOnOpenWithPicker, onOpen } from './DeviceLocalProjectOpener';
import {
  onSaveProject,
  onSaveProjectAs,
  generateOnChooseSaveProjectAsLocation,
  onAutoSaveProject,
  getAutoSaveCreationDate,
  onGetAutoSave,
  getWriteErrorMessage,
  canFileMetadataBeSafelySavedAs,
  getProjectLocation,
  renderNewProjectSaveAsLocationChooser,
} from './DeviceLocalProjectWriter';
import { type MessageDescriptor } from '../../Utils/i18n/MessageDescriptor.flow';
import Mobile from '../../UI/CustomSvgIcons/Mobile';
import { deviceLocalStorageProviderInternalName } from './DeviceLocalStorageProviderInternalName';
import { isDeviceLocalStorageAvailable } from './DeviceLocalProjectStore';

/**
 * Storage of projects on the device itself (in the application storage),
 * without any account or connection. The complete project, including all its
 * resources, is stored so that it can be opened later even offline.
 */
export default ({
  internalName: deviceLocalStorageProviderInternalName,
  name: t`This device`,
  renderIcon: props => <Mobile fontSize={props.size} />,
  disabled: !isDeviceLocalStorageAvailable(),
  getProjectLocation,
  renderNewProjectSaveAsLocationChooser,
  createOperations: ({ setDialog, closeDialog }) => ({
    onOpenWithPicker: generateOnOpenWithPicker({ setDialog, closeDialog }),
    onOpen,
    onSaveProject,
    onChooseSaveProjectAsLocation: generateOnChooseSaveProjectAsLocation({
      setDialog,
      closeDialog,
    }),
    onSaveProjectAs,
    onAutoSaveProject,
    getAutoSaveCreationDate,
    onGetAutoSave,
    canFileMetadataBeSafelySavedAs,
    getOpenErrorMessage: (error: Error): MessageDescriptor => {
      return t`Check that the project has not been deleted from this device. If it has, open another project or import a project file.`;
    },
    getWriteErrorMessage,
  }),
}: StorageProvider);
