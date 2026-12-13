// @flow
import newNameGenerator from '../Utils/NewNameGenerator';
import {
  unserializeFromJSObject,
  unserializeResourceFromJSObject,
} from '../Utils/Serializer';
import { type ObjectTemplate } from './TemplateModel';

const gd: libGDevelop = global.gd;

export type TemplateInsertionResult = {|
  createdObjectNames: Array<string>,
  warnings: Array<string>,
  insertedEventsCount: number,
|};

/**
 * Replace, in a serialized value, every string that is a key of the map.
 * This is used to rename objects and resources inside the serialized content
 * of a template (object content, behaviors and events), so that inserting a
 * template never breaks another object or an existing resource.
 */
const remapStrings = (value: any, nameMap: Map<string, string>): any => {
  if (typeof value === 'string') {
    const newName = nameMap.get(value);
    return newName === undefined ? value : newName;
  }
  if (Array.isArray(value)) {
    return value.map(item => remapStrings(item, nameMap));
  }
  if (value && typeof value === 'object') {
    const result = {};
    Object.keys(value).forEach(key => {
      result[key] = remapStrings(value[key], nameMap);
    });
    return result;
  }
  return value;
};

const getUniqueObjectName = (
  desiredName: string,
  objectsContainer: gdObjectsContainer,
  globalObjectsContainer: ?gdObjectsContainer
): string =>
  newNameGenerator(
    desiredName,
    name =>
      objectsContainer.hasObjectNamed(name) ||
      (!!globalObjectsContainer && globalObjectsContainer.hasObjectNamed(name)),
    ''
  );

const addTemplateResources = ({
  project,
  template,
  usedResourceNameMap,
}: {|
  project: gdProject,
  template: ObjectTemplate,
  usedResourceNameMap: Map<string, string>,
|}): Array<string> => {
  const warnings = [];
  const resourcesContainer = project.getResourcesManager();

  template.resources.forEach(templateResource => {
    const originalName =
      templateResource && typeof templateResource.name === 'string'
        ? templateResource.name
        : '';
    if (!originalName) return;
    if (usedResourceNameMap.has(originalName)) return;

    const existingResource = resourcesContainer.hasResource(originalName)
      ? resourcesContainer.getResource(originalName)
      : null;
    if (
      existingResource &&
      existingResource.getFile() ===
        (typeof templateResource.file === 'string' ? templateResource.file : '')
    ) {
      // The very same resource is already in the project: reuse it.
      usedResourceNameMap.set(originalName, originalName);
      return;
    }

    const uniqueName = newNameGenerator(
      originalName,
      name => resourcesContainer.hasResource(name),
      ''
    );
    try {
      const resource = new gd.Resource();
      unserializeResourceFromJSObject(resource, templateResource);
      resource.setName(uniqueName);
      resource.setUserAdded(true);
      resourcesContainer.addResource(resource);
      usedResourceNameMap.set(originalName, uniqueName);
    } catch (error) {
      console.warn(
        `Unable to add the resource "${originalName}" of the template:`,
        error
      );
      warnings.push(
        `The resource "${originalName}" could not be added to the project.`
      );
    }
  });

  return warnings;
};

/**
 * Insert all the objects of a template in the given objects container, with
 * their behaviors, variables and content. Names that already exist in the
 * project are changed (and the template content is updated accordingly) so
 * that existing content is never overwritten.
 */
