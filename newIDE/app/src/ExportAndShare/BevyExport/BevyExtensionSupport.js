// @flow
/**
 * GDevelop extensions that the Rust + Bevy export can run.
 *
 * GDevelop ships many extensions. The 3D Rust player has no sprite, no
 * physics engine and no Pixi renderer, so only the extensions that move 3D
 * objects are wired here:
 *
 * - Top-down movement behavior: moves the object from the arrow keys.
 * - Platformer behavior + platform behavior: gravity, jump, floors.
 * - Destroy outside behavior: deletes the object when it leaves the camera.
 *
 * The events of these behaviors (IsMoving, IsOnFloor, SimulateJumpKey...) are
 * turned into small actions the Rust interpreter knows (see `events.rs`).
 * Every other extension instruction is listed in the export report, so the
 * user sees what the Rust export does not run yet.
 */

export type BevyBehaviorDef = {|
  /** Kind read by the Rust engine: `topDown`, `platformer`, `platform`,
   * `destroyOutside`. */
  kind: string,
  /** Name of the behavior in GDevelop. */
  name: string,
  acceleration: number,
  deceleration: number,
  maxSpeed: number,
  gravity: number,
  jumpSpeed: number,
  maxFallingSpeed: number,
  jumpSustainTime: number,
  allowDiagonals: boolean,
  rotateObject: boolean,
  angleOffset: number,
  angularMaxSpeed: number,
  ignoreDefaultControls: boolean,
  extraBorder: number,
  graceDistance: number,
|};

const toNumber = (value: any, fallback: number): number => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const toBoolean = (value: any, fallback: boolean): boolean => {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  const text = String(value).trim().toLowerCase();
  if (text === 'true' || text === 'yes' || text === '1') return true;
  if (text === 'false' || text === 'no' || text === '0') return false;
  return fallback;
};

/** Last part of an extension type: `A::B::C` gives `C`. */
export const lastTypeSegment = (type: string): string => {
  const parts = String(type).split('::');
  return parts[parts.length - 1] || String(type);
};

/** True for the type of an instruction or a behavior of an extension. */
export const isExtensionType = (type: string): boolean =>
  typeof type === 'string' && type.indexOf('::') !== -1;

const defaultBehavior = (kind: string, name: string): BevyBehaviorDef => ({
  kind,
  name,
  acceleration: 400,
  deceleration: 1500,
  maxSpeed: 200,
  gravity: 1050,
  jumpSpeed: 700,
  maxFallingSpeed: 800,
  jumpSustainTime: 0.3,
  allowDiagonals: true,
  rotateObject: false,
  angleOffset: 0,
  angularMaxSpeed: 180,
  ignoreDefaultControls: false,
  extraBorder: 0,
  graceDistance: 100,
});

/**
 * Converts the behaviors of a GDevelop object into the definitions the Rust
 * engine reads. Unknown behaviors are left out: the Rust player cannot run
 * them.
 */
export const buildBehaviorDefs = (
  behaviors: Array<any>
): Array<BevyBehaviorDef> => {
  const result: Array<BevyBehaviorDef> = [];
  (behaviors || []).forEach(behavior => {
    if (!behavior || !behavior.type) return;
    const name = String(behavior.name || lastTypeSegment(behavior.type));
    const id = lastTypeSegment(behavior.type);
    if (id === 'TopDownMovementBehavior') {
      const def = defaultBehavior('topDown', name);
      def.acceleration = toNumber(behavior.acceleration, def.acceleration);
      def.deceleration = toNumber(behavior.deceleration, def.deceleration);
      def.maxSpeed = toNumber(behavior.maxSpeed, def.maxSpeed);
      def.allowDiagonals = toBoolean(behavior.allowDiagonals, true);
      def.rotateObject = toBoolean(behavior.rotateObject, false);
      def.angleOffset = toNumber(behavior.angleOffset, 0);
      def.angularMaxSpeed = toNumber(
        behavior.angularMaxSpeed,
        def.angularMaxSpeed
      );
      def.ignoreDefaultControls = toBoolean(
        behavior.ignoreDefaultControls,
        false
      );
      result.push(def);
      return;
    }
    if (id === 'PlatformerObjectBehavior') {
      const def = defaultBehavior('platformer', name);
      def.acceleration = toNumber(behavior.acceleration, def.acceleration);
      def.deceleration = toNumber(behavior.deceleration, def.deceleration);
      def.maxSpeed = toNumber(behavior.maxSpeed, def.maxSpeed);
      def.gravity = toNumber(behavior.gravity, def.gravity);
      def.jumpSpeed = toNumber(behavior.jumpSpeed, def.jumpSpeed);
      def.maxFallingSpeed = toNumber(
        behavior.maxFallingSpeed,
        def.maxFallingSpeed
      );
      def.jumpSustainTime = toNumber(
        behavior.jumpSustainTime,
        def.jumpSustainTime
      );
      def.ignoreDefaultControls = toBoolean(
        behavior.ignoreDefaultControls,
        false
      );
      result.push(def);
      return;
    }
    if (id === 'PlatformBehavior') {
      result.push(defaultBehavior('platform', name));
      return;
    }
    if (id === 'DestroyOutsideBehavior' || id === 'DestroyOutside') {
      const def = defaultBehavior('destroyOutside', name);
      def.extraBorder = toNumber(behavior.extraBorder, 0);
      def.graceDistance = toNumber(behavior.unseenGraceDistance, 100);
      result.push(def);
      return;
    }
  });
  return result;
};

