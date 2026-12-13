// @flow
/**
 * Converts a project into the scene file the Bevy player reads
 * (`assets/game/scene.json`): objects, models, sounds and the events that
 * make the game move.
 *
 * This is the in-editor version of `rust-bevy/tools/gdevelop-to-bevy.mjs`.
 * Supported objects: 3D Box (Scene3D::Cube3DObject) and 3D Model
 * (Scene3D::Model3DObject). Other objects are skipped and listed.
 *
 * The events are turned into a small tree of conditions and actions (see the
 * `CONDITIONS` and `ACTIONS` maps below). Events or instructions this export
 * does not know are skipped and listed.
 */
import { serializeToJSObject } from '../../Utils/Serializer';
import {
  buildBehaviorDefs,
  EXTENSION_ACTIONS,
  EXTENSION_CONDITIONS,
  isExtensionType,
  lastTypeSegment,
} from './BevyExtensionSupport';

export type BevyModelFile = {|
  /** Path inside the game data folder, for example `models/rock.glb`. */
  filePath: string,
  /** Where the model can be read: a data:, blob: or http(s): URL. */
  url: string,
|};

export type BevySoundFile = {|
  /** Name of the audio resource in the project. */
  name: string,
  /** Path inside the game data folder, for example `sounds/coin.ogg`. */
  filePath: string,
  url: string,
|};

export type BevyScene = {|
  sceneJson: string,
  models: Array<BevyModelFile>,
  sounds: Array<BevySoundFile>,
  skipped: Array<string>,
  skippedEvents: Array<string>,
  /** Expressions of extensions found in events (`A::B::MaxSpeed()`). */
  skippedExpressions: Array<string>,
  /** Extensions the export runs (behaviors and instructions). */
  supportedExtensions: Array<string>,
  /** Features of the scene the Rust player does not draw (sky, animations). */
  skippedFeatures: Array<string>,
  sceneName: string,
  /** 2D/3D mode saved for this scene. */
  mode: '2d' | '3d',
  eventCount: number,
|};

const DEFAULT_WINDOW_WIDTH = 800;
const DEFAULT_WINDOW_HEIGHT = 600;
const DEFAULT_SIZE = 100;

const toNumber = (value: any, fallback: number): number => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const text = (value: any): string =>
  value === undefined || value === null ? '' : String(value);

const sanitizeFileName = (fileName: string): string => {
  const cleaned = fileName.replace(/[^A-Za-z0-9._-]/g, '_');
  return cleaned || 'model.glb';
};

const getBaseName = (url: string): string => {
  const withoutQuery = url.split('?')[0].split('#')[0];
  const parts = withoutQuery.split('/');
  const lastPart = parts[parts.length - 1] || '';
  try {
    return decodeURIComponent(lastPart);
  } catch (error) {
    return lastPart;
  }
};

const getExtension = (url: string): string => {
  const base = getBaseName(url);
  const index = base.lastIndexOf('.');
  return index === -1 ? '' : base.slice(index + 1).toLowerCase();
};

const hasFileExtension = (fileName: string): boolean =>
  /\.[A-Za-z0-9]+$/.test(fileName);

const addNameSuffix = (fileName: string, suffix: number): string =>
  hasFileExtension(fileName)
    ? fileName.replace(/(\.[A-Za-z0-9]+)$/, `-${suffix}$1`)
    : `${fileName}-${suffix}`;

const parseTint = (tint: any, fallback: Array<number>): Array<number> => {
  if (typeof tint !== 'string') return fallback;
  const parts = tint.split(';').map(value => Number(value));
  if (parts.length < 3 || parts.some(value => !Number.isFinite(value))) {
    return fallback;
  }
  return [parts[0] / 255, parts[1] / 255, parts[2] / 255];
};

/** A 0..255 color component as a 0..1 value. */
const colorUnit = (value: any, fallback: number): number => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(0, Math.min(255, number)) / 255;
};

/**
 * One property of a layer effect. The editor saves the properties as an
 * object (`{ color: '255;255;255' }`); older files use a list of entries.
 */
const getEffectParameter = (effect: any, name: string): any => {
  if (!effect) return undefined;
  if (effect.stringParameters && effect.stringParameters[name] !== undefined) {
    return effect.stringParameters[name];
  }
  if (effect.doubleParameters && effect.doubleParameters[name] !== undefined) {
    return effect.doubleParameters[name];
  }
  const parameters = effect.parameters;
  if (!parameters) return undefined;
  if (Array.isArray(parameters)) {
    const entry = parameters.find(
      parameter => parameter && parameter.name === name
    );
    return entry ? entry.value : undefined;
  }
  return parameters[name];
};

/** True when a layer effect is on. The editor saves "disabled" when off. */
const isEffectEnabled = (effect: any): boolean =>
  !!effect && !!effect.effectType && !effect.disabled && effect.isEnabled !== false;

