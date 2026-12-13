// @flow
import { t, Trans } from '@lingui/macro';
import * as React from 'react';
import {
  type ResourceSourceComponentProps,
  type ResourceSourceComponentPrimaryActionProps,
  type ResourceSource,
  type ResourceStoreChooserProps,
  type ChooseResourceOptions,
  allResourceKindsAndMetadata,
  resourcesKindSupportedByResourceStore,
} from './ResourceSource';
import { ResourceStore } from '../AssetStore/ResourceStore';
import path from 'path-browserify';
import { Line, Column } from '../UI/Grid';
import { ColumnStackLayout, TextFieldWithButtonLayout } from '../UI/Layout';
import RaisedButton from '../UI/RaisedButton';
import SemiControlledTextField from '../UI/SemiControlledTextField';
import { useDebounce } from '../Utils/UseDebounce';
import axios from 'axios';
import AlertMessage from '../UI/AlertMessage';
import { getInputAcceptedMimesAndExtensions } from './FileToCloudProjectResourceUploader';
import { convertBlobToDataURL } from '../Utils/BlobDownloader';
import Paper from '../UI/Paper';
import {
  extractDecodedFilenameWithExtensionFromPublicAssetResourceUrl,
  isPublicAssetResourceUrl,
} from '../Utils/GDevelopServices/Asset';
import { DialogPrimaryButton } from '../UI/Dialog';
import ProjectResourcesChooser from './ProjectResources/ProjectResourcesChooser';

const ResourceStoreChooser = ({
  options,
  selectedResourceIndex,
  onSelectResource,
}: ResourceStoreChooserProps) => {
  if (!onSelectResource) return null;
  const { resourceKind } = options;
  if (!resourcesKindSupportedByResourceStore.includes(resourceKind)) {
    return null;
  }

  return (
    <ResourceStore
      selectedResourceIndex={selectedResourceIndex}
      onSelectResource={onSelectResource}
      resourceKind={
        // $FlowIgnore - Flow does not understand the check above restricts the resource kind.
        // $FlowFixMe[incompatible-type]
        resourceKind
      }
    />
  );
};

export const UrlChooser = ({
  options,
  onChooseResources,
  createNewResource,
}: ResourceStoreChooserProps): React.Node => {
  const [inputValue, setInputValue] = React.useState('');
  const [error, setError] = React.useState<?Error>(null);
  const [urlsErroredBooleanArray, setUrlsErroredBooleanArray] = React.useState<
    boolean[]
  >([]);
  const hasErroredUrls = !!urlsErroredBooleanArray.filter(Boolean).length;

  const validateInputValue = useDebounce(async (inputValue: string) => {
    const urls = options.multiSelection
      ? inputValue.split('\n').filter(Boolean)
      : [inputValue];
    setError(null);
    setUrlsErroredBooleanArray([]);

    try {
      const responses = await Promise.all(
        urls.map(async url => {
          // $FlowFixMe[underconstrained-implicit-instantiation]
          return await axios.get(url, {
            timeout: 1000,
            validateStatus: status => true,
          });
        })
      );

      setUrlsErroredBooleanArray(
        responses.map(
          response => !(response.status >= 200 && response.status < 400)
        )
      );
    } catch (error) {
      setError(error);
    }
  }, 500);

  React.useEffect(
    () => {
      validateInputValue(inputValue);
    },
    [inputValue, validateInputValue]
  );

  return (
    <ColumnStackLayout noMargin expand>
      <Line noMargin>
        <TextFieldWithButtonLayout
          renderButton={style => (
            <RaisedButton
              onClick={() => {
                if (!onChooseResources || !createNewResource) return;
                const urls = options.multiSelection
                  ? inputValue.split('\n').filter(Boolean)
                  : [inputValue];

                onChooseResources(
                  urls.map(url => {
                    const newResource = createNewResource();
                    newResource.setFile(url);
                    newResource.setName(path.basename(url));
                    newResource.setOrigin('url', url);

                    return newResource;
                  })
                );
              }}
              primary
              label={<Trans>Choose</Trans>}
              style={style}
              disabled={!!error || hasErroredUrls}
            />
          )}
          renderTextField={() => (
            <SemiControlledTextField
              floatingLabelText={
                options.multiSelection ? (
                  <Trans>Resource(s) URL(s) (one per line)</Trans>
                ) : (
                  <Trans>Resource URL</Trans>
                )
              }
              value={inputValue}
              onChange={setInputValue}
              multiline={options.multiSelection}
              rows={1}
              rowsMax={5}
              fullWidth
              errorText={
                error ? (
                  <Trans>
                    There was an error verifying the URL(s). Please check they
                    are correct.
                  </Trans>
                ) : hasErroredUrls ? (
                  <Trans>
                    Unable to verify URLs{' '}
                    {urlsErroredBooleanArray
                      .map((isErrored, index) => {
                        if (isErrored) return '#' + (index + 1);
                        return null;
                      })
                      .filter(Boolean)
                      .join(', ')}
                    . Please check they are correct.
                  </Trans>
                ) : null
              }
            />
          )}
        />
      </Line>
      <AlertMessage kind="warning">
        <Trans>
          The URLs must be public and stay accessible while you work on this
          project - they won't be stored inside the project file. When exporting
          a game, the resources pointed by these URLs will be downloaded and
          stored inside the game.
        </Trans>
      </AlertMessage>
    </ColumnStackLayout>
  );
};