// ---------------------------------------------------------------------------
// Instructions
// ---------------------------------------------------------------------------

const objectAndValue = (parameters: Array<any>) => ({
  object: String(parameters[0] === undefined ? '' : parameters[0]),
  op: String(parameters[2] === undefined ? '=' : parameters[2]) || '=',
  value: String(parameters[3] === undefined ? '' : parameters[3]),
});

/** Conditions of extensions: (parameters) -> condition for the Rust engine. */
export const EXTENSION_CONDITIONS: {
  [string]: (parameters: Array<any>) => any,
} = {
  IsMoving: parameters => ({
    kind: 'behaviorMoving',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
  }),
  IsOnFloor: parameters => ({
    kind: 'behaviorOnFloor',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
  }),
  IsJumping: parameters => ({
    kind: 'behaviorJumping',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
  }),
  CanJump: parameters => ({
    kind: 'behaviorCanJump',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
  }),
  IsObjectOnScreen: () => ({ kind: 'always', inverted: true }),
  // Rotation on Z is the angle of the object in the Rust engine.
  RotationZ: parameters => ({
    kind: 'objectAngle',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    comparison: String(parameters[2] === undefined ? '=' : parameters[2]) ||
      '=',
    value: String(parameters[3] === undefined ? '' : parameters[3]),
  }),
};

/**
 * The operator and the value are the last two parameters of these actions,
 * with or without a behavior parameter in the middle.
 */
const lastOperatorAndValue = (parameters: Array<any>) => ({
  op: String(parameters[parameters.length - 2] || '='),
  value: String(parameters[parameters.length - 1] || ''),
});

/** A 3D rotation action: `Scene3D::SetRotationX` and the other axes. */
const rotationAction = (axis: string) => (parameters: Array<any>) => ({
  kind: 'setRotation',
  object: String(parameters[0] === undefined ? '' : parameters[0]),
  axis,
  ...lastOperatorAndValue(parameters),
});

/** A 3D scale action: `Scene3D::SetScaleX` and the other axes. */
const scaleAction = (axis: string) => (parameters: Array<any>) => ({
  kind: 'setScale',
  object: String(parameters[0] === undefined ? '' : parameters[0]),
  axis,
  ...lastOperatorAndValue(parameters),
});

