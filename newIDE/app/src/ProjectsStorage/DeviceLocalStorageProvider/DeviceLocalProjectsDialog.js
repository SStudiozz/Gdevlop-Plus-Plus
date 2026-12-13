// @flow
import * as React from 'react';
import { Trans, t } from '@lingui/macro';
import { format } from 'date-fns';
import Dialog, { DialogPrimaryButton } from '../../UI/Dialog';
import FlatButton from '../../UI/FlatButton';
import TextField from '../../UI/TextField';
import RaisedButton from '../../UI/RaisedButton';
import Text from '../../UI/Text';
import { ColumnStackLayout, LineStackLayout } from '../../UI/Layout';
import { List, ListItem } from '../../UI/List';
import useAlertDialog from '../../UI/Alert/useAlertDialog';
import { openBlobDownloadUrl } from '../../Utils/BlobDownloadUrlHolder';
import { type FileMetadata } from '../index';
import {
  listDeviceLocalProjects,
  getDeviceLocalProject,
  renameDeviceLocalProject,
  duplicateDeviceLocalProject,
  deleteDeviceLocalProject,
  saveDeviceLocalProject,
  generateDeviceLocalProjectId,
  getDeviceLocalStorageUsage,
  type DeviceLocalProjectMetadata,
} from './DeviceLocalProjectStore';
import {
  readProjectFileContent,
  getProjectNameFromContent,
  createProjectArchive,
} from './DeviceLocalProjectSerializer';
import { DEVICE_PROJECT_NAME_MAX_LENGTH } from './DeviceLocalProjectWriter';
import AuthenticatedUserContext from '../../Profile/AuthenticatedUserContext';

const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const formatLastModifiedDate = (timestamp: number): string => {
  try {
    return format(new Date(timestamp), 'yyyy-MM-dd HH:mm');
  } catch (error) {
    return '';
  }
};

type NameDialogProps = {|
  title: React.Node,
  initialName: string,
  actionLabel: React.Node,
  onCancel: () => void,
  onSubmit: (name: string) => Promise<void> | void,
|};

