// @flow
/**
 * Model of the sprites made with the 2D Sprite Maker.
 *
 * A drawing is made of *parts* (a torso, a head, an arm...). Each part has its
 * own bitmap, made of layers, and a pivot (the joint it rotates around).
 * An *animation* is a list of key frames: each one stores the position and
 * rotation of every part. Frames in between key frames are interpolated.
 *
 * The model is serialized as JSON inside the metadata of the image resource
 * created when the drawing is saved in the project, so that a drawing can be
 * reopened and edited later.
 */

export const spriteMakerMetadataKey = 'spriteMaker';
export const spriteMakerDocumentVersion = 1;
export const maxPartDimension = 512;
export const maxDocumentDimension = 1024;

export type SpriteMakerLayer = {|
  id: string,
  name: string,
  visible: boolean,
  opacity: number,
  image: string,
|};

export type SpriteMakerPart = {|
  id: string,
  name: string,
  width: number,
  height: number,
  // Position of the joint, in the coordinates of the part bitmap.
  pivotX: number,
  pivotY: number,
  // Position of the part in the drawing, when it's not moved by an animation.
  x: number,
  y: number,
  rotation: number,
  layers: Array<SpriteMakerLayer>,
|};

export type SpriteMakerPartTransform = {|
  x: number,
  y: number,
  rotation: number,
|};

export type SpriteMakerFrame = {|
  transforms: { [partId: string]: SpriteMakerPartTransform },
|};

export type SpriteMakerDocument = {|
  version: number,
  // Stable identifier, used to find the resources of the drawing when it's
  // saved again (even if it was renamed).
  id: string,
  name: string,
  width: number,
  height: number,
  parts: Array<SpriteMakerPart>,
  frames: Array<SpriteMakerFrame>,
  fps: number,
  animationName: string,
|};

let nextId = 1;
export const makeId = (prefix: string): string =>
  prefix + '-' + Date.now().toString(36) + '-' + nextId++;

export const createEmptyImage = (width: number, height: number): string => {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas.toDataURL('image/png');
};

export const createLayer = (
  width: number,
  height: number,
  name: string
): SpriteMakerLayer => ({
  id: makeId('layer'),
  name,
  visible: true,
  opacity: 1,
  image: createEmptyImage(width, height),
});

export const createPart = (
  name: string,
  width: number = 128,
  height: number = 128
): SpriteMakerPart => ({
  id: makeId('part'),
  name,
  width,
  height,
  pivotX: Math.round(width / 2),
  pivotY: Math.round(height / 2),
  x: 0,
  y: 0,
  rotation: 0,
  layers: [createLayer(width, height, 'Layer 1')],
});

export const getPartRestTransform = (
  part: SpriteMakerPart
): SpriteMakerPartTransform => ({
  x: part.x,
  y: part.y,
  rotation: part.rotation,
});

export const createFrame = (
  document: SpriteMakerDocument,
  transforms?: { [partId: string]: SpriteMakerPartTransform }
): SpriteMakerFrame => {
  const frameTransforms = {};
  document.parts.forEach(part => {
    frameTransforms[part.id] =
      transforms && transforms[part.id]
        ? { ...transforms[part.id] }
        : getPartRestTransform(part);
  });
  return { transforms: frameTransforms };
};

export const createEmptyDocument = (
  name: string = 'NewSprite'
): SpriteMakerDocument => {
  const document: SpriteMakerDocument = {
    version: spriteMakerDocumentVersion,
    id: makeId('sprite'),
    name,
    width: 128,
    height: 128,
    parts: [createPart('Body', 128, 128)],
    frames: [],
    fps: 12,
    animationName: 'Idle',
  };
  return { ...document, frames: [createFrame(document)] };
};

/**
 * Time (in seconds) of a key frame in the animation.
 */
export const getFrameTime = (
  document: SpriteMakerDocument,
  frameIndex: number
): number => frameIndex / Math.max(1, document.fps);

export const getAnimationDuration = (document: SpriteMakerDocument): number => {
  const frameCount = document.frames.length;
  if (frameCount <= 1) return 1 / Math.max(1, document.fps);
  return (frameCount - 1) / Math.max(1, document.fps);
};

const lerp = (from: number, to: number, ratio: number): number =>
  from + (to - from) * ratio;

const lerpAngle = (from: number, to: number, ratio: number): number => {
  let difference = ((((to - from) % 360) + 540) % 360) - 180;
  return from + difference * ratio;
};