/** Actions of extensions: (parameters) -> action for the Rust engine. */
export const EXTENSION_ACTIONS: { [string]: (parameters: Array<any>) => any } = {
  SimulateLeftKey: parameters => ({
    kind: 'simulateKey',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    key: 'Left',
  }),
  SimulateRightKey: parameters => ({
    kind: 'simulateKey',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    key: 'Right',
  }),
  SimulateUpKey: parameters => ({
    kind: 'simulateKey',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    key: 'Up',
  }),
  SimulateDownKey: parameters => ({
    kind: 'simulateKey',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    key: 'Down',
  }),
  SimulateJumpKey: parameters => ({
    kind: 'simulateKey',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    key: 'Jump',
  }),
  SimulateControl: parameters => ({
    kind: 'simulateKey',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    key: String(parameters[2] === undefined ? 'Left' : parameters[2]),
  }),
  SimulateStick: () => ({ kind: 'always' }),
  IgnoreDefaultControls: parameters => ({
    kind: 'setBehaviorFlag',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    name: 'ignoreDefaultControls',
    value: toBoolean(parameters[2], true),
  }),
  Acceleration: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'acceleration',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  Deceleration: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'deceleration',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  MaxSpeed: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'maxSpeed',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  Gravity: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'gravity',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  JumpSpeed: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'jumpSpeed',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  MaxFallingSpeed: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'maxFallingSpeed',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  SetExtraBorder: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'extraBorder',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  AllowDiagonals: parameters => ({
    kind: 'setBehaviorFlag',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    name: 'allowDiagonals',
    value: toBoolean(parameters[2], true),
  }),
  // Other names of the same settings: projects written with older versions of
  // the behaviors use the "Set..." form.
  SetAcceleration: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'acceleration',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  SetDeceleration: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'deceleration',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  SetMaxSpeed: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'maxSpeed',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  SetGravity: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'gravity',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  SetJumpSpeed: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'jumpSpeed',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  SetMaxFallingSpeed: parameters => ({
    kind: 'setBehaviorValue',
    object: objectAndValue(parameters).object,
    name: 'maxFallingSpeed',
    op: objectAndValue(parameters).op,
    value: objectAndValue(parameters).value,
  }),
  SetAllowDiagonals: parameters => ({
    kind: 'setBehaviorFlag',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    name: 'allowDiagonals',
    value: toBoolean(parameters[2], true),
  }),
  SetRotateObject: parameters => ({
    kind: 'setBehaviorFlag',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    name: 'rotateObject',
    value: toBoolean(parameters[2], true),
  }),
  RotateObject: parameters => ({
    kind: 'setBehaviorFlag',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    name: 'rotateObject',
    value: toBoolean(parameters[2], true),
  }),

  // 3D object rotation and scale (`Extensions/3D`).
  SetRotationX: rotationAction('x'),
  SetRotationY: rotationAction('y'),
  SetRotationZ: rotationAction('z'),
  SetScaleX: scaleAction('x'),
  SetScaleY: scaleAction('y'),
  SetScaleZ: scaleAction('z'),

  // A flip is a negative scale in the Rust engine.
  FlipX: parameters => ({
    kind: 'setScale',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    axis: 'x',
    op: '*',
    value: '-1',
  }),
  FlipY: parameters => ({
    kind: 'setScale',
    object: String(parameters[0] === undefined ? '' : parameters[0]),
    axis: 'y',
    op: '*',
    value: '-1',
  }),
};

/**
 * Extensions of GDevelop and what the Rust export does with them. The list
 * holds the extensions a game uses most; the export report shows the ones a
 * project really uses.
 */
