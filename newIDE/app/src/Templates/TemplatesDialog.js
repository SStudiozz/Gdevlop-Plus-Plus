// @flow
import * as React from 'react';
import { Trans, t } from '@lingui/macro';
import Dialog, { DialogPrimaryButton } from '../UI/Dialog';
import FlatButton from '../UI/FlatButton';
import TextField from '../UI/TextField';
import RaisedButton from '../UI/RaisedButton';
import Text from '../UI/Text';
import SelectField from '../UI/SelectField';
import SelectOption from '../UI/SelectOption';
import Checkbox from '../UI/Checkbox';
import { ColumnStackLayout, LineStackLayout } from '../UI/Layout';
import { List, ListItem } from '../UI/List';
import useAlertDialog from '../UI/Alert/useAlertDialog';
import { openBlobDownloadUrl } from '../Utils/BlobDownloadUrlHolder';
import { serializeToJSObject } from '../Utils/Serializer';
import { mapFor } from '../Utils/MapFor';
import {
  type ObjectTemplate,
  TEMPLATE_CATEGORIES,
  createTemplatePack,
  readTemplatePack,
} from './TemplateModel';
import {
  listTemplates,
  saveTemplate,
  deleteTemplate,
  duplicateTemplate,
  importTemplates,
  generateTemplateId,
} from './TemplatesStore';
import {
  insertTemplateObjects,
  insertTemplateEvents,
  insertTemplateSceneVariables,
} from './TemplateInsertion';

type Props = {|
  project: gdProject,
  layout: gdLayout,
  objectsContainer: gdObjectsContainer,
  globalObjectsContainer: ?gdObjectsContainer,
  onClose: () => void,
  onObjectsInserted: (objectNames: Array<string>) => void,
  onChange: () => void,
|};

type TemplateEditionProps = {|
  template: ?ObjectTemplate,
  objectsContainer: gdObjectsContainer,
  globalObjectsContainer: ?gdObjectsContainer,
  onCancel: () => void,
  onSubmit: (template: ObjectTemplate) => Promise<void>,
|};

/**
 * Create a template from a selection of the objects of the scene, or edit the
 * metadata of an existing template.
 */