/**
 * Import files from the device into a project saved on the device itself.
 * The files are stored inside the project (as data URLs), so no account and
 * no connection are needed.
 */
const LocalDeviceFileChooser = ({
  options,
  createNewResource,
  onChooseResources,
  automaticallyOpenIfPossible,
}: {|
  options: ChooseResourceOptions,
  createNewResource: () => gdResource,
  onChooseResources: (resources: Array<gdResource>) => void,
  automaticallyOpenIfPossible?: boolean,
|}): React.Node => {
  const inputRef = React.useRef<?HTMLInputElement>(null);
  const hasAutomaticallyOpenedInput = React.useRef<boolean>(false);
  const [isImporting, setIsImporting] = React.useState<boolean>(false);
  const [error, setError] = React.useState<?Error>(null);

  React.useLayoutEffect(
    () => {
      if (automaticallyOpenIfPossible && !hasAutomaticallyOpenedInput.current) {
        hasAutomaticallyOpenedInput.current = true;
        if (inputRef.current) inputRef.current.click();
      }
    },
    [automaticallyOpenIfPossible]
  );

  const importFiles = React.useCallback(
    async (files: FileList) => {
      setIsImporting(true);
      setError(null);
      try {
        const resources: Array<gdResource> = [];
        for (let index = 0; index < files.length; index++) {
          const file = files[index];
          // The project is stored on the device with its resources embedded:
          // keeping the file content as a data URL makes it self-contained.
          const fileContent = await convertBlobToDataURL(file);
          const newResource = createNewResource();
          newResource.setFile(fileContent);
          newResource.setName(file.name);
          newResource.setOrigin('local-file', file.name);
          resources.push(newResource);
        }
        if (resources.length) onChooseResources(resources);
      } catch (importError) {
        console.error('Unable to read the selected file(s):', importError);
        setError(importError);
      } finally {
        setIsImporting(false);
      }
    },
    [createNewResource, onChooseResources]
  );

  return (
    <ColumnStackLayout noMargin>
      <Paper variant="outlined" background="medium">
        <Line expand>
          <Column expand>
            <input
              type="file"
              ref={inputRef}
              multiple={options.multiSelection}
              accept={getInputAcceptedMimesAndExtensions(options.resourceKind)}
              disabled={isImporting}
              onChange={event => {
                const files = event.currentTarget.files;
                if (files && files.length) importFiles(files);
                // Allow to pick the same file again later.
                event.currentTarget.value = '';
              }}
            />
          </Column>
        </Line>
      </Paper>
      {isImporting ? (
        <AlertMessage kind="info">
          <Trans>Reading the file(s)...</Trans>
        </AlertMessage>
      ) : null}
      {error ? (
        <AlertMessage kind="error">
          <Trans>
            The file could not be read. Try again, or choose a smaller file.
          </Trans>
        </AlertMessage>
      ) : null}
      <AlertMessage kind="info">
        <Trans>
          The file(s) are stored inside the project on this device. No account
          or connection is needed. For a game saved on GDevelop Cloud, the
          file is uploaded when you save the game. For 3D models, use a .glb
          file with its textures inside.
        </Trans>
      </AlertMessage>
    </ColumnStackLayout>
  );
};