export const KNOWN_EXTENSIONS: Array<{|
  id: string,
  label: string,
  support: 'full' | 'partial' | 'none',
  note: string,
|}> = [
  {
    id: 'Scene3D',
    label: '3D (boxes, models, lights, camera)',
    support: 'full',
    note:
      'Box and model objects, background color, ambient, directional and hemisphere lights, camera, rotation and scale. Fog and other effects are not drawn.',
  },
  {
    id: 'TopDownMovementBehavior',
    label: 'Top-down movement',
    support: 'full',
    note: 'Moves on X/Y from the arrow keys, accelerates, rotates the object.',
  },
  {
    id: 'PlatformBehavior',
    label: 'Platformer + platform',
    support: 'partial',
    note: 'Gravity, jump, floors and walls. Ladders and grabbing are not there.',
  },
  {
    id: 'DestroyOutsideBehavior',
    label: 'Destroy outside screen',
    support: 'partial',
    note: 'Deletes the object outside the camera area.',
  },
  {
    id: 'TextObject',
    label: 'Text',
    support: 'none',
    note: 'The Rust player draws 3D objects only.',
  },
  {
    id: 'TileMap',
    label: 'Tile map',
    support: 'none',
    note: 'No 2D tile renderer in the Rust player.',
  },
  {
    id: 'TiledSpriteObject',
    label: 'Tiled sprite',
    support: 'none',
    note: 'No 2D tile renderer in the Rust player.',
  },
  {
    id: 'PanelSpriteObject',
    label: 'Panel sprite',
    support: 'none',
    note: 'No 2D sprite renderer in the Rust player.',
  },
  {
    id: 'ParticleSystem',
    label: 'Particle system',
    support: 'none',
    note: 'Bevy particles are not wired.',
  },
  {
    id: 'TweenBehavior',
    label: 'Tween',
    support: 'none',
    note: 'Tweens are not wired yet.',
  },
  {
    id: 'Physics2Behavior',
    label: 'Physics 2D',
    support: 'none',
    note: 'The Rust player has no physics engine.',
  },
  {
    id: 'Physics3DBehavior',
    label: 'Physics 3D',
    support: 'none',
    note: 'The Rust player has no physics engine.',
  },
  {
    id: 'PathfindingBehavior',
    label: 'Pathfinding',
    support: 'none',
    note: 'No pathfinding yet.',
  },
  {
    id: 'DraggableBehavior',
    label: 'Draggable',
    support: 'none',
    note: 'No pointer picking of 3D objects yet.',
  },
  {
    id: 'AnchorBehavior',
    label: 'Anchor',
    support: 'none',
    note: 'The Rust player does not use the 2D screen layout.',
  },
  {
    id: 'PrimitiveDrawing',
    label: 'Primitive drawing',
    support: 'none',
    note: 'No 2D drawing in the Rust player.',
  },
  {
    id: 'SpatialSound',
    label: 'Spatial sound',
    support: 'partial',
    note: 'Sounds play, but not at a 3D position.',
  },
  {
    id: 'Screenshot',
    label: 'Screenshot',
    support: 'none',
    note: 'Not wired.',
  },
  {
    id: 'SaveState',
    label: 'Save state',
    support: 'none',
    note: 'Not wired.',
  },
  {
    id: 'Inventory',
    label: 'Inventory',
    support: 'none',
    note: 'Not wired.',
  },
  {
    id: 'LinkedObjects',
    label: 'Linked objects',
    support: 'none',
    note: 'Not wired.',
  },
  {
    id: 'SceneNavigation',
    label: 'Scene navigation',
    support: 'none',
    note: 'Only the first scene is exported.',
  },
  {
    id: 'AdMob',
    label: 'AdMob',
    support: 'none',
    note: 'Ads are not added to the Rust project.',
  },
  {
    id: 'Health',
    label: 'Health',
    support: 'partial',
    note: 'The variables of the extension work; the life bar is not drawn.',
  },
  {
    id: 'HealthBehavior',
    label: 'Health behavior',
    support: 'none',
    note: 'Not wired in the Rust player.',
  },
  {
    id: 'Flash',
    label: 'Flash',
    support: 'none',
    note: 'No color flash on the 3D objects yet.',
  },
  {
    id: 'Opacity',
    label: 'Opacity',
    support: 'none',
    note: 'The Rust player does not change the opacity of 3D objects yet.',
  },
  {
    id: 'Sticker',
    label: 'Sticker',
    support: 'none',
    note: 'No 2D overlay in the Rust player.',
  },
  {
    id: 'LightObject',
    label: 'Light',
    support: 'partial',
    note: 'The lights of the layer are used; a light object is not exported.',
  },
  {
    id: 'Object3D',
    label: '3D object',
    support: 'partial',
    note: 'Position, rotation, scale, visibility and variables are exported.',
  },
  {
    id: 'VariablesExtension',
    label: 'Variables',
    support: 'full',
    note: 'Scene, global and object variables (numbers and text) run.',
  },
  {
    id: 'CameraExtension',
    label: 'Camera',
    support: 'partial',
    note:
      'Camera position and rotation run, and the camera can follow an object. Zoom and viewports do not run.',
  },
  {
    id: 'AudioExtension',
    label: 'Audio',
    support: 'partial',
    note:
      'Sounds and music play with volume and pitch. Channels are not separate, and stop/pause is not wired.',
  },
];

/**
 * What the Rust engine runs, shown in the export dialog before the export so
 * the developer knows what the game will do.
 */
export const ENGINE_CAPABILITIES: Array<{|
  title: string,
  note: string,
|}> = [
  {
    title: 'Objects',
    note: '3D boxes and 3D models, with their color, size, rotation and behaviors.',
  },
  {
    title: 'Scene',
    note:
      'Background color of the scene, ambient light, directional and hemisphere lights from the layer effects, camera field of view and clipping planes.',
  },
  {
    title: 'Movement',
    note:
      'Position on X, Y and Z, angle, center, put around a position, rotation on the three axes, scale and flip, delete, show, hide, create by name.',
  },
  {
    title: 'Scenes',
    note:
      'Every scene of the project keeps its own 2D/3D mode. Change, push and pop scene run.',
  },
  {
    title: 'Loops',
    note: 'A repeat event with a fixed count from 0 to 20 runs.',
  },
  {
    title: 'Variables',
    note:
      'Scene, global and object variables, numbers and text, and boolean toggle.',
  },
  {
    title: 'Input',
    note: 'Keyboard and mouse or touch, pressed, just pressed and released.',
  },
  {
    title: 'Camera',
    note: 'Position, rotation, and centering the camera on an object.',
  },
  {
    title: 'Sound',
    note: 'Sounds and music, with volume and pitch.',
  },
  {
    title: 'Behaviors',
    note:
      'Top-down movement, platformer, platform, and destroy outside the screen.',
  },
];
