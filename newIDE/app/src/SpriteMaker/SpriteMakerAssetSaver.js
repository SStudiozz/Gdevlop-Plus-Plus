// @flow
/**
 * Saving of the drawings made with the 2D Sprite Maker in the project.
 *
 * Every exported frame is saved as an image resource of the project (the first
 * one being the resource shown in the resources list and the asset browser).
 * The complete drawing (parts, layers and animation) is saved as JSON in the
 * metadata of this first resource, so that it can be reopened and edited.
 */
import newNameGenerator from '../Utils/NewNameGenerator';
import { applyResourceDefaults } from '../ResourcesList/ResourceUtils';
import {
  type SpriteMakerDocument,
  getExportedFrameCount,
  renderDocumentAtTime,
  serializeDocument,
  spriteMakerMetadataKey,
  unserializeDocument,
} from './SpriteMakerTypes';

const gd: libGDevelop = global.gd;

export type SpriteMakerSavedAsset = {|
  assetName: string,
  resourceNames: Array<string>,
  frameResourceNames: Array<string>,
  exportedFrameCount: number,
|};

const sanitizeName = (name: string): string => {
  const sanitized = name
    .replace(/[^a-zA-Z0-9_-]+/g, '')
    .replace(/^_+|_+$/g, '');
  return sanitized || 'DrawnSprite';
};

const getMetadataObject = (resource: gdResource): Object => {
  try {
    const metadata = JSON.parse(resource.getMetadata());
    return metadata && typeof metadata === 'object' ? metadata : {};
  } catch (error) {
    return {};
  }
};

const getSpriteMakerId = (resource: gdResource): ?string => {
  const metadata = getMetadataObject(resource);
  const document = metadata[spriteMakerMetadataKey];
  if (document && typeof document === 'object') {
    return typeof document.id === 'string' ? document.id : null;
  }
  return null;
};

const getSpriteMakerFrameId = (resource: gdResource): ?string => {
  const metadata = getMetadataObject(resource);
  return typeof metadata.spriteMakerFrameOf === 'string'
    ? metadata.spriteMakerFrameOf
    : null;
};

/**
 * Remove the resources of a drawing (its frames and the resource holding the
 * drawing data), so that they can be re-created with the new content.
 */
export const removeSpriteMakerAssetResources = (
  project: gdProject,
  documentId: string
): void => {
  const resourcesManager = project.getResourcesManager();
  const resourceNamesToRemove = resourcesManager
    .getAllResourceNames()
    .toJSArray()
    .filter(resourceName => {
      const resource = resourcesManager.getResource(resourceName);
      return (
        getSpriteMakerId(resource) === documentId ||
        getSpriteMakerFrameId(resource) === documentId
      );
    });
  resourceNamesToRemove.forEach(resourceName =>
    resourcesManager.removeResource(resourceName)
  );
};

/**
 * Render the frames of the drawing, so that the interpolation between key
 * frames is visible in the game.
 */
export const renderDocumentFrames = async (
  document: SpriteMakerDocument
): Promise<Array<string>> => {
  const exportedFrameCount = getExportedFrameCount(document);
  const stepInSeconds = 1 / (Math.max(1, document.fps) * 2);
  const frameDataUrls = [];
  for (let index = 0; index < exportedFrameCount; index++) {
    const canvas = document.createElement('canvas');
    await renderDocumentAtTime(document, index * stepInSeconds, canvas, {
      transparentBackground: true,
    });
    frameDataUrls.push(canvas.toDataURL('image/png'));
  }
  return frameDataUrls;
};

const createImageResource = (
  project: gdProject,
  name: string,
  dataUrl: string,
  metadata: string
) => {
  const resource = new gd.ImageResource();
  resource.setName(name);
  resource.setFile(dataUrl);
  resource.setMetadata(metadata);
  applyResourceDefaults(project, resource);
  project.getResourcesManager().addResource(resource);
  // The resources manager makes a copy of the resource.
  resource.delete();
};

/**
 * Save the drawing in the project. Previous resources of this drawing are
 * replaced by the new ones.
 * Return the names of the resources created, which can be used to build a
 * Sprite object.
 */