export const insertTemplateObjects = ({
  project,
  objectsContainer,
  globalObjectsContainer,
  template,
}: {|
  project: gdProject,
  objectsContainer: gdObjectsContainer,
  globalObjectsContainer: ?gdObjectsContainer,
  template: ObjectTemplate,
|}): TemplateInsertionResult => {
  const warnings = [];
  const createdObjectNames = [];
  const objectNameMap: Map<string, string> = new Map();
  const resourceNameMap: Map<string, string> = new Map();

  warnings.push(
    ...addTemplateResources({
      project,
      template,
      usedResourceNameMap: resourceNameMap,
    })
  );

  template.objects.forEach(templateObject => {
    const uniqueName = getUniqueObjectName(
      templateObject.name,
      objectsContainer,
      globalObjectsContainer
    );
    objectNameMap.set(templateObject.name, uniqueName);

    let newObject = null;
    try {
      newObject = objectsContainer.insertNewObject(
        project,
        templateObject.type,
        uniqueName,
        objectsContainer.getObjectsCount()
      );
    } catch (error) {
      console.warn(
        `Unable to create the object "${templateObject.name}" of type "${
          templateObject.type
        }":`,
        error
      );
      warnings.push(
        `The object "${templateObject.name}" could not be created: its type "${
          templateObject.type
        }" is probably not available. Install the extension providing it, then insert the template again.`
      );
      return;
    }

    const expectedBehaviorNames = (templateObject.object.behaviors || []).map(
      (behavior: Object) => behavior && behavior.name
    );

    try {
      const contentToInsert = remapStrings(
        {
          ...templateObject.object,
          name: uniqueName,
        },
        new Map([...resourceNameMap, ...objectNameMap])
      );
      unserializeFromJSObject(
        newObject,
        contentToInsert,
        'unserializeFrom',
        project
      );
      // The name of the object in the project is the unique one.
      newObject.setName(uniqueName);
      newObject.resetPersistentUuid();
    } catch (error) {
      console.warn(
        `Unable to restore the content of the object "${templateObject.name}":`,
        error
      );
      warnings.push(
        `The content of the object "${uniqueName}" could not be fully restored.`
      );
    }

    const behaviorNames = newObject.getAllBehaviorNames().toJSArray();
    expectedBehaviorNames.forEach((behaviorName: string) => {
      if (behaviorName && !behaviorNames.includes(behaviorName)) {
        warnings.push(
          `The behavior "${behaviorName}" of the object "${uniqueName}" is not available: install the extension that provides it.`
        );
      }
    });

    createdObjectNames.push(uniqueName);
  });

  return { createdObjectNames, warnings, insertedEventsCount: 0 };
};

/**
 * Add the scene variables of a template to the scene, without overwriting the
 * variables that already exist in it.
 */
export const insertTemplateSceneVariables = (
  template: ObjectTemplate,
  variablesContainer: gdVariablesContainer
): Array<string> => {
  const warnings = [];
  if (!template.sceneVariables) return warnings;

  template.sceneVariables.forEach(variableJson => {
    const name = variableJson && variableJson.name;
    if (!name) return;
    if (variablesContainer.has(name)) {
      warnings.push(
        `The scene variable "${name}" already exists in this scene: the existing one was kept.`
      );
      return;
    }
    try {
      const variable = variablesContainer.insertNew(
        name,
        variablesContainer.count()
      );
      if (typeof variableJson.value === 'number') {
        variable.setValue(variableJson.value);
      } else if (typeof variableJson.value === 'string') {
        variable.setString(variableJson.value);
      } else if (typeof variableJson.value === 'boolean') {
        variable.setBool(variableJson.value);
      }
    } catch (error) {
      console.warn(`Unable to add the scene variable "${name}":`, error);
      warnings.push(`The scene variable "${name}" could not be added.`);
    }
  });

  return warnings;
};

/**
 * Insert the events of a template at the end of the scene events, renaming
 * references to the objects of the template so that they point to the newly
 * created objects.
 */
export const insertTemplateEvents = ({
  project,
  layout,
  template,
  createdObjectNames,
}: {|
  project: gdProject,
  layout: gdLayout,
  template: ObjectTemplate,
  createdObjectNames: Array<string>,
|}): number => {
  if (!template.events || !template.events.length) return 0;
  if (createdObjectNames.length !== template.objects.length) return 0;

  const nameMap: Map<string, string> = new Map();
  template.objects.forEach((templateObject, index) => {
    if (createdObjectNames[index]) {
      nameMap.set(templateObject.name, createdObjectNames[index]);
    }
  });
  if (!nameMap.size) return 0;

  const eventsList = layout.getEvents();
  let insertedCount = 0;

  template.events.forEach(eventJson => {
    try {
      const event = eventsList.insertNewEvent(
        project,
        (eventJson && eventJson.type) || 'BuiltinCommonInstructions::Standard',
        eventsList.getEventsCount()
      );
      unserializeFromJSObject(
        event,
        remapStrings(eventJson, nameMap),
        'unserializeFrom',
        project
      );
      insertedCount++;
    } catch (error) {
      console.warn('Unable to insert an event of the template:', error);
    }
  });

  return insertedCount;
};