/** Quote a text so it can go inside a Rust expression. */
const quoteText = (value: string): string =>
  `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** True for the URLs we can read from the editor (browser app). */
const isReadableUrl = (url: string): boolean =>
  /^(data:|blob:|https?:)/.test(url);

/** File name of an URL, or '' when the URL has none (blob:, data:). */
const getUrlFileName = (url: string): string => {
  const baseName = getBaseName(url);
  return baseName.length > 80 ? '' : baseName;
};

const readUint32 = (bytes: Uint8Array, offset: number): number =>
  (bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)) >>>
  0;

/**
 * Size and center of a .glb model, in model units, read from the accessors of
 * its glTF JSON. Used to stretch the model to its GDevelop object size, like
 * GDevelop does. Null when the model cannot be read.
 */
const readGlbBounds = async (
  url: string
): Promise<?{ size: Array<number>, center: Array<number> }> => {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length < 20) return null;
    if (readUint32(bytes, 0) !== 0x46546c67) return null; // glTF binary magic
    const jsonLength = readUint32(bytes, 12);
    if (readUint32(bytes, 16) !== 0x4e4f534a) return null; // JSON chunk
    if (20 + jsonLength > bytes.length) return null;
    const json = JSON.parse(
      new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))
    );
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    (json.meshes || []).forEach(mesh => {
      (mesh.primitives || []).forEach(primitive => {
        const index = primitive.attributes && primitive.attributes.POSITION;
        const accessor =
          index === undefined || !json.accessors ? null : json.accessors[index];
        if (!accessor || !accessor.min || !accessor.max) return;
        for (let axis = 0; axis < 3; axis++) {
          const valueMin = Number(accessor.min[axis]);
          const valueMax = Number(accessor.max[axis]);
          if (!Number.isFinite(valueMin) || !Number.isFinite(valueMax)) return;
          min[axis] = Math.min(min[axis], valueMin);
          max[axis] = Math.max(max[axis], valueMax);
        }
      });
    });
    if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) {
      return null;
    }
    return {
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
      center: [
        (min[0] + max[0]) / 2,
        (min[1] + max[1]) / 2,
        (min[2] + max[2]) / 2,
      ],
    };
  } catch (error) {
    return null;
  }
};

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

const asString = (parameters: Array<any>, index: number): string =>
  text(parameters[index]);

/** The operator and the value are the last two parameters of an action. */
const operatorAndValue = (
  parameters: Array<any>
): {| op: string, value: string |} => {
  const op = asString(parameters, parameters.length - 2) || '=';
  const value = asString(parameters, parameters.length - 1);
  return { op, value };
};

type ConditionBuilder = (parameters: Array<any>) => any;
type ActionBuilder = (parameters: Array<any>) => any;

const CONDITIONS: { [string]: ConditionBuilder } = {
  'BuiltinCommonInstructions::Always': () => ({ kind: 'always' }),
  'BuiltinCommonInstructions::AtTheBeginning': () => ({ kind: 'atStart' }),
  'BuiltinCommonInstructions::Once': () => ({ kind: 'once' }),

  CompareNumbers: parameters => ({
    kind: 'compare',
    left: asString(parameters, 0),
    comparison: asString(parameters, 1),
    right: asString(parameters, 2),
  }),
  CompareStrings: parameters => ({
    kind: 'compareText',
    left: asString(parameters, 0),
    comparison: asString(parameters, 1),
    right: asString(parameters, 2),
  }),

  CompareTimer: parameters => ({
    kind: 'timer',
    name: asString(parameters, 1),
    comparison: asString(parameters, 2),
    seconds: asString(parameters, 3),
  }),
  Timer: parameters => ({
    kind: 'timer',
    name: asString(parameters, 2),
    comparison: '>',
    seconds: asString(parameters, 1),
  }),

  KeyFromTextPressed: parameters => ({
    kind: 'key',
    key: asString(parameters, 1),
    mode: 'down',
  }),
  KeyPressed: parameters => ({
    kind: 'key',
    key: asString(parameters, 1),
    mode: 'down',
  }),
  KeyFromTextJustPressed: parameters => ({
    kind: 'key',
    key: asString(parameters, 1),
    mode: 'just',
  }),
  KeyFromTextJustReleased: parameters => ({
    kind: 'key',
    key: asString(parameters, 1),
    mode: 'released',
  }),
  KeyFromTextReleased: parameters => ({
    kind: 'key',
    key: asString(parameters, 1),
    mode: 'released',
  }),
  KeyReleased: parameters => ({
    kind: 'key',
    key: asString(parameters, 1),
    mode: 'released',
  }),

  MouseButtonFromTextPressed: parameters => ({
    kind: 'mouse',
    button: asString(parameters, 1),
    mode: 'down',
  }),
  MouseButtonPressed: parameters => ({
    kind: 'mouse',
    button: asString(parameters, 1),
    mode: 'down',
  }),
  MouseButtonFromTextReleased: parameters => ({
    kind: 'mouse',
    button: asString(parameters, 1),
    mode: 'released',
  }),
  MouseButtonReleased: parameters => ({
    kind: 'mouse',
    button: asString(parameters, 1),
    mode: 'released',
  }),

  NumberVariable: parameters => ({
    kind: 'var',
    scope: 'scene',
    name: asString(parameters, 0),
    comparison: asString(parameters, 1),
    value: asString(parameters, 2),
  }),
  StringVariable: parameters => ({
    kind: 'varText',
    scope: 'scene',
    name: asString(parameters, 0),
    comparison: asString(parameters, 1),
    value: asString(parameters, 2),
  }),
  VarScene: parameters => ({
    kind: 'var',
    scope: 'scene',
    name: asString(parameters, 0),
    comparison: asString(parameters, 1),
    value: asString(parameters, 2),
  }),
  VarSceneTxt: parameters => ({
    kind: 'varText',
    scope: 'scene',
    name: asString(parameters, 0),
    comparison: asString(parameters, 1),
    value: asString(parameters, 2),
  }),

  NumberObjectVariable: parameters => ({
    kind: 'objectVar',
    object: asString(parameters, 0),
    name: asString(parameters, 1),
    comparison: asString(parameters, 2),
    value: asString(parameters, 3),
  }),
  VarObjet: parameters => ({
    kind: 'objectVar',
    object: asString(parameters, 0),
    name: asString(parameters, 1),
    comparison: asString(parameters, 2),
    value: asString(parameters, 3),
  }),

  PosX: parameters => ({
    kind: 'objectPos',
    object: asString(parameters, 0),
    axis: 'x',
    comparison: asString(parameters, 1),
    value: asString(parameters, 2),
  }),
  PosY: parameters => ({
    kind: 'objectPos',
    object: asString(parameters, 0),
    axis: 'y',
    comparison: asString(parameters, 1),
    value: asString(parameters, 2),
  }),
  Z: parameters => ({
    kind: 'objectPos',
    object: asString(parameters, 0),
    axis: 'z',
    comparison: asString(parameters, parameters.length - 2),
    value: asString(parameters, parameters.length - 1),
  }),
  Angle: parameters => ({
    kind: 'objectAngle',
    object: asString(parameters, 0),
    comparison: asString(parameters, 1),
    value: asString(parameters, 2),
  }),
  Visible: parameters => ({
    kind: 'objectVisible',
    object: asString(parameters, 0),
    visible: true,
  }),
  Invisible: parameters => ({
    kind: 'objectVisible',
    object: asString(parameters, 0),
    visible: false,
  }),
  ObjectIsOnScreen: parameters => ({
    kind: 'objectOnScreen',
    object: asString(parameters, 0),
    onScreen: true,
  }),
  ObjectIsOutsideScreen: parameters => ({
    kind: 'objectOnScreen',
    object: asString(parameters, 0),
    onScreen: false,
  }),

  // Global variables.
  VarGlobal: parameters => ({
    kind: 'var',
    scope: 'global',
    name: asString(parameters, 0),
    comparison: asString(parameters, 1),
    value: asString(parameters, 2),
  }),
  VarGlobalTxt: parameters => ({
    kind: 'varText',
    scope: 'global',
    name: asString(parameters, 0),
    comparison: asString(parameters, 1),
    value: asString(parameters, 2),
  }),

  // The first frame of the scene, also used when the scene is resumed.
  SceneJustBegins: () => ({ kind: 'atStart' }),
  SceneJustResumed: () => ({ kind: 'atStart' }),

  // Angle of the object, in degrees.
  Angle: parameters => ({
    kind: 'objectAngle',
    object: asString(parameters, 0),
    comparison: asString(parameters, 1),
    value: asString(parameters, 2),
  }),
};

const ACTIONS: { [string]: ActionBuilder } = {
  SetX: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setPos',
      object: asString(parameters, 0),
      axis: 'x',
      op,
      value,
    };
  },
  SetY: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setPos',
      object: asString(parameters, 0),
      axis: 'y',
      op,
      value,
    };
  },
  SetZ: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setPos',
      object: asString(parameters, 0),
      axis: 'z',
      op,
      value,
    };
  },
  SetAngle: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return { kind: 'setAngle', object: asString(parameters, 0), op, value };
  },
  Rotate: parameters => ({
    kind: 'rotate',
    object: asString(parameters, 0),
    speed: asString(parameters, 1),
  }),
  SetRotationX: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setRotation',
      object: asString(parameters, 0),
      axis: 'x',
      op,
      value,
    };
  },
  SetRotationY: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setRotation',
      object: asString(parameters, 0),
      axis: 'y',
      op,
      value,
    };
  },
  SetScaleX: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setScale',
      object: asString(parameters, 0),
      axis: 'x',
      op,
      value,
    };
  },
  SetScaleY: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setScale',
      object: asString(parameters, 0),
      axis: 'y',
      op,
      value,
    };
  },
  SetScaleZ: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setScale',
      object: asString(parameters, 0),
      axis: 'z',
      op,
      value,
    };
  },

  Delete: parameters => ({ kind: 'delete', object: asString(parameters, 0) }),

  // Scene management actions. The Rust player loads all scenes from the
  // exported bundle and switches between them without changing their mode.
  Scene: parameters => ({
    kind: 'changeScene',
    scene: asString(parameters, 1),
    clear: asString(parameters, 2) !== 'no',
  }),
  PushScene: parameters => ({
    kind: 'pushScene',
    scene: asString(parameters, 1),
  }),
  PopScene: () => ({ kind: 'popScene' }),
  Quit: () => ({ kind: 'quit' }),
  Hide: parameters => ({ kind: 'hide', object: asString(parameters, 0) }),
  Show: parameters => ({ kind: 'show', object: asString(parameters, 0) }),

  Create: parameters => ({
    kind: 'create',
    object: asString(parameters, 1),
    x: asString(parameters, 2) || '0',
    y: asString(parameters, 3) || '0',
    z: '0',
  }),

  SetNumberVariable: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setVar',
      scope: 'scene',
      name: asString(parameters, 0),
      op,
      value,
    };
  },
  SetStringVariable: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setTextVar',
      scope: 'scene',
      name: asString(parameters, 0),
      op,
      value,
    };
  },
  SetNumberObjectVariable: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setObjectVar',
      object: asString(parameters, 0),
      name: asString(parameters, 1),
      op,
      value,
    };
  },

  SetCameraCenterX: parameters => ({
    kind: 'camera',
    axis: 'x',
    op: asString(parameters, 1) || '=',
    value: asString(parameters, 2),
  }),
  SetCameraCenterY: parameters => ({
    kind: 'camera',
    axis: 'y',
    op: asString(parameters, 1) || '=',
    value: asString(parameters, 2),
  }),
  SetCameraZ: parameters => ({
    kind: 'camera',
    axis: 'z',
    op: asString(parameters, 1) || '=',
    value: asString(parameters, 2),
  }),
  SetCameraRotationX: parameters => ({
    kind: 'cameraRotation',
    axis: 'x',
    op: asString(parameters, 1) || '=',
    value: asString(parameters, 2),
  }),
  SetCameraRotationY: parameters => ({
    kind: 'cameraRotation',
    axis: 'y',
    op: asString(parameters, 1) || '=',
    value: asString(parameters, 2),
  }),

  PlaySound: parameters => ({
    kind: 'playSound',
    sound: asString(parameters, 1),
    looping: asString(parameters, 2) === 'yes',
    volume: asString(parameters, 3) || '100',
    pitch: asString(parameters, 4) || '1',
  }),
  // Channels do not exist in the Rust player: the sound plays as is.
  PlaySoundOnChannel: parameters => ({
    kind: 'playSound',
    sound: asString(parameters, 1),
    looping: asString(parameters, 2) === 'yes',
    volume: asString(parameters, 3) || '100',
    pitch: asString(parameters, 4) || '1',
  }),
  ResetTimer: parameters => ({
    kind: 'resetTimer',
    name: asString(parameters, 1),
  }),

  // Position of both axes in one instruction: it becomes two actions.
  SetXY: parameters => [
    {
      kind: 'setPos',
      object: asString(parameters, 0),
      axis: 'x',
      op: '=',
      value: asString(parameters, 1),
    },
    {
      kind: 'setPos',
      object: asString(parameters, 0),
      axis: 'y',
      op: '=',
      value: asString(parameters, 2),
    },
  ],

  CreateByName: parameters => ({
    kind: 'create',
    object: asString(parameters, 1),
    x: asString(parameters, 2) || '0',
    y: asString(parameters, 3) || '0',
    z: '0',
  }),

  // Variables of the scene.
  ModVarScene: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setVar',
      scope: 'scene',
      name: asString(parameters, 0),
      op,
      value,
    };
  },
  ModVarSceneTxt: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setTextVar',
      scope: 'scene',
      name: asString(parameters, 0),
      op,
      value,
    };
  },

  // Variables of the game (global).
  ModVarGlobal: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setVar',
      scope: 'global',
      name: asString(parameters, 0),
      op,
      value,
    };
  },
  ModVarGlobalTxt: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setTextVar',
      scope: 'global',
      name: asString(parameters, 0),
      op,
      value,
    };
  },

  // Variables of an object.
  ModVarObjet: parameters => {
    const { op, value } = operatorAndValue(parameters);
    return {
      kind: 'setObjectVar',
      object: asString(parameters, 0),
      name: asString(parameters, 1),
      op,
      value,
    };
  },

  // Boolean variables: 1 is true and 0 is false in the Rust engine.
  ToggleSceneVariableAsBoolean: parameters => ({
    kind: 'setVar',
    scope: 'scene',
    name: asString(parameters, 0),
    op: '=',
    value: `1 - Variable(${quoteText(asString(parameters, 0))})`,
  }),
  ToggleGlobalVariableAsBoolean: parameters => ({
    kind: 'setVar',
    scope: 'global',
    name: asString(parameters, 0),
    op: '=',
    value: `1 - GlobalVariable(${quoteText(asString(parameters, 0))})`,
  }),

  // Position of the center: same as SetXY, one operator per axis.
  SetCenter: parameters => [
    {
      kind: 'setPos',
      object: asString(parameters, 0),
      axis: 'x',
      op: asString(parameters, 1) || '=',
      value: asString(parameters, 2),
    },
    {
      kind: 'setPos',
      object: asString(parameters, 0),
      axis: 'y',
      op: asString(parameters, 3) || '=',
      value: asString(parameters, 4),
    },
  ],

  // A point around a position: the Rust expression evaluator has cos and sin.
  PutAroundPosition: parameters => [
    {
      kind: 'setPos',
      object: asString(parameters, 0),
      axis: 'x',
      op: '=',
      value: `(${asString(parameters, 1) || '0'}) + (${
        asString(parameters, 3) || '0'
      }) * cos(${asString(parameters, 4) || '0'})`,
    },
    {
      kind: 'setPos',
      object: asString(parameters, 0),
      axis: 'y',
      op: '=',
      value: `(${asString(parameters, 2) || '0'}) + (${
        asString(parameters, 3) || '0'
      }) * sin(${asString(parameters, 4) || '0'})`,
    },
  ],

  // The camera goes to the object. Camera X and Y use the object position.
  CenterCameraOnObject: parameters => [
    {
      kind: 'camera',
      axis: 'x',
      op: '=',
      value: `${asString(parameters, 0)}.X()`,
    },
    {
      kind: 'camera',
      axis: 'y',
      op: '=',
      value: `${asString(parameters, 0)}.Y()`,
    },
  ],

  // A negative scale is a flip in the Rust engine.
  FlipX: parameters => ({
    kind: 'setScale',
    object: asString(parameters, 0),
    axis: 'x',
    op: '*',
    value: '-1',
  }),
  FlipY: parameters => ({
    kind: 'setScale',
    object: asString(parameters, 0),
    axis: 'y',
    op: '*',
    value: '-1',
  }),

  // Music is a looping sound in the Rust player.
  PlayMusic: parameters => ({
    kind: 'playSound',
    sound: asString(parameters, 1),
    looping: true,
    volume: asString(parameters, 2) || '100',
    pitch: '1',
  }),
  PlayMusicOnChannel: parameters => ({
    kind: 'playSound',
    sound: asString(parameters, 1),
    looping: true,
    volume: asString(parameters, 2) || '100',
    pitch: '1',
  }),
};

const parseInstructions = (
  list: Array<any>,
  builders: { [string]: Function },
  skippedEvents: Set<string>,
  usedExtensions: Set<string>
): Array<any> => {
  const result = [];
  (list || []).forEach(instruction => {
    if (!instruction || instruction.disabled) return;
    const typeObject = instruction.type;
    const type =
      typeof typeObject === 'string'
        ? typeObject
        : typeObject && typeObject.value;
    if (!type) return;
    let builder = builders[type];
    if (!builder && isExtensionType(type)) {
      // An extension instruction: `PlatformBehavior::IsOnFloor` and
      // `PlatformBehavior::PlatformerObjectBehavior::IsOnFloor` both give
      // `IsOnFloor` here.
      const id = lastTypeSegment(type);
      builder =
        builders === CONDITIONS
          ? EXTENSION_CONDITIONS[id]
          : EXTENSION_ACTIONS[id];
      if (builder) usedExtensions.add(String(type).split('::')[0]);
    }
    if (!builder) {
      skippedEvents.add(type);
      return;
    }
    const built = builder(instruction.parameters || []);
    // A builder can give several instructions (SetXY gives two actions).
    const list = Array.isArray(built) ? built : [built];
    list.forEach(item => {
      if (instruction.inverted && builders === CONDITIONS) {
        item.inverted = true;
      }
      result.push(item);
    });
  });
  return result;
};

/**
 * Finds the expressions of extensions in the text of an instruction, like
 * `PlatformBehavior::PlatformerObjectBehavior::MaxSpeed()`. The Rust
 * expression evaluator does not know them, so the export lists them.
 */
const collectExtensionExpressions = (value: any, found: Set<string>) => {
  if (typeof value === 'string') {
    const matches = value.match(/[A-Za-z0-9_]+(?:::[A-Za-z0-9_]+)+\s*\(/g);
    (matches || []).forEach(match => found.add(match.replace(/\s*\($/, '')));
    return;
  }
  if (Array.isArray(value)) {
    value.forEach(item => collectExtensionExpressions(item, found));
    return;
  }
  if (value && typeof value === 'object') {
    Object.keys(value).forEach(key =>
      collectExtensionExpressions(value[key], found)
    );
  }
};

const convertEvents = (
  events: Array<any>,
  skippedEvents: Set<string>,
  usedExtensions: Set<string>,
  skippedExpressions: Set<string>
): Array<any> => {
  const result = [];
  (events || []).forEach(event => {
    if (!event || event.disabled) return;
    const type = text(event.type);
    if (type === 'BuiltinCommonInstructions::Comment') return;
    if (type === 'BuiltinCommonInstructions::Standard') {
      const conditions = parseInstructions(
        event.conditions,
        CONDITIONS,
        skippedEvents,
        usedExtensions
      );
      const actions = parseInstructions(
        event.actions,
        ACTIONS,
        skippedEvents,
        usedExtensions
      );
      [...conditions, ...actions].forEach(instruction =>
        collectExtensionExpressions(instruction, skippedExpressions)
      );
      result.push({
        conditions,
        actions,
        children: convertEvents(
          event.events,
          skippedEvents,
          usedExtensions,
          skippedExpressions
        ),
      });
      return;
    }
    if (
      type === 'BuiltinCommonInstructions::Group' ||
      type === 'BuiltinCommonInstructions::GroupEvent'
    ) {
      const children = convertEvents(
        event.events,
        skippedEvents,
        usedExtensions,
        skippedExpressions
      );
      if (children.length > 0) {
        result.push({
          conditions: [{ kind: 'always' }],
          actions: [],
          children,
        });
      }
      return;
    }
    // A repeat loop with a small fixed count is written as N copies of the
    // body: every frame then runs the body N times, like GDevelop does.
    if (type === 'BuiltinCommonInstructions::Repeat') {
      const parameters = event.parameters || [];
      const count = Number(text(parameters[0]));
      if (Number.isInteger(count) && count >= 0 && count <= 20) {
        const children = convertEvents(
          event.events,
          skippedEvents,
          usedExtensions,
          skippedExpressions
        );
        for (let copy = 0; copy < count; copy++) {
          children.forEach(child => result.push(child));
        }
        return;
      }
      skippedEvents.add(`${type} (count is not a fixed number from 0 to 20)`);
      result.push(
        ...convertEvents(
          event.events,
          skippedEvents,
          usedExtensions,
          skippedExpressions
        )
      );
      return;
    }

    // An "Else" event depends on the event above it. The Rust event tree has
    // no else branch, so its body is not run.
    if (type === 'BuiltinCommonInstructions::Else') {
      skippedEvents.add('Else (no else branch in the Rust engine)');
      return;
    }

    // Else, While, ForEach, Link... are not exported yet.
    skippedEvents.add(type || '(unnamed event)');
    const children = convertEvents(
      event.events,
      skippedEvents,
      usedExtensions,
      skippedExpressions
    );
    if (children.length > 0) {
      result.push({ conditions: [{ kind: 'always' }], actions: [], children });
    }
    return;
  });
  return result;
};

const countEvents = (events: Array<any>): number =>
  (events || []).reduce(
    (total, event) =>
      total +
      1 +
      (event.conditions || []).length +
      (event.actions || []).length +
      countEvents(event.children || []),
    0
  );

export const buildBevyScene = async ({
  project,
  sceneName,
  assetPrefix,
}: {|
  project: gdProject,
  sceneName?: string,
  /**
   * Prefix put in front of the model and sound file names. It keeps two scenes
   * that use files with the same name from overwriting each other.
   */
  assetPrefix?: string,
|}): Promise<BevyScene> => {
  const filePrefix = assetPrefix ? String(assetPrefix) : '';
  const projectObject = serializeToJSObject(project);
  const layouts = projectObject.layouts || [];
  const layout =
    sceneName !== undefined && sceneName !== null
      ? layouts.find((entry: any) => entry && entry.name === sceneName) || null
      : layouts[0];
  if (!layout) {
    throw new Error(
      'This project has no scene, so there is nothing to export.'
    );
  }

  // Every scene of the project keeps its own mode. Build one scene at a time
  // so each scene is exported with the mode saved for that scene only.
  const sceneIndex = layouts.indexOf(layout);

  const properties = projectObject.properties || {};
  const windowWidth = toNumber(properties.windowWidth, DEFAULT_WINDOW_WIDTH);
  const windowHeight = toNumber(properties.windowHeight, DEFAULT_WINDOW_HEIGHT);
  const worldScale = toNumber(layout.renderer3DWorldScale, 100) || 100;
  const toUnits = (value: number): number => value / worldScale;

  const layers = layout.layers || [];
  const baseLayer = layers[0] || {};

  // The per-scene 2D/3D mode chosen by the developer. It is kept on the scene
  // so the exported game uses the same mode as the editor for every scene.
  const editorSettings = layout.uiSettings || {};
  const has3DObjects = [
    ...(projectObject.objects || []),
    ...(layout.objects || []),
  ].some((object: any) =>
    String((object && object.type) || '').startsWith('Scene3D::')
  );
  const mode =
    editorSettings.editorMode === '3d-editor' ||
    editorSettings.gameEditorMode === 'embedded-game'
      ? '3d'
      : editorSettings.editorMode === '2d-editor' ||
        editorSettings.gameEditorMode === 'instances-editor'
      ? '2d'
      : has3DObjects
      ? '3d'
      : '2d';
  const fov = toNumber(baseLayer.camera3DFieldOfView, 45) || 45;
  const near = Math.max(
    toUnits(toNumber(baseLayer.camera3DNearPlaneDistance, 3) || 3),
    0.01
  );
  const far = Math.max(
    toUnits(toNumber(baseLayer.camera3DFarPlaneDistance, 10000) || 10000),
    near * 10
  );

  const cameraX = toUnits(windowWidth / 2);
  const cameraY = -toUnits(windowHeight / 2);
  const cameraZ =
    toUnits(
      baseLayer.camera3DZPos === undefined
        ? 0
        : toNumber(baseLayer.camera3DZPos, 0)
    ) + toUnits((0.5 * windowHeight) / Math.tan((0.5 * fov * Math.PI) / 180));
  const cameraRotationX = toNumber(baseLayer.camera3DRotationX, 0);
  const cameraRotationY = toNumber(baseLayer.camera3DRotationY, 0);

  const objectsByName = new Map();
  [...(projectObject.objects || []), ...(layout.objects || [])].forEach(
    (object: any) => {
      if (object && object.name) objectsByName.set(object.name, object);
    }
  );

  const resources =
    (projectObject.resources && projectObject.resources.resources) || [];
  const resourcesByName = new Map();
  resources.forEach((resource: any) => {
    if (resource && resource.name) resourcesByName.set(resource.name, resource);
  });

  const models: Array<BevyModelFile> = [];
  const sounds: Array<BevySoundFile> = [];
  const soundFiles: { [string]: string } = {};

  const addModel = (resourceName: any): ?string => {
    const resource = resourcesByName.get(resourceName);
    if (!resource || !resource.file) return null;
    const url = String(resource.file);
    if (!isReadableUrl(url)) return null;

    const existing = models.find(model => model.url === url);
    if (existing) return `game/${existing.filePath}`;

    // A blob: or data: URL has no file name: use the resource name, and keep a
    // real extension so the engine picks the glTF loader.
    const rawUrlName = getUrlFileName(url);
    const urlName = rawUrlName ? sanitizeFileName(rawUrlName) : '';
    const resourceFileName = sanitizeFileName(String(resourceName || ''));
    const baseName = hasFileExtension(urlName)
      ? urlName
      : hasFileExtension(resourceFileName)
      ? resourceFileName
      : `${resourceFileName || 'model'}.glb`;
    let fileName = `${filePrefix}${baseName}`;
    let suffix = 2;
    while (models.some(model => model.filePath === `models/${fileName}`)) {
      fileName = addNameSuffix(`${filePrefix}${baseName}`, suffix);
      suffix++;
    }
    models.push({ filePath: `models/${fileName}`, url });
    return `game/models/${fileName}`;
  };

  const addSound = (resourceName: any): boolean => {
    const resource = resourcesByName.get(resourceName);
    if (!resource || !resource.file) return false;
    const url = String(resource.file);
    if (!isReadableUrl(url)) return false;
    if (soundFiles[resourceName]) return true;
    if (sounds.some(sound => sound.url === url)) {
      const existing = sounds.find(sound => sound.url === url);
      if (existing) soundFiles[resourceName] = existing.filePath;
      return true;
    }
    // Keep the real format: the OGG conversion reads the file name to know
    // which sounds are already OGG.
    const extension =
      getExtension(url) || getExtension(String(resourceName || '')) || 'ogg';
    const rawName = sanitizeFileName(
      resourceName || getUrlFileName(url) || 'sound'
    );
    const baseName = hasFileExtension(rawName)
      ? rawName.slice(0, rawName.lastIndexOf('.'))
      : rawName;
    let fileName = `${filePrefix}${baseName}.${extension}`;
    let suffix = 2;
    while (sounds.some(sound => sound.filePath === `sounds/${fileName}`)) {
      fileName = `${filePrefix}${baseName}-${suffix}.${extension}`;
      suffix++;
    }
    sounds.push({ name: resourceName, filePath: `sounds/${fileName}`, url });
    // The player adds "sounds/" itself: the files are copied next to the scene.
    soundFiles[resourceName] = fileName;
    return true;
  };

  const skipped = new Set<string>();
  const skippedEvents = new Set<string>();
  const skippedFeatures = new Set<string>();
  const objects: Array<any> = [];
  const templates: { [string]: any } = {};

  // Layers hidden in the editor are not drawn by the player either.
  const hiddenLayers = new Set<string>();
  layers.forEach((layer: any) => {
    if (layer && layer.visibility === false) {
      hiddenLayers.add(String(layer.name || ''));
    }
  });
  const baseLayerName = String(baseLayer.name || '');

  // 3D lights of a layer are effects: AmbientLight, DirectionalLight and
  // HemisphereLight become the ambient light and the lights of the scene.
  let ambientColor = [
    colorUnit(baseLayer.ambientLightColorR, 0.78),
    colorUnit(baseLayer.ambientLightColorG, 0.78),
    colorUnit(baseLayer.ambientLightColorB, 0.78),
  ];
  let ambientIntensity = 200;
  const sceneLights: Array<any> = [];
  const lightTarget = [cameraX, cameraY, 0];
  layers.forEach((layer: any) => {
    if (!layer || layer.visibility === false) return;
    (layer.effects || []).forEach((effect: any) => {
      if (!isEffectEnabled(effect)) return;
      const effectName = String(effect.effectType);
      const intensity = Math.max(
        0,
        toNumber(getEffectParameter(effect, 'intensity'), 1)
      );
      if (effectName === 'AmbientLight') {
        ambientColor = parseTint(
          getEffectParameter(effect, 'color'),
          ambientColor
        );
        ambientIntensity = 200 * intensity;
        return;
      }
      if (effectName === 'DirectionalLight') {
        const elevation =
          (Math.max(
            0,
            Math.min(90, toNumber(getEffectParameter(effect, 'elevation'), 45))
          ) *
            Math.PI) /
          180;
        const rotation =
          (toNumber(getEffectParameter(effect, 'rotation'), 0) * Math.PI) / 180;
        const distance = 10;
        sceneLights.push({
          type: 'directional',
          color: parseTint(getEffectParameter(effect, 'color'), [1, 1, 1]),
          intensity: 12000 * intensity,
          position: [
            cameraX + distance * Math.cos(elevation) * Math.sin(rotation),
            cameraY + distance * Math.sin(elevation),
            distance * Math.cos(elevation) * Math.cos(rotation),
          ],
          target: lightTarget,
        });
        return;
      }
      if (effectName === 'HemisphereLight') {
        const skyColor = parseTint(
          getEffectParameter(effect, 'skyColor'),
          [1, 1, 1]
        );
        sceneLights.push({
          type: 'directional',
          color: skyColor,
          intensity: 6000 * intensity,
          position: [cameraX, cameraY + 10, 1],
          target: lightTarget,
        });
        ambientColor = [
          (ambientColor[0] + skyColor[0]) / 2,
          (ambientColor[1] + skyColor[1]) / 2,
          (ambientColor[2] + skyColor[2]) / 2,
        ];
        return;
      }
      skippedFeatures.add(`Layer effect ${effectName} (not drawn)`);
    });
  });
  let animationCount = 0;

  const getTemplate = (object: any): ?any => {
    if (!object || !object.name) return null;
    if (templates[object.name]) return templates[object.name];
    const content = object.content || {};
    const width = toNumber(content.width, DEFAULT_SIZE);
    const height = toNumber(content.height, DEFAULT_SIZE);
    const depth = toNumber(content.depth, DEFAULT_SIZE);

    if (object.type === 'Scene3D::Cube3DObject') {
      const template = {
        type: 'box',
        size: [toUnits(width), toUnits(height), toUnits(depth)],
        color: parseTint(content.tint, [0.8, 0.8, 0.8]),
        behaviors: buildBehaviorDefs(object.behaviors),
      };
      templates[object.name] = template;
      return template;
    }
    if (object.type === 'Scene3D::Model3DObject') {
      animationCount += (content.animations || []).length;
      const asset = addModel(content.modelResourceName);
      if (!asset) return null;
      const uniform = Math.min(width, height, depth);
      const template = {
        type: 'model',
        asset,
        size: [toUnits(uniform), toUnits(uniform), toUnits(uniform)],
        scale: [toUnits(uniform), toUnits(uniform), toUnits(uniform)],
        behaviors: buildBehaviorDefs(object.behaviors),
      };
      templates[object.name] = template;
      return template;
    }
    return null;
  };

  (layout.instances || []).forEach((instance: any) => {
    const object = objectsByName.get(instance.name);
    if (!object) {
      skipped.add(`${instance.name} (undefined object)`);
      return;
    }
    const instanceLayer =
      instance.layer === undefined ? baseLayerName : String(instance.layer);
    if (hiddenLayers.has(instanceLayer)) {
      skipped.add(`${instance.name} (on a hidden layer)`);
      return;
    }
    const content = object.content || {};
    const angle = -toNumber(instance.angle, 0);
    const width = toNumber(
      instance.customSize ? instance.width : content.width,
      DEFAULT_SIZE
    );
    const height = toNumber(
      instance.customSize ? instance.height : content.height,
      DEFAULT_SIZE
    );
    const depth = toNumber(content.depth, DEFAULT_SIZE);

    if (object.type === 'Scene3D::Cube3DObject') {
      getTemplate(object);
      objects.push({
        type: 'box',
        name: instance.name,
        size: [toUnits(width), toUnits(height), toUnits(depth)],
        // GDevelop places a 3D object by its top-left-front corner.
        position: [
          toUnits(toNumber(instance.x, 0) + width / 2),
          -toUnits(toNumber(instance.y, 0) + height / 2),
          toUnits(toNumber(instance.z, 0) + depth / 2),
        ],
        rotation: [0, 0, angle],
        color: parseTint(content.tint, [0.8, 0.8, 0.8]),
        behaviors: buildBehaviorDefs(object.behaviors),
      });
      return;
    }

    if (object.type === 'Scene3D::Model3DObject') {
      const asset = addModel(content.modelResourceName);
      if (!asset) {
        skipped.add(`${instance.name} (model file missing)`);
        return;
      }
      getTemplate(object);
      const uniform = Math.min(width, height, depth);
      const scale =
        content.keepAspectRatio === false
          ? [toUnits(width), toUnits(height), toUnits(depth)]
          : [toUnits(uniform), toUnits(uniform), toUnits(uniform)];
      // GDevelop turns glTF models from Y-up to its Z-up world with a 90
      // degree X rotation. Bevy is Y-up, so that rotation is removed.
      objects.push({
        type: 'model',
        name: instance.name,
        asset,
        position: [
          toUnits(toNumber(instance.x, 0) + width / 2),
          -toUnits(toNumber(instance.y, 0) + height / 2),
          toUnits(toNumber(instance.z, 0) + depth / 2),
        ],
        rotation: [
          toNumber(content.rotationX, 0) - 90,
          -toNumber(content.rotationY, 0),
          angle,
        ],
        scale,
        behaviors: buildBehaviorDefs(object.behaviors),
      });
      return;
    }

    skipped.add(`${instance.name} (${object.type})`);
  });

  // Every object of the project can be created by an event.
  objectsByName.forEach(object => {
    if (
      object.type === 'Scene3D::Cube3DObject' ||
      object.type === 'Scene3D::Model3DObject'
    ) {
      getTemplate(object);
    }
  });

  const usedExtensions = new Set<string>();
  const skippedExpressions = new Set<string>();
  const events = convertEvents(
    layout.events || [],
    skippedEvents,
    usedExtensions,
    skippedExpressions
  );
  // Behaviors added to objects are extensions the export runs too.
  objectsByName.forEach(object => {
    (object.behaviors || []).forEach(behavior => {
      if (behavior && behavior.type) {
        usedExtensions.add(String(behavior.type).split('::')[0]);
      }
    });
  });

  // Sounds used by PlaySound actions can also come from the project resources.
  const collectSounds = (list: Array<any>) => {
    (list || []).forEach(event => {
      (event.actions || []).forEach(action => {
        if (action.kind === 'playSound' && action.sound) addSound(action.sound);
      });
      collectSounds(event.children || []);
    });
  };
  collectSounds(events);

  // Measure every model so the player can stretch it to its object size, the
  // way GDevelop does. A model that cannot be read keeps the old behavior.
  const boundsByUrl = new Map();
  await Promise.all(
    models.map(async model => {
      if (boundsByUrl.has(model.url)) return;
      boundsByUrl.set(model.url, await readGlbBounds(model.url));
    })
  );
  const boundsByAsset = new Map();
  models.forEach(model => {
    boundsByAsset.set(`game/${model.filePath}`, boundsByUrl.get(model.url));
  });
  const addModelInfo = (object: any) => {
    if (!object || object.type !== 'model' || !object.asset) return;
    const bounds = boundsByAsset.get(object.asset);
    if (!bounds) return;
    const round = (value: number): number =>
      Math.round(value * 1000000) / 1000000;
    object.modelSize = bounds.size.map(round);
    object.modelCenter = bounds.center.map(round);
  };
  objects.forEach(addModelInfo);
  Object.keys(templates).forEach(name => addModelInfo(templates[name]));

  // The background color of the scene, like the editor shows it.
  const clearColor = [
    colorUnit(layout.r, 0.05),
    colorUnit(layout.v, 0.06),
    colorUnit(layout.b, 0.09),
  ];

  if (animationCount > 0) {
    skippedFeatures.add(
      `${animationCount} model animation(s) (the models keep their first pose)`
    );
  }

  const scene = {
    formatVersion: 2,
    mode,
    name: layout.name,
    worldScale,
    // Size of the screen in project units: the player uses it for the camera
    // bounds ("object is outside the screen") and for the floor.
    window: [windowWidth, windowHeight],
    clearColor,
    ambient: { color: ambientColor, intensity: ambientIntensity },
    camera: {
      position: [cameraX, cameraY, cameraZ],
      target: [cameraX, cameraY, cameraZ - 1],
      fov,
      near,
      far,
      rotation: [cameraRotationX, cameraRotationY, 0],
    },
    // The lights of the layer effects, or one sun when the layer has none.
    lights:
      sceneLights.length > 0
        ? sceneLights
        : [
            {
              type: 'directional',
              position: [cameraX + 5, cameraZ, cameraZ + 5],
              target: [cameraX, cameraY, 0],
              intensity: 12000,
            },
          ],
    objects,
    templates,
    sounds: soundFiles,
    events,
  };

  return {
    sceneJson: JSON.stringify(scene, null, 2),
    models,
    sounds,
    skipped: Array.from(skipped),
    skippedEvents: Array.from(skippedEvents),
    skippedExpressions: Array.from(skippedExpressions),
    supportedExtensions: Array.from(usedExtensions),
    skippedFeatures: Array.from(skippedFeatures),
    sceneName: layout.name,
    mode,
    eventCount: countEvents(events),
  };
};

/**
 * Builds every scene of the project, each with its own explicitly saved 2D/3D
 * mode. Use this for multi-scene exports and for scene transitions.
 */
export const buildBevyScenes = async ({
  project,
}: {|
  project: gdProject,
|}): Promise<Array<BevyScene>> => {
  const projectObject = serializeToJSObject(project);
  const layouts = (projectObject && projectObject.layouts) || [];
  const scenes: Array<BevyScene> = [];
  for (const layout of layouts) {
    if (!layout || !layout.name) continue;
    // Models and sounds of a scene get their own file names, so scenes never
    // overwrite each other when the export puts them together.
    const scene = await buildBevyScene({
      project,
      sceneName: layout.name,
      assetPrefix: `scene${scenes.length + 1}-`,
    });
    scenes.push(scene);
  }
  return scenes;
};

/**
 * Puts every built scene in one file the player loads at startup: each scene
 * keeps its own 2D/3D mode, and `first_scene` says which one starts the game.
 */
export const buildBevySceneBundle = (scenes: Array<BevyScene>): string => {
  if (scenes.length === 0) {
    throw new Error(
      'This project has no scene, so there is nothing to export.'
    );
  }
  const bundle: any = {
    formatVersion: 2,
    first_scene: scenes[0].sceneName,
    scenes: {},
  };
  scenes.forEach(scene => {
    bundle.scenes[scene.sceneName] = JSON.parse(scene.sceneJson);
  });
  return JSON.stringify(bundle, null, 2);
};
