// @flow
const gd: libGDevelop = global.gd;

export const getInstanceInLayoutWithPersistentUuid = (
  initialInstancesContainer: gdInitialInstancesContainer,
  persistentUuid: string
): gdInitialInstance | null => {
  if (initialInstancesContainer.getInstancesCount() === 0) return null;
  let matchingInstance = null;
  const instanceGetter = new gd.InitialInstanceJSFunctor();
  // $FlowFixMe[incompatible-type] - invoke is not writable
  // $FlowFixMe[cannot-write]
  instanceGetter.invoke = instancePtr => {
    // $FlowFixMe[incompatible-type] - wrapPointer is not exposed
    const instance: gdInitialInstance = gd.wrapPointer(
      // $FlowFixMe[incompatible-type]
      instancePtr,
      gd.InitialInstance
    );
    if (instance.getPersistentUuid() === persistentUuid) {
      matchingInstance = instance;
    }
  };
  // $FlowFixMe[incompatible-type] - JSFunctor is incompatible with Functor
  initialInstancesContainer.iterateOverInstances(instanceGetter);
  instanceGetter.delete();
  return matchingInstance;
};

export const getInstancesInLayoutForObject = (
  initialInstancesContainer: gdInitialInstancesContainer,
  objectName: string
): Array<gdInitialInstance> => {
  if (initialInstancesContainer.getInstancesCount() === 0) return [];
  const objectInstances = [];
  const instanceGetter = new gd.InitialInstanceJSFunctor();
  // $FlowFixMe[incompatible-type] - invoke is not writable
  // $FlowFixMe[cannot-write]
  instanceGetter.invoke = instancePtr => {
    // $FlowFixMe[incompatible-type] - wrapPointer is not exposed
    const instance: gdInitialInstance = gd.wrapPointer(
      // $FlowFixMe[incompatible-type]
      instancePtr,
      gd.InitialInstance
    );
    if (instance.getObjectName() === objectName) {
      objectInstances.push(instance);
    }
  };
  // $FlowFixMe[incompatible-type] - JSFunctor is incompatible with Functor
  initialInstancesContainer.iterateOverInstances(instanceGetter);
  instanceGetter.delete();
  return objectInstances;
};

export const getInstancesInLayoutForLayer = (
  initialInstancesContainer: gdInitialInstancesContainer,
  layerName: string
): Array<gdInitialInstance> => {
  if (initialInstancesContainer.getInstancesCount() === 0) return [];
  const objectInstances = [];
  const instanceGetter = new gd.InitialInstanceJSFunctor();
  // $FlowFixMe[incompatible-type] - invoke is not writable
  // $FlowFixMe[cannot-write]
  instanceGetter.invoke = instancePtr => {
    // $FlowFixMe[incompatible-type] - wrapPointer is not exposed
    const instance: gdInitialInstance = gd.wrapPointer(
      // $FlowFixMe[incompatible-type]
      instancePtr,
      gd.InitialInstance
    );
    if (instance.getLayer() === layerName) {
      objectInstances.push(instance);
    }
  };
  // $FlowFixMe[incompatible-type] - JSFunctor is incompatible with Functor
  initialInstancesContainer.iterateOverInstances(instanceGetter);
  instanceGetter.delete();
  return objectInstances;
};

export const getInstanceCountInLayoutForObject = (
  initialInstancesContainer: gdInitialInstancesContainer,
  objectName: string
): number => {
  return getInstancesInLayoutForObject(initialInstancesContainer, objectName)
    .length;
};

/**
 * The scene the game starts with: the scene set as the first scene, or the
 * first scene of the list when none was set (or when it was deleted).
 */
export const getStartSceneName = (project: gdProject): string => {
  const firstLayout = project.getFirstLayout();
  if (firstLayout && project.hasLayoutNamed(firstLayout)) return firstLayout;
  return project.getLayoutsCount() > 0 ? project.getLayoutAt(0).getName() : '';
};