/**
 * Return the transform of every part at a given time, interpolating between
 * the surrounding key frames.
 */
export const sampleDocumentAtTime = (
  document: SpriteMakerDocument,
  timeInSeconds: number
): { [partId: string]: SpriteMakerPartTransform } => {
  const frames = document.frames;
  const result = {};
  if (!frames.length) {
    document.parts.forEach(part => {
      result[part.id] = getPartRestTransform(part);
    });
    return result;
  }

  const frameDuration = 1 / Math.max(1, document.fps);
  const position = Math.max(0, timeInSeconds) / frameDuration;
  const fromIndex = Math.min(frames.length - 1, Math.floor(position));
  const toIndex = Math.min(frames.length - 1, fromIndex + 1);
  const ratio = Math.min(1, Math.max(0, position - fromIndex));
  const fromFrame = frames[fromIndex];
  const toFrame = frames[toIndex];

  document.parts.forEach(part => {
    const from = fromFrame.transforms[part.id] || getPartRestTransform(part);
    const to = toFrame.transforms[part.id] || from;
    result[part.id] = {
      x: lerp(from.x, to.x, ratio),
      y: lerp(from.y, to.y, ratio),
      rotation: lerpAngle(from.rotation, to.rotation, ratio),
    };
  });
  return result;
};

const imageCache: Map<string, HTMLImageElement> = new Map();

export const loadImage = (dataUrl: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const cachedImage = dataUrl ? imageCache.get(dataUrl) : null;
    if (cachedImage && cachedImage.complete) {
      resolve(cachedImage);
      return;
    }
    const image = new Image();
    image.onload = () => {
      if (dataUrl) imageCache.set(dataUrl, image);
      resolve(image);
    };
    image.onerror = () => reject(new Error('Unable to load an image.'));
    image.src = dataUrl;
  });

/**
 * Draw the layers of a part in a canvas, and return it.
 */
export const renderPartToCanvas = async (
  part: SpriteMakerPart,
  targetCanvas?: HTMLCanvasElement
): Promise<HTMLCanvasElement> => {
  const canvas = targetCanvas || document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(part.width));
  canvas.height = Math.max(1, Math.round(part.height));
  const context = canvas.getContext('2d');
  if (!context) return canvas;
  context.clearRect(0, 0, canvas.width, canvas.height);
  for (const layer of part.layers) {
    if (!layer.visible || !layer.image) continue;
    try {
      const image = await loadImage(layer.image);
      context.globalAlpha = Math.min(1, Math.max(0, layer.opacity));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
    } catch (error) {
      // A layer that can't be read is skipped: the rest of the part is
      // still drawn.
    }
  }
  context.globalAlpha = 1;
  return canvas;
};

/**
 * Draw every part of the drawing at a given time in a canvas.
 */
export const renderDocumentAtTime = async (
  document: SpriteMakerDocument,
  timeInSeconds: number,
  targetCanvas: HTMLCanvasElement,
  options?: {|
    transparentBackground?: boolean,
    backgroundColor?: string,
  |}
): Promise<HTMLCanvasElement> => {
  targetCanvas.width = Math.max(1, Math.round(document.width));
  targetCanvas.height = Math.max(1, Math.round(document.height));
  const context = targetCanvas.getContext('2d');
  if (!context) return targetCanvas;

  context.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
  if (options && !options.transparentBackground) {
    context.fillStyle =
      (options && options.backgroundColor) || 'rgb(30, 32, 38)';
    context.fillRect(0, 0, targetCanvas.width, targetCanvas.height);
  }

  const transforms = sampleDocumentAtTime(document, timeInSeconds);
  for (const part of document.parts) {
    const transform = transforms[part.id] || getPartRestTransform(part);
    const partCanvas = await renderPartToCanvas(part);
    context.save();
    context.translate(transform.x, transform.y);
    context.rotate((transform.rotation * Math.PI) / 180);
    context.drawImage(partCanvas, -part.pivotX, -part.pivotY);
    context.restore();
  }
  return targetCanvas;
};

/**
 * Number of frames exported for the animation, so that the interpolation
 * between key frames is visible in the game.
 */
export const getExportedFrameCount = (
  document: SpriteMakerDocument
): number => {
  const keyFrameCount = Math.max(1, document.frames.length);
  return Math.min(60, (keyFrameCount - 1) * 2 + 1);
};