const TemplateEditionDialog = ({
  template,
  objectsContainer,
  onCancel,
  onSubmit,
}: TemplateEditionProps): React.Node => {
  const isCreation = !template;
  const objectNames = mapFor(0, objectsContainer.getObjectsCount(), index =>
    objectsContainer.getObjectAt(index).getName()
  );

  const [name, setName] = React.useState(template ? template.name : '');
  const [description, setDescription] = React.useState(
    template ? template.description : ''
  );
  const [category, setCategory] = React.useState(
    template ? template.category : 'Gameplay'
  );
  const [selectedObjectNames, setSelectedObjectNames] = React.useState<
    Array<string>
  >(
    template
      ? template.objects
          .map(templateObject => templateObject.name)
          .filter(objectName => objectNames.includes(objectName))
      : objectNames
  );
  const [excludedBehaviorKeys, setExcludedBehaviorKeys] = React.useState<
    Set<string>
  >(new Set());
  const [error, setError] = React.useState<?string>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const toggleObjectName = (objectName: string) => {
    setSelectedObjectNames(current =>
      current.includes(objectName)
        ? current.filter(name => name !== objectName)
        : [...current, objectName]
    );
  };

  /**
   * Behaviors carried by the objects of the template. They are listed instead
   * of asking for comma separated tags: each one can be kept in or left out.
   */
  const selectedObjectsBehaviors = React.useMemo(
    () => {
      const behaviors = [];
      selectedObjectNames.forEach(objectName => {
        const object = objectsContainer.getObject(objectName);
        if (!object) return;
        const serializedObject = serializeToJSObject(object);
        (serializedObject.behaviors || []).forEach(behavior => {
          if (!behavior || !behavior.name) return;
          behaviors.push({
            key: `${objectName}::${behavior.name}`,
            objectName,
            name: behavior.name,
            type: typeof behavior.type === 'string' ? behavior.type : '',
          });
        });
      });
      return behaviors;
    },
    [objectsContainer, selectedObjectNames]
  );

  const toggleBehavior = (behaviorKey: string) => {
    setExcludedBehaviorKeys(current => {
      const newExcludedBehaviorKeys = new Set(current);
      if (newExcludedBehaviorKeys.has(behaviorKey)) {
        newExcludedBehaviorKeys.delete(behaviorKey);
      } else {
        newExcludedBehaviorKeys.add(behaviorKey);
      }
      return newExcludedBehaviorKeys;
    });
  };

  const submit = async () => {
    if (!name.trim()) {
      setError('Give a name to this template.');
      return;
    }
    if (!selectedObjectNames.length) {
      setError('Select at least one object to include in the template.');
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const now = Date.now();
      const templateObjects = selectedObjectNames
        .map(objectName => {
          const object = objectsContainer.getObject(objectName);
          if (!object) return null;
          const serializedObject = serializeToJSObject(object);
          const behaviors = serializedObject.behaviors;
          return {
            name: objectName,
            type: object.getType(),
            object: Array.isArray(behaviors)
              ? {
                  ...serializedObject,
                  behaviors: behaviors.filter(
                    behavior =>
                      !behavior ||
                      !behavior.name ||
                      !excludedBehaviorKeys.has(
                        `${objectName}::${behavior.name}`
                      )
                  ),
                }
              : serializedObject,
          };
        })
        .filter(Boolean);

      // Tags are derived from the behaviors kept in the template, so that
      // templates stay searchable without asking for a hand-written list.
      const tags = Array.from(
        new Set(
          selectedObjectsBehaviors
            .filter(behavior => !excludedBehaviorKeys.has(behavior.key))
            .map(behavior =>
              behavior.type
                .split('::')
                .pop()
                .toLowerCase()
            )
            .filter(Boolean)
        )
      );

      await onSubmit({
        id: template ? template.id : generateTemplateId(),
        name: name.trim(),
        description: description.trim(),
        category,
        tags,
        objects: templateObjects,
        resources: template ? template.resources : [],
        events: template ? template.events : null,
        sceneVariables: template ? template.sceneVariables : null,
        isBuiltIn: false,
        createdAt: template ? template.createdAt : now,
        updatedAt: now,
      });
    } catch (submitError) {
      setError(submitError.message || 'The template could not be saved.');
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      title={
        isCreation ? (
          <Trans>Create a template</Trans>
        ) : (
          <Trans>Edit template</Trans>
        )
      }
      open
      onRequestClose={onCancel}
      onApply={submit}
      maxWidth="md"
      flexBody
      actions={[
        <FlatButton
          key="cancel"
          label={<Trans>Cancel</Trans>}
          onClick={onCancel}
        />,
        <DialogPrimaryButton
          key="save"
          primary
          label={
            isCreation ? <Trans>Create template</Trans> : <Trans>Save</Trans>
          }
          onClick={submit}
          disabled={isSubmitting}
        />,
      ]}
    >
      <ColumnStackLayout expand>
        <TextField
          autoFocus="desktop"
          fullWidth
          value={name}
          floatingLabelText={<Trans>Template name</Trans>}
          onChange={(event, newName) => setName(newName)}
        />
        <TextField
          fullWidth
          multiline
          rows={2}
          value={description}
          floatingLabelText={<Trans>Description</Trans>}
          onChange={(event, newDescription) => setDescription(newDescription)}
        />
        <SelectField
          fullWidth
          value={category}
          floatingLabelText={<Trans>Category</Trans>}
          onChange={(event, index, value) => setCategory(value)}
        >
          {TEMPLATE_CATEGORIES.map(categoryName => (
            <SelectOption
              key={categoryName}
              value={categoryName}
              label={categoryName}
            />
          ))}
        </SelectField>
        <Text noMargin>
          <Trans>Objects to include in the template:</Trans>
        </Text>
        <List>
          {objectNames.map(objectName => (
            <ListItem
              key={objectName}
              primaryText={objectName}
              leftIcon={
                <Checkbox
                  checked={selectedObjectNames.includes(objectName)}
                  onCheck={() => toggleObjectName(objectName)}
                />
              }
              onClick={() => toggleObjectName(objectName)}
            />
          ))}
        </List>
        {selectedObjectsBehaviors.length > 0 && (
          <>
            <Text noMargin>
              <Trans>Behaviors to include in the template:</Trans>
            </Text>
            <List>
              {selectedObjectsBehaviors.map(behavior => (
                <ListItem
                  key={behavior.key}
                  primaryText={behavior.name}
                  secondaryText={behavior.type}
                  leftIcon={
                    <Checkbox
                      checked={!excludedBehaviorKeys.has(behavior.key)}
                      onCheck={() => toggleBehavior(behavior.key)}
                    />
                  }
                  onClick={() => toggleBehavior(behavior.key)}
                />
              ))}
            </List>
          </>
        )}
        {error && <Text color="error">{error}</Text>}
      </ColumnStackLayout>
    </Dialog>
  );
};

const TemplatesDialog = ({
  project,
  layout,
  objectsContainer,
  globalObjectsContainer,
  onClose,
  onObjectsInserted,
  onChange,
}: Props): React.Node => {
  const [templates, setTemplates] = React.useState<Array<ObjectTemplate>>([]);
  const [selectedTemplateId, setSelectedTemplateId] = React.useState<?string>(
    null
  );
  const [searchText, setSearchText] = React.useState('');
  const [isLoading, setIsLoading] = React.useState(true);
  const [error, setError] = React.useState<?string>(null);
  const [editionTemplate, setEditionTemplate] = React.useState<
    ?ObjectTemplate | null
  >(null);
  const [isCreatingTemplate, setIsCreatingTemplate] = React.useState(false);
  const fileInputRef = React.useRef<?HTMLInputElement>(null);
  const {
    showAlert,
    showDeleteConfirmation,
    showConfirmation,
  } = useAlertDialog();

  const refreshTemplates = React.useCallback(async () => {
    try {
      const loadedTemplates = await listTemplates();
      setTemplates(loadedTemplates);
      setSelectedTemplateId(currentSelectedTemplateId => {
        if (
          currentSelectedTemplateId &&
          loadedTemplates.some(
            template => template.id === currentSelectedTemplateId
          )
        ) {
          return currentSelectedTemplateId;
        }
        return loadedTemplates.length ? loadedTemplates[0].id : null;
      });
    } catch (loadError) {
      console.error('Unable to list the templates', loadError);
      setError('The templates could not be loaded from this device.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  React.useEffect(
    () => {
      refreshTemplates();
    },
    [refreshTemplates]
  );

  const filteredTemplates = templates.filter(template => {
    if (!searchText.trim()) return true;
    const search = searchText.trim().toLowerCase();
    return (
      template.name.toLowerCase().includes(search) ||
      template.description.toLowerCase().includes(search) ||
      template.category.toLowerCase().includes(search) ||
      template.tags.some(tag => tag.toLowerCase().includes(search))
    );
  });

  const selectedTemplate = templates.find(
    template => template.id === selectedTemplateId
  );

  const insertSelectedTemplate = () => {
    if (!selectedTemplate) return;
    try {
      const result = insertTemplateObjects({
        project,
        objectsContainer,
        globalObjectsContainer,
        template: selectedTemplate,
      });
      const variableWarnings = insertTemplateSceneVariables(
        selectedTemplate,
        layout.getVariables()
      );
      const insertedEventsCount = insertTemplateEvents({
        project,
        layout,
        template: selectedTemplate,
        createdObjectNames: result.createdObjectNames,
      });
      const warnings = [...result.warnings, ...variableWarnings];

      onChange();
      onObjectsInserted(result.createdObjectNames);

      if (warnings.length) {
        showAlert({
          title: t`Template inserted with warnings`,
          message: t`${warnings.join(
            '\n'
          )}\n\nThe template was inserted in the scene (${
            result.createdObjectNames.length
          } object(s) created${
            insertedEventsCount ? `, ${insertedEventsCount} event(s) added` : ''
          }).`,
        });
      }
      onClose();
    } catch (insertError) {
      console.error('Unable to insert the template', insertError);
      showAlert({
        title: t`Unable to insert this template`,
        message: t`The template could not be inserted in this scene. ${insertError.message ||
          ''}`,
      });
    }
  };

  const onExportTemplates = () => {
    const pack = createTemplatePack(
      selectedTemplate ? [selectedTemplate] : templates
    );
    const blob = new Blob([JSON.stringify(pack, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    openBlobDownloadUrl(
      url,
      selectedTemplate
        ? `${selectedTemplate.name}.gdevelop-templates.json`
        : 'gdevelop-templates.json'
    );
    setTimeout(() => URL.revokeObjectURL(url), 60 * 1000);
  };

  const onImportTemplatesFile = async (
    event: SyntheticInputEvent<HTMLInputElement>
  ) => {
    const file = event.target.files && event.target.files[0];
    if (event.target.value) event.target.value = '';
    if (!file) return;

    try {
      const text = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () =>
          reject(new Error('This file could not be read.'));
        reader.readAsText(file);
      });
      const content = JSON.parse(text);
      const importedTemplates = await importTemplates(
        readTemplatePack(content)
      );
      if (!importedTemplates.length) {
        throw new Error('This file does not contain any valid template.');
      }
      await refreshTemplates();
      setSelectedTemplateId(importedTemplates[0].id);
    } catch (importError) {
      console.error('Unable to import templates', importError);
      showAlert({
        title: t`Unable to import these templates`,
        message: t`${importError.message ||
          'The file is not a valid template pack.'}`,
      });
    }
  };

  const onDeleteTemplate = async () => {
    if (!selectedTemplate) return;
    const shouldDelete = await showDeleteConfirmation({
      title: t`Delete this template?`,
      message: t`The template "${
        selectedTemplate.name
      }" will be deleted from this device. Projects where it was already inserted are not modified.`,
      confirmButtonLabel: t`Delete template`,
    });
    if (!shouldDelete) return;

    try {
      await deleteTemplate(selectedTemplate.id);
      setSelectedTemplateId(null);
      await refreshTemplates();
    } catch (deleteError) {
      showAlert({
        title: t`Unable to delete this template`,
        message: t`The template could not be deleted. Try again.`,
      });
    }
  };

  const onDuplicateTemplate = async () => {
    if (!selectedTemplate) return;
    try {
      const copy = await duplicateTemplate(selectedTemplate);
      await refreshTemplates();
      setSelectedTemplateId(copy.id);
    } catch (copyError) {
      showAlert({
        title: t`Unable to duplicate this template`,
        message: t`The template could not be duplicated. Try again.`,
      });
    }
  };

  const onRestoreBuiltInTemplates = async () => {
    const shouldRestore = await showConfirmation({
      title: t`Restore the built-in templates?`,
      message: t`The built-in templates will be added again if they were removed (templates you created are kept).`,
      confirmButtonLabel: t`Restore`,
    });
    if (!shouldRestore) return;

    try {
      const { default: builtInTemplates } = await import('./BuiltInTemplates');
      for (const builtInTemplate of builtInTemplates) {
        if (!templates.some(template => template.id === builtInTemplate.id)) {
          await saveTemplate(builtInTemplate);
        }
      }
      await refreshTemplates();
    } catch (restoreError) {
      showAlert({
        title: t`Unable to restore the built-in templates`,
        message: t`Try again.`,
      });
    }
  };

  return (
    <React.Fragment>
      <Dialog
        title={<Trans>Templates</Trans>}
        open
        onRequestClose={onClose}
        onApply={insertSelectedTemplate}
        maxWidth="md"
        flexBody
        actions={[
          <FlatButton
            key="close"
            label={<Trans>Close</Trans>}
            onClick={onClose}
          />,
          <FlatButton
            key="create"
            label={<Trans>Create a template</Trans>}
            onClick={() => setIsCreatingTemplate(true)}
          />,
          <DialogPrimaryButton
            key="insert"
            primary
            label={<Trans>Insert in this scene</Trans>}
            onClick={insertSelectedTemplate}
            disabled={!selectedTemplate}
          />,
        ]}
      >
        <ColumnStackLayout expand>
          <Text noMargin size="body-small">
            <Trans>
              Reusable objects with their behaviors, variables and content.
              Templates are stored on this device and can be inserted in any
              scene or project.
            </Trans>
          </Text>
          <LineStackLayout noMargin>
            <TextField
              fullWidth
              value={searchText}
              floatingLabelText={<Trans>Search a template</Trans>}
              onChange={(event, text) => setSearchText(text)}
            />
          </LineStackLayout>
          {isLoading && (
            <Text>
              <Trans>Loading templates...</Trans>
            </Text>
          )}
          {error && <Text color="error">{error}</Text>}
          <List>
            {filteredTemplates.map(template => (
              <ListItem
                key={template.id}
                primaryText={template.name}
                secondaryText={`${template.category} · ${
                  template.objects.length
                } object(s)${template.isBuiltIn ? ' · Built-in' : ''}`}
                selected={template.id === selectedTemplateId}
                onClick={() => setSelectedTemplateId(template.id)}
                onDoubleClick={insertSelectedTemplate}
              />
            ))}
          </List>
          {!isLoading && !filteredTemplates.length && (
            <Text>
              <Trans>No template matches this search.</Trans>
            </Text>
          )}
          {selectedTemplate && (
            <ColumnStackLayout noMargin>
              <Text noMargin>{selectedTemplate.description}</Text>
              <Text noMargin size="body-small">
                {`${t`Objects:`} ${selectedTemplate.objects
                  .map(templateObject => templateObject.name)
                  .join(', ')}`}
              </Text>
              {!!selectedTemplate.tags.length && (
                <Text noMargin size="body-small">
                  {`${t`Tags:`} ${selectedTemplate.tags.join(', ')}`}
                </Text>
              )}
              <LineStackLayout noMargin>
                <RaisedButton
                  label={<Trans>Edit</Trans>}
                  onClick={() => setEditionTemplate(selectedTemplate)}
                />
                <RaisedButton
                  label={<Trans>Duplicate</Trans>}
                  onClick={onDuplicateTemplate}
                />
                <RaisedButton
                  label={<Trans>Export</Trans>}
                  onClick={onExportTemplates}
                />
                <RaisedButton
                  label={<Trans>Delete</Trans>}
                  onClick={onDeleteTemplate}
                />
              </LineStackLayout>
            </ColumnStackLayout>
          )}
          <LineStackLayout noMargin>
            <RaisedButton
              label={<Trans>Import a template pack</Trans>}
              onClick={() => {
                if (fileInputRef.current) fileInputRef.current.click();
              }}
            />
            <RaisedButton
              label={<Trans>Restore built-in templates</Trans>}
              onClick={onRestoreBuiltInTemplates}
            />
          </LineStackLayout>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            style={{ display: 'none' }}
            onChange={onImportTemplatesFile}
          />
        </ColumnStackLayout>
      </Dialog>
      {(isCreatingTemplate || editionTemplate) && (
        <TemplateEditionDialog
          template={editionTemplate}
          objectsContainer={objectsContainer}
          globalObjectsContainer={globalObjectsContainer}
          onCancel={() => {
            setIsCreatingTemplate(false);
            setEditionTemplate(null);
          }}
          onSubmit={async template => {
            await saveTemplate(template);
            setIsCreatingTemplate(false);
            setEditionTemplate(null);
            await refreshTemplates();
            setSelectedTemplateId(template.id);
          }}
        />
      )}
    </React.Fragment>
  );
};

export default TemplatesDialog;