const DeviceProjectNameDialog = ({
  title,
  initialName,
  actionLabel,
  onCancel,
  onSubmit,
}: NameDialogProps): React.Node => {
  const [name, setName] = React.useState(initialName);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [error, setError] = React.useState<?string>(null);

  const submit = async () => {
    if (!name.trim()) {
      setError('A name is required.');
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit(name.trim());
    } catch (submitError) {
      setError(submitError.message || 'The action could not be done.');
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      title={title}
      open
      onRequestClose={onCancel}
      onApply={submit}
      maxWidth="sm"
      actions={[
        <FlatButton
          key="cancel"
          label={<Trans>Cancel</Trans>}
          onClick={onCancel}
        />,
        <DialogPrimaryButton
          key="confirm"
          primary
          label={actionLabel}
          onClick={submit}
          disabled={isSubmitting}
        />,
      ]}
    >
      <ColumnStackLayout noMargin>
        <TextField
          autoFocus="desktop"
          fullWidth
          maxLength={DEVICE_PROJECT_NAME_MAX_LENGTH}
          value={name}
          errorText={error}
          floatingLabelText={<Trans>Project name</Trans>}
          onChange={(event, newName) => setName(newName)}
          onKeyPress={event => {
            if (event.key === 'Enter') submit();
          }}
        />
      </ColumnStackLayout>
    </Dialog>
  );
};

type Props = {|
  onChooseProject: (fileMetadata: FileMetadata) => void,
  onCancel: () => void,
|};

const DeviceLocalProjectsDialog = ({
  onChooseProject,
  onCancel,
}: Props): React.Node => {
  const [projects, setProjects] = React.useState<
    Array<DeviceLocalProjectMetadata>
  >([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const [selectedProjectId, setSelectedProjectId] = React.useState<?string>(
    null
  );
  const [error, setError] = React.useState<?string>(null);
  const [nameDialogMode, setNameDialogMode] = React.useState<
    ?'rename' | 'duplicate'
  >(null);
  const [storageUsage, setStorageUsage] = React.useState<?number>(null);
  const [isBusy, setIsBusy] = React.useState(false);
  const fileInputRef = React.useRef<?HTMLInputElement>(null);
  const { showDeleteConfirmation, showAlert } = useAlertDialog();
  const authenticatedUser = React.useContext(AuthenticatedUserContext);
  const currentEmail =
    authenticatedUser.profile && authenticatedUser.profile.email
      ? authenticatedUser.profile.email
      : null;

  const refreshProjects = React.useCallback(async () => {
    try {
      const loadedProjects = await listDeviceLocalProjects();
      setProjects(loadedProjects);
      setSelectedProjectId(currentSelectedProjectId => {
        if (
          currentSelectedProjectId &&
          loadedProjects.some(
            project => project.id === currentSelectedProjectId
          )
        ) {
          return currentSelectedProjectId;
        }
        return loadedProjects.length ? loadedProjects[0].id : null;
      });
    } catch (loadError) {
      console.error(
        'Unable to list the projects stored on this device',
        loadError
      );
      setError(
        'The projects stored on this device could not be listed. Reload the application and try again.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  React.useEffect(
    () => {
      refreshProjects();
      getDeviceLocalStorageUsage().then(setStorageUsage);
    },
    [refreshProjects]
  );

  // A copy of a cloud project is shown to the account that owns it, and to
  // everybody once logged out (so that the games are not lost).
  const visibleProjects = projects.filter(
    project =>
      !project.ownerEmail || !currentEmail || project.ownerEmail === currentEmail
  );

  const selectedProject = visibleProjects.find(
    project => project.id === selectedProjectId
  );

  const openSelectedProject = () => {
    if (!selectedProject) return;
    onChooseProject({
      fileIdentifier: selectedProject.id,
      name: selectedProject.name,
      lastModifiedDate: selectedProject.lastModifiedDate,
    });
  };

  const onImportProjectFile = async (
    event: SyntheticInputEvent<HTMLInputElement>
  ) => {
    const file = event.target.files && event.target.files[0];
    // Reset the input so that importing the same file twice works.
    if (event.target.value) event.target.value = '';
    if (!file) return;

    setIsBusy(true);
    setError(null);
    try {
      const content = await readProjectFileContent(file);
      const name = getProjectNameFromContent(content);
      const metadata = await saveDeviceLocalProject({
        id: generateDeviceLocalProjectId(),
        name,
        projectJson: JSON.stringify(content),
      });
      await refreshProjects();
      setSelectedProjectId(metadata.id);
    } catch (importError) {
      console.error('Unable to import the project file', importError);
      await showAlert({
        title: t`Unable to import this project`,
        message: t`${importError.message ||
          'This file could not be read.'} Only GDevelop project files (.json, .gdevelop) and archives (.zip) can be imported.`,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const onDeleteSelectedProject = async () => {
    if (!selectedProject) return;
    const shouldDelete = await showDeleteConfirmation({
      title: t`Delete this project?`,
      message: t`The project "${
        selectedProject.name
      }" and all its content (scenes, events and resources) will be deleted from this device. This cannot be undone.`,
      confirmButtonLabel: t`Delete project`,
    });
    if (!shouldDelete) return;

    setIsBusy(true);
    try {
      await deleteDeviceLocalProject(selectedProject.id);
      setSelectedProjectId(null);
      await refreshProjects();
    } catch (deleteError) {
      console.error('Unable to delete the project', deleteError);
      await showAlert({
        title: t`Unable to delete this project`,
        message: t`The project could not be deleted from this device. Try again.`,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const onExportSelectedProject = async (format: 'zip' | 'json') => {
    if (!selectedProject) return;
    setIsBusy(true);
    try {
      const record = await getDeviceLocalProject(selectedProject.id);
      if (!record) throw new Error('This project does not exist anymore.');

      if (format === 'json') {
        const blob = new Blob([record.projectJson], {
          type: 'application/json',
        });
        const url = URL.createObjectURL(blob);
        openBlobDownloadUrl(url, `${selectedProject.name}.json`);
        setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
      } else {
        const { blob } = await createProjectArchive(record.projectJson);
        const url = URL.createObjectURL(blob);
        openBlobDownloadUrl(url, `${selectedProject.name}.zip`);
        setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
      }
    } catch (exportError) {
      console.error('Unable to export the project', exportError);
      await showAlert({
        title: t`Unable to export this project`,
        message: t`The project could not be exported. Check that this device has enough free space and try again.`,
      });
    } finally {
      setIsBusy(false);
    }
  };

  const submitNameDialog = async (name: string) => {
    if (!selectedProject) return;
    if (nameDialogMode === 'rename') {
      await renameDeviceLocalProject(selectedProject.id, name);
    } else if (nameDialogMode === 'duplicate') {
      const duplicate = await duplicateDeviceLocalProject(
        selectedProject.id,
        name
      );
      setNameDialogMode(null);
      await refreshProjects();
      setSelectedProjectId(duplicate.id);
      return;
    }
    setNameDialogMode(null);
    await refreshProjects();
  };

  return (
    <React.Fragment>
      <Dialog
        title={<Trans>Projects on this device</Trans>}
        open
        onRequestClose={onCancel}
        onApply={openSelectedProject}
        maxWidth="md"
        flexBody
        actions={[
          <FlatButton
            key="cancel"
            label={<Trans>Cancel</Trans>}
            onClick={onCancel}
          />,
          <FlatButton
            key="import"
            label={<Trans>Import a project file</Trans>}
            onClick={() => {
              if (fileInputRef.current) fileInputRef.current.click();
            }}
          />,
          <DialogPrimaryButton
            key="open"
            primary
            label={<Trans>Open</Trans>}
            onClick={openSelectedProject}
            disabled={!selectedProject || isBusy}
          />,
        ]}
      >
        <ColumnStackLayout expand>
          <Text size="body-small" noMargin>
            <Trans>
              These projects are stored on this device. They can be opened,
              modified and saved without any connection. A copy of each game
              saved on GDevelop Cloud is kept here for its account, so it stays
              after you log out.
            </Trans>
          </Text>
          {isLoading && (
            <Text>
              <Trans>Loading projects...</Trans>
            </Text>
          )}
          {!isLoading && !visibleProjects.length && (
            <Text>
              <Trans>No project is stored on this device yet.</Trans>
            </Text>
          )}
          {error && <Text color="error">{error}</Text>}
          {!!visibleProjects.length && (
            <List>
              {visibleProjects.map(project => (
                <ListItem
                  key={project.id}
                  primaryText={project.name}
                  secondaryText={`${
                    project.ownerEmail
                      ? `Cloud copy of ${project.ownerEmail} · `
                      : ''
                  }${formatLastModifiedDate(
                    project.lastModifiedDate
                  )} · ${formatFileSize(project.sizeBytes)}`}
                  selected={project.id === selectedProjectId}
                  onClick={() => setSelectedProjectId(project.id)}
                  onDoubleClick={openSelectedProject}
                />
              ))}
            </List>
          )}
          {selectedProject && (
            <LineStackLayout noMargin>
              <RaisedButton
                label={<Trans>Rename</Trans>}
                disabled={isBusy}
                onClick={() => setNameDialogMode('rename')}
              />
              <RaisedButton
                label={<Trans>Duplicate</Trans>}
                disabled={isBusy}
                onClick={() => setNameDialogMode('duplicate')}
              />
              <RaisedButton
                label={<Trans>Export as ZIP</Trans>}
                disabled={isBusy}
                onClick={() => onExportSelectedProject('zip')}
              />
              <RaisedButton
                label={<Trans>Export as file</Trans>}
                disabled={isBusy}
                onClick={() => onExportSelectedProject('json')}
              />
              <RaisedButton
                label={<Trans>Delete</Trans>}
                disabled={isBusy}
                onClick={onDeleteSelectedProject}
              />
            </LineStackLayout>
          )}
          {!!storageUsage && (
            <Text size="body-small" noMargin>
              <Trans>
                Space used by the application: {formatFileSize(storageUsage)}
              </Trans>
            </Text>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.gdevelop,.zip,application/json,application/zip"
            style={{ display: 'none' }}
            onChange={onImportProjectFile}
          />
        </ColumnStackLayout>
      </Dialog>
      {nameDialogMode && selectedProject && (
        <DeviceProjectNameDialog
          title={
            nameDialogMode === 'rename' ? (
              <Trans>Rename project</Trans>
            ) : (
              <Trans>Duplicate project</Trans>
            )
          }
          actionLabel={
            nameDialogMode === 'rename' ? (
              <Trans>Rename</Trans>
            ) : (
              <Trans>Duplicate</Trans>
            )
          }
          initialName={
            nameDialogMode === 'rename'
              ? selectedProject.name
              : `${selectedProject.name} - Copy`
          }
          onCancel={() => setNameDialogMode(null)}
          onSubmit={submitNameDialog}
        />
      )}
    </React.Fragment>
  );
};

export default DeviceLocalProjectsDialog;
