// @flow
import * as React from 'react';
import { t, Trans } from '@lingui/macro';
import { type StorageProvider } from '.';
import {
  isPersistentAccountsAvailable,
  persistentAccountsGetRootUri,
  persistentAccountsPickRoot,
  persistentAccountsReadFile,
  persistentAccountsWriteFile,
  persistentAccountsEnsureSubfolders,
  persistentAccountsTextToBase64,
  persistentAccountsBase64ToText,
} from '../Accounts/PersistentAccounts';
import { serializeToJSON } from '../Utils/Serializer';
import { inlineProjectResources } from './DeviceLocalStorageProvider/DeviceLocalProjectSerializer';
import { type MessageDescriptor } from '../Utils/i18n/MessageDescriptor.flow';
import type { FileMetadata, SaveAsLocation, SaveAsOptions, SaveProjectOptions } from '.';

const getAccountId = (authenticatedUser: any): ?string => {
  try {
    if (authenticatedUser && authenticatedUser.profile && authenticatedUser.profile.id) {
      return authenticatedUser.profile.id;
    }
  } catch (error) {
    // Ignore.
  }
  return null;
};

export default ({
  internalName: 'PersistentAccount',
  name: t`My account`,
  disabled: !isPersistentAccountsAvailable(),
  getProjectLocation: ({ projectName }: { projectName: string }) => ({
    name: projectName,
  }),
  renderNewProjectSaveAsLocationChooser: ({
    projectName,
    saveAsLocation,
    setSaveAsLocation,
  }: {
    projectName: string,
    saveAsLocation: ?SaveAsLocation,
    setSaveAsLocation: (?SaveAsLocation) => void,
  }) => {
    if (!saveAsLocation || saveAsLocation.name !== projectName) {
      setSaveAsLocation({ name: projectName });
    }
    return null;
  },
  createOperations: ({ setDialog, closeDialog, authenticatedUser }) => {
    const accountId = getAccountId(authenticatedUser);

    const resolveAccountId = (fileMetadata: FileMetadata): ?string => {
      return (fileMetadata && fileMetadata.persistentAccountId) || accountId;
    };

    /**
     * The account folder lives in the shared Documents folder. Ask the user
     * to choose it when it was not chosen yet (or when Android lost access to
     * it), so that creating or saving a project does not fail silently.
     */
    const pickAccountRoot = async (): Promise<boolean> => {
      const pickedRoot = await persistentAccountsPickRoot();
      return !!pickedRoot;
    };

    const ensureAccountRoot = async (): Promise<boolean> => {
      if (persistentAccountsGetRootUri()) return true;
      return pickAccountRoot();
    };

    /**
     * Writes a project file. Android can lose the access to the shared folder
     * (folder moved, permission removed, app reinstalled), so a failed write
     * asks for the folder again and retries once.
     */
    const writeProjectFile = async (
      acc: string,
      fileName: string,
      base64: string
    ): Promise<string> => {
      let result = persistentAccountsWriteFile(
        acc,
        'projects',
        fileName,
        base64,
        true
      );
      if (result === 'ok') return result;
      console.error('Account project write failed:', result);
      if (!(await pickAccountRoot())) return result;
      persistentAccountsEnsureSubfolders(acc);
      result = persistentAccountsWriteFile(
        acc,
        'projects',
        fileName,
        base64,
        true
      );
      return result;
    };

    const onOpen = async (
      fileMetadata: FileMetadata
    ): Promise<{| content: Object |}> => {
      const acc = resolveAccountId(fileMetadata);
      if (!acc) throw new Error('No account is logged in.');
      if (!(await ensureAccountRoot())) {
        throw new Error(
          'Choose the Documents folder to open projects in this account.'
        );
      }
      persistentAccountsEnsureSubfolders(acc);
      const fileName = fileMetadata.fileIdentifier;
      if (!fileName) throw new Error('No file to open.');
      const base64 = persistentAccountsReadFile(acc, 'projects', fileName);
      if (!base64) {
        throw new Error('The project is not stored in this account anymore.');
      }
      const text = persistentAccountsBase64ToText(base64);
      let content;
      try {
        content = JSON.parse(text);
      } catch (error) {
        throw new Error('The project stored in this account is not readable.');
      }
      return { content };
    };

    const onSaveProject = async (
      project: any,
      fileMetadata: FileMetadata,
      options?: SaveProjectOptions,
      actions?: {
        showAlert: (args: any) => any,
        showConfirmation: (args: any) => any,
      }
    ): Promise<{| wasSaved: boolean, fileMetadata: FileMetadata |}> => {
      const acc = resolveAccountId(fileMetadata);
      if (!acc) throw new Error('No account is logged in.');
      if (!(await ensureAccountRoot())) {
        throw new Error(
          'Choose the Documents folder to save projects in this account.'
        );
      }
      persistentAccountsEnsureSubfolders(acc);
      if (!fileMetadata.fileIdentifier) {
        throw new Error('No location was chosen to save this project.');
      }
      const { projectJson } = await inlineProjectResources(
        serializeToJSON(project)
      );
      const fileName = fileMetadata.fileIdentifier;
      const base64 = persistentAccountsTextToBase64(projectJson);
      if (!base64) {
        throw new Error('The project is too large to be saved on this device.');
      }
      const result = await writeProjectFile(acc, fileName, base64);
      if (result && String(result).indexOf('error') === 0) {
        throw new Error(
          'The project could not be saved in this account (' + result + ').'
        );
      }
      const newFileMetadata: FileMetadata = {
        ...fileMetadata,
        persistentAccountId: acc,
        name: project.getName(),
        gameId: project.getProjectUuid(),
        lastModifiedDate: Date.now(),
      };
      return { wasSaved: true, fileMetadata: newFileMetadata };
    };

    const onSaveProjectAs = async (
      project: any,
      saveAsLocation: ?SaveAsLocation,
      options: {
        onStartSaving: () => void,
        onMoveResources: ({ newFileMetadata: FileMetadata }) => Promise<void>,
      }
    ): Promise<{| wasSaved: boolean, fileMetadata: ?FileMetadata |}> => {
      const acc = accountId;
      if (!acc) throw new Error('No account is logged in.');
      if (!(await ensureAccountRoot())) {
        throw new Error(
          'Choose the Documents folder to save projects in this account.'
        );
      }
      persistentAccountsEnsureSubfolders(acc);
      const name =
        (saveAsLocation && saveAsLocation.name) || project.getName();
      if (!name || !name.trim()) {
        throw new Error('A name was not chosen before saving.');
      }
      options.onStartSaving();
      const safeName = name.trim().replace(/[<>:"/\\|?*]/g, '_');
      const fileName = safeName + '.json';
      const { projectJson } = await inlineProjectResources(
        serializeToJSON(project)
      );
      const base64 = persistentAccountsTextToBase64(projectJson);
      if (!base64) {
        throw new Error('The project is too large to be saved on this device.');
      }
      const result = await writeProjectFile(acc, fileName, base64);
      if (result && String(result).indexOf('error') === 0) {
        throw new Error(
          'The project could not be saved in this account (' + result + ').'
        );
      }
      const newFileMetadata: FileMetadata = {
        fileIdentifier: fileName,
        name: name.trim(),
        gameId: project.getProjectUuid(),
        persistentAccountId: acc,
        lastModifiedDate: Date.now(),
      };
      await options.onMoveResources({ newFileMetadata });
      return { wasSaved: true, fileMetadata: newFileMetadata };
    };

    const onAutoSaveProject = async (
      project: any,
      fileMetadata: FileMetadata
    ): Promise<void> => {
      const acc = resolveAccountId(fileMetadata);
      if (!acc) return;
      persistentAccountsEnsureSubfolders(acc);
      if (!fileMetadata.fileIdentifier) return;
      const { projectJson } = await inlineProjectResources(
        serializeToJSON(project)
      );
      const base64 = persistentAccountsTextToBase64(projectJson);
      persistentAccountsWriteFile(
        acc,
        'projects',
        fileMetadata.fileIdentifier + '.autosave',
        base64,
        true
      );
    };

    const generateOnChooseSaveProjectAsLocation = ({ setDialog, closeDialog }) => async ({
      project,
      fileMetadata,
      displayOptionToGenerateNewProjectUuid,
    }) => {
      const options = await new Promise(resolve => {
        setDialog(() => null);
        resolve({ name: project.getName() });
      });
      return {
        saveAsLocation: { name: (options && options.name) || project.getName() },
        saveAsOptions: { setProjectNameFromLocation: true },
      };
    };

    return {
      onOpen,
      onSaveProject,
      onSaveProjectAs,
      onAutoSaveProject,
      onChooseSaveProjectAsLocation: generateOnChooseSaveProjectAsLocation({
        setDialog,
        closeDialog,
      }),
      canFileMetadataBeSafelySavedAs: async () => true,
      getOpenErrorMessage: (error: Error): MessageDescriptor => {
        return t`Check that the project has not been deleted from this account.`;
      },
      getWriteErrorMessage: (error: Error): MessageDescriptor => {
        console.error('Unable to save the project in the account folder:', error);
        return t`The project could not be saved in this account. Choose the Documents folder again (the app asks for it) and retry.`;
      },
    };
  },
}: StorageProvider);