const browserResourceSources: Array<ResourceSource> = [
  ...allResourceKindsAndMetadata.map(({ kind, createNewResource }) => {
    const sourceName = `upload-${kind}`;
    return {
      name: sourceName,
      displayName: t`File(s) from your device`,
      displayTab: 'import',
      shouldCreateResource: true,
      shouldGuessAnimationsFromName: true,
      // $FlowFixMe[incompatible-type]
      kind,
      renderComponent: (props: ResourceSourceComponentProps) => {
        const onChooseResources = (resources: Array<gdResource>) =>
          props.onChooseResources({
            selectedResources: resources,
            selectedSourceName: sourceName,
          });

        // The files are read directly from the device, for every project,
        // including the ones saved on GDevelop Cloud: no account and no save
        // on the Cloud are needed to import a file.
        return (
          <LocalDeviceFileChooser
            createNewResource={createNewResource}
            onChooseResources={onChooseResources}
            options={props.options}
            key={`local-file-chooser-${kind}`}
            automaticallyOpenIfPossible={
              !!props.automaticallyOpenIfPossible
            }
          />
        );
      },
    };
  }),
  ...resourcesKindSupportedByResourceStore
    .map(kind => {
      const source = allResourceKindsAndMetadata.find(
        resourceSource => resourceSource.kind === kind
      );
      if (!source) return null;
      const sourceName = `resource-store-${kind}`;
      // $FlowFixMe[incompatible-type]
      return {
        name: sourceName,
        displayName: t`Choose from asset store`,
        displayTab: 'standalone',
        shouldCreateResource: true,
        shouldGuessAnimationsFromName: false,
        kind,
        renderComponent: (props: ResourceSourceComponentProps) => (
          <ResourceStoreChooser
            selectedResourceIndex={props.selectedResourceIndex}
            onSelectResource={props.onSelectResource}
            options={props.options}
            key={`resource-store-${kind}`}
          />
        ),
        renderPrimaryAction: ({
          resource,
          onChooseResources,
        }: ResourceSourceComponentPrimaryActionProps) => (
          <DialogPrimaryButton
            primary
            key="add-resource"
            label={
              kind === 'font' ? (
                <Trans>Install font</Trans>
              ) : (
                <Trans>Add to project</Trans>
              )
            }
            disabled={!resource}
            onClick={() => {
              if (!resource) return;
              const chosenResourceUrl = resource.url;
              const newResource = source.createNewResource();
              newResource.setFile(chosenResourceUrl);
              const resourceCleanedName = isPublicAssetResourceUrl(
                chosenResourceUrl
              )
                ? extractDecodedFilenameWithExtensionFromPublicAssetResourceUrl(
                    chosenResourceUrl
                  )
                : path.basename(chosenResourceUrl);
              newResource.setName(resourceCleanedName);
              newResource.setOrigin('gdevelop-asset-store', chosenResourceUrl);

              onChooseResources({
                selectedResources: [newResource],
                selectedSourceName: sourceName,
              });
            }}
          />
        ),
      };
    })
    .filter(Boolean),
  ...allResourceKindsAndMetadata.map(({ kind, createNewResource }) => {
    const sourceName = `project-resources-${kind}`;
    // $FlowFixMe[incompatible-type]
    return {
      name: sourceName,
      displayName: t`Project resources`,
      displayTab: 'standalone',
      shouldCreateResource: false,
      shouldGuessAnimationsFromName: false,
      hideInResourceEditor: true,
      kind,
      renderComponent: (props: ResourceSourceComponentProps) => (
        <ProjectResourcesChooser
          project={props.project}
          onResourcesSelected={props.onResourcesSelected}
          // $FlowFixMe[incompatible-type]
          resourceKind={kind}
          key={`project-resources-${kind}`}
          multiSelection={props.options.multiSelection}
        />
      ),
      renderPrimaryAction: ({
        selectedResources,
        onChooseResources,
      }: ResourceSourceComponentPrimaryActionProps) => (
        <DialogPrimaryButton
          primary
          key="select-resources"
          label={
            !selectedResources ||
            !selectedResources.length ||
            selectedResources.length === 1 ? (
              <Trans>Select resource</Trans>
            ) : (
              <Trans>Select {selectedResources.length} resources</Trans>
            )
          }
          disabled={!selectedResources || !selectedResources.length}
          onClick={() => {
            if (!selectedResources || !selectedResources.length) return;
            onChooseResources({
              selectedResources,
              selectedSourceName: sourceName,
            });
          }}
        />
      ),
    };
  }),
  ...allResourceKindsAndMetadata.map(({ kind, createNewResource }) => {
    const sourceName = `url-chooser-${kind}`;
    // $FlowFixMe[incompatible-type]
    return {
      name: sourceName,
      displayName: t`Use a public URL`,
      displayTab: 'import-advanced',
      shouldCreateResource: true,
      shouldGuessAnimationsFromName: false,
      kind,
      renderComponent: (props: ResourceSourceComponentProps) => (
        <UrlChooser
          createNewResource={createNewResource}
          onChooseResources={(resources: Array<gdResource>) =>
            props.onChooseResources({
              selectedResources: resources,
              selectedSourceName: sourceName,
            })
          }
          options={props.options}
          key={`url-chooser-${kind}`}
        />
      ),
    };
  }),
];

export default browserResourceSources;