export const saveSpriteMakerAsset = async ({
  project,
  document,
}: {|
  project: gdProject,
  document: SpriteMakerDocument,
|}): Promise<SpriteMakerSavedAsset> => {
  const frameDataUrls = await renderDocumentFrames(document);
  removeSpriteMakerAssetResources(project, document.id);

  const resourcesManager = project.getResourcesManager();
  const baseName = sanitizeName(document.name);
  const isResourceNameFree = (name: string): boolean =>
    !resourcesManager.hasResource(name);

  const assetName = newNameGenerator(baseName, isResourceNameFree);
  const resourceNames = [];
  const frameResourceNames = [];
  frameDataUrls.forEach((dataUrl, index) => {
    const resourceName =
      index === 0
        ? assetName
        : newNameGenerator(
            `${assetName}_frame_${index}`,
            isResourceNameFree,
            '2'
          );
    frameResourceNames.push(resourceName);
    const metadata =
      index === 0
        ? JSON.stringify({ [spriteMakerMetadataKey]: document })
        : JSON.stringify({ spriteMakerFrameOf: document.id });
    createImageResource(project, resourceName, dataUrl, metadata);
    resourceNames.push(resourceName);
  });

  return {
    assetName,
    resourceNames,
    frameResourceNames,
    exportedFrameCount: frameDataUrls.length,
  };
};

/**
 * Create a Sprite object from the frames of a saved drawing, so that the
 * animation can be used directly in a scene.
 */
export const createSpriteObjectFromDrawnAsset = ({
  project,
  assetName,
  frameResourceNames,
  animationName,
  fps,
  objectsContainer,
}: {|
  project: gdProject,
  assetName: string,
  frameResourceNames: Array<string>,
  animationName: string,
  fps: number,
  objectsContainer?: ?gdObjectsContainer,
|}): ?string => {
  const container = objectsContainer || project.getObjects();
  const objectName = newNameGenerator(assetName, name =>
    container.hasObjectNamed(name)
  );
  const object = container.insertNewObject(
    project,
    'Sprite',
    objectName,
    container.getObjectsCount()
  );
  const animations = gd
    .asSpriteConfiguration(object.getConfiguration())
    .getAnimations();

  const animation = new gd.Animation();
  animation.setName(animationName || 'Idle');
  animation.setDirectionsCount(1);
  const direction = animation.getDirection(0);
  direction.setTimeBetweenFrames(1 / (Math.max(1, fps) * 2));
  direction.setLoop(true);
  frameResourceNames.forEach(resourceName => {
    const sprite = new gd.Sprite();
    sprite.setImageName(resourceName);
    direction.addSprite(sprite);
    sprite.delete();
  });
  animations.addAnimation(animation);
  animation.delete();

  return objectName;
};

/**
 * Names of the resources containing the frames of a drawing, in the order of
 * the animation.
 */
export const getSpriteMakerAssetFrameResourceNames = (
  project: gdProject,
  documentId: string
): Array<string> => {
  const resourcesManager = project.getResourcesManager();
  const baseResourceName = resourcesManager
    .getAllResourceNames()
    .toJSArray()
    .find(resourceName => {
      const resource = resourcesManager.getResource(resourceName);
      return getSpriteMakerId(resource) === documentId;
    });
  const baseName = baseResourceName || '';

  return resourcesManager
    .getAllResourceNames()
    .toJSArray()
    .filter(resourceName => {
      const resource = resourcesManager.getResource(resourceName);
      if (getSpriteMakerFrameId(resource) === documentId) return true;
      return resourceName === baseName;
    })
    .sort((first, second) => {
      const getFrameIndex = (resourceName: string): number => {
        if (resourceName === baseName) return 0;
        const match = resourceName.match(/_frame_(\d+)/);
        return match ? parseInt(match[1], 10) : 0;
      };
      return getFrameIndex(first) - getFrameIndex(second);
    });
};

export type DrawnAssetSummary = {|
  resourceName: string,
  document: SpriteMakerDocument,
|};

/**
 * List the drawings saved in the project (used by the "Drawn" section of the
 * asset browser and by the library of the sprite maker).
 */
export const listDrawnAssets = (
  project: gdProject
): Array<DrawnAssetSummary> => {
  const resourcesManager = project.getResourcesManager();
  const drawnAssets = [];
  resourcesManager
    .getAllResourceNames()
    .toJSArray()
    .forEach(resourceName => {
      const resource = resourcesManager.getResource(resourceName);
      if (resource.getKind() !== 'image') return;
      const document = unserializeDocument(resource.getMetadata());
      if (!document) return;
      drawnAssets.push({ resourceName, document });
    });
  return drawnAssets;
};

export { serializeDocument };