export const serializeDocument = (document: SpriteMakerDocument): string =>
  JSON.stringify(document);

export const areDocumentsEqual = (
  first: SpriteMakerDocument,
  second: SpriteMakerDocument
): boolean => serializeDocument(first) === serializeDocument(second);

const toNumber = (
  value: mixed,
  defaultValue: number,
  minimum?: number,
  maximum?: number
): number => {
  const number = typeof value === 'number' ? value : parseFloat(String(value));
  if (!isFinite(number)) return defaultValue;
  if (typeof minimum === 'number' && number < minimum) return minimum;
  if (typeof maximum === 'number' && number > maximum) return maximum;
  return number;
};

const toString = (value: mixed, defaultValue: string): string =>
  typeof value === 'string' ? value : defaultValue;

/**
 * Read a document from the JSON saved in a resource metadata. Return null
 * if the data is not a sprite made with the sprite maker.
 */
export const unserializeDocument = (
  serializedMetadata: string
): ?SpriteMakerDocument => {
  if (!serializedMetadata) return null;
  let metadata;
  try {
    metadata = JSON.parse(serializedMetadata);
  } catch (error) {
    return null;
  }
  const documentData =
    metadata && typeof metadata === 'object'
      ? metadata[spriteMakerMetadataKey]
      : null;
  if (!documentData || typeof documentData !== 'object') return null;

  const parts = Array.isArray(documentData.parts)
    ? documentData.parts
        .filter(part => part && typeof part === 'object')
        .map(part => {
          const width = toNumber(part.width, 128, 1, maxDocumentDimension);
          const height = toNumber(part.height, 128, 1, maxDocumentDimension);
          const layers = Array.isArray(part.layers)
            ? part.layers
                .filter(layer => layer && typeof layer === 'object')
                .map((layer, index) => ({
                  id: toString(layer.id, makeId('layer')),
                  name: toString(layer.name, 'Layer ' + (index + 1)),
                  visible: layer.visible !== false,
                  opacity: toNumber(layer.opacity, 1, 0, 1),
                  image: toString(layer.image, ''),
                }))
            : [];
          return {
            id: toString(part.id, makeId('part')),
            name: toString(part.name, 'Part'),
            width,
            height,
            pivotX: toNumber(part.pivotX, width / 2),
            pivotY: toNumber(part.pivotY, height / 2),
            x: toNumber(part.x, 0),
            y: toNumber(part.y, 0),
            rotation: toNumber(part.rotation, 0),
            layers: layers.length
              ? layers
              : [createLayer(width, height, 'Layer 1')],
          };
        })
        .filter(part => part.layers.length > 0)
    : [];
  if (!parts.length) return null;

  const frames = Array.isArray(documentData.frames)
    ? documentData.frames
        .filter(frame => frame && typeof frame === 'object')
        .map(frame => {
          const transforms = {};
          const rawTransforms =
            frame.transforms && typeof frame.transforms === 'object'
              ? frame.transforms
              : {};
          Object.keys(rawTransforms).forEach(partId => {
            const transform = rawTransforms[partId];
            if (!transform || typeof transform !== 'object') return;
            transforms[partId] = {
              x: toNumber(transform.x, 0),
              y: toNumber(transform.y, 0),
              rotation: toNumber(transform.rotation, 0),
            };
          });
          return { transforms };
        })
    : [];

  const document: SpriteMakerDocument = {
    version: spriteMakerDocumentVersion,
    id: toString(documentData.id, makeId('sprite')),
    name: toString(documentData.name, 'DrawnSprite'),
    width: toNumber(documentData.width, 256, 1, maxDocumentDimension),
    height: toNumber(documentData.height, 256, 1, maxDocumentDimension),
    parts,
    frames,
    fps: toNumber(documentData.fps, 12, 1, 60),
    animationName: toString(documentData.animationName, 'Idle'),
  };
  if (!document.frames.length) {
    document.frames.push(createFrame(document));
  }
  return document;
};

/**
 * Read the sprite maker data of a resource, if any.
 */
export const getSpriteMakerDataFromResource = (
  resource: gdResource
): ?{ document: SpriteMakerDocument, name: string } => {
  const document = unserializeDocument(resource.getMetadata());
  if (!document) return null;
  return { document, name: document.name };
};

export const isDrawnSpriteResource = (resource: gdResource): boolean =>
  !!unserializeDocument(resource.getMetadata());