/**
 * Update the scene names stored in the "scene" properties of a behavior, or
 * of one of its overridings (only properties actually set are updated).
 */
const renameSceneNameInBehaviorProperties = (
  behavior: gdBehavior,
  oldName: string,
  newName: string
): void => {
  const properties = behavior.getProperties();
  properties
    .keys()
    .toJSArray()
    .forEach(propertyName => {
      const property = properties.get(propertyName);
      if (property.getType().toLowerCase() !== 'scene') return;
      if (!behavior.hasPropertyValue(propertyName)) return;
      if (property.getValue() === oldName) {
        behavior.updateProperty(propertyName, newName);
      }
    });
};

const renameSceneNameInObjectsContainer = (
  objectsContainer: gdObjectsContainer,
  oldName: string,
  newName: string
): void => {
  for (let i = 0; i < objectsContainer.getObjectsCount(); i++) {
    const object = objectsContainer.getObjectAt(i);
    object
      .getAllBehaviorNames()
      .toJSArray()
      .forEach(behaviorName => {
        renameSceneNameInBehaviorProperties(
          object.getBehavior(behaviorName),
          oldName,
          newName
        );
      });
  }
};

const renameSceneNameInInitialInstances = (
  initialInstancesContainer: gdInitialInstancesContainer,
  getObject: string => ?gdObject,
  oldName: string,
  newName: string
): void => {
  if (initialInstancesContainer.getInstancesCount() === 0) return;

  const instanceGetter = new gd.InitialInstanceJSFunctor();
  // $FlowFixMe[incompatible-type] - invoke is not writable
  // $FlowFixMe[cannot-write]
  instanceGetter.invoke = instancePtr => {
    // $FlowFixMe[incompatible-type] - wrapPointer is not exposed
    const instance: gdInitialInstance = gd.wrapPointer(
      // $FlowFixMe[incompatible-type]
      instancePtr,
      gd.InitialInstance
    );
    const object = getObject(instance.getObjectName());
    if (!object) return;
    object
      .getAllBehaviorNames()
      .toJSArray()
      .forEach(behaviorName => {
        if (!instance.hasBehaviorOverridingNamed(behaviorName)) return;
        renameSceneNameInBehaviorProperties(
          instance.getBehaviorOverriding(behaviorName),
          oldName,
          newName
        );
      });
  };
  initialInstancesContainer.iterateOverInstances(instanceGetter);
  instanceGetter.delete();
};

// `newName` is used as-is: ensure it is unique (e.g. via `newNameGenerator`).
export const renameLayoutInProject = (
  project: gdProject,
  oldName: string,
  newName: string
): void => {
  const wasFirstScene = project.getFirstLayout() === oldName;
  project.getLayout(oldName).setName(newName);
  gd.WholeProjectRefactorer.renameLayout(project, oldName, newName);

  // Scenes are also referenced by properties of behaviors (like the "Scene
  // button" behavior): update these references too.
  const projectObjects = project.getObjects();
  const getObjectIn = (
    objectsContainer: gdObjectsContainer,
    objectName: string
  ): ?gdObject => {
    if (objectsContainer.hasObjectNamed(objectName)) {
      return objectsContainer.getObject(objectName);
    }
    if (projectObjects.hasObjectNamed(objectName)) {
      return projectObjects.getObject(objectName);
    }
    return null;
  };

  renameSceneNameInObjectsContainer(projectObjects, oldName, newName);
  for (let i = 0; i < project.getLayoutsCount(); i++) {
    const layout = project.getLayoutAt(i);
    renameSceneNameInObjectsContainer(layout.getObjects(), oldName, newName);
    renameSceneNameInInitialInstances(
      layout.getInitialInstances(),
      objectName => getObjectIn(layout.getObjects(), objectName),
      oldName,
      newName
    );
  }

  if (wasFirstScene) {
    project.setFirstLayout(newName);
  }
};
