// @flow
/**
 * Built-in templates.
 *
 * Each template is a real GDevelop configuration: objects with their content,
 * behaviors configured for the intended use, instance/object variables and the
 * extensions they rely on. They don't depend on any cloud asset: they use
 * objects without external resources (text objects) so that they work as soon
 * as they are inserted, then the user can replace the placeholder visuals with
 * their own sprites/models.
 */
import { type ObjectTemplate } from './TemplateModel';

const createTextObject = ({
  name,
  text,
  characterSize,
  color = '255;255;255',
  variables = [],
  behaviors = [],
}: {|
  name: string,
  text: string,
  characterSize: number,
  color?: string,
  variables?: Array<Object>,
  behaviors?: Array<Object>,
|}): Object => ({
  name,
  type: 'TextObject::Text',
  variables,
  effects: [],
  behaviors,
  string: text,
  font: '',
  textAlignment: 'left',
  characterSize,
  color: { r: 0, g: 0, b: 0 },
  bold: false,
  italic: false,
  underlined: false,
  smoothed: true,
  content: {
    bold: false,
    isOutlineEnabled: false,
    isShadowEnabled: false,
    italic: false,
    outlineColor: '255;255;255',
    outlineThickness: 2,
    shadowAngle: 90,
    shadowBlurRadius: 2,
    shadowColor: '0;0;0',
    shadowDistance: 4,
    shadowOpacity: 127,
    smoothed: true,
    underlined: false,
    text,
    font: '',
    textAlignment: 'left',
    verticalTextAlignment: 'top',
    characterSize,
    lineHeight: 0,
    color,
  },
});

const createModelObject = ({
  name,
  variables = [],
  behaviors = [],
  width = 32,
  height = 64,
  depth = 32,
}: {|
  name: string,
  variables?: Array<Object>,
  behaviors?: Array<Object>,
  width?: number,
  height?: number,
  depth?: number,
|}): Object => ({
  name,
  type: 'Scene3D::Model3DObject',
  variables,
  effects: [],
  behaviors,
  content: {
    modelResourceName: '',
    width,
    height,
    depth,
    rotationX: 0,
    rotationY: 0,
    rotationZ: 0,
    materialType: 'Basic',
    materialTexture: '',
    materialColor: '255;255;255',
    materialEmissiveColor: '0;0;0',
    materialEmissiveIntensity: 0,
    materialMetalness: 0,
    materialRoughness: 0.8,
    materialAlpha: 1,
    materialTextureFiltering: 'Linear',
    materialTextureMappingMode: 'Default',
  },
});

const num = (name: string, value: number): Object => ({
  name,
  type: 'Number',
  value,
});
const str = (name: string, value: string): Object => ({
  name,
  type: 'String',
  value,
});
const bool = (name: string, value: boolean): Object => ({
  name,
  type: 'Boolean',
  value,
});

const physics2Static = (properties?: Object): Object => ({
  name: 'Physics2Behavior',
  type: 'Physics2Behavior::Physics2Behavior',
  properties: {
    bodyType: 'Static',
    shape: 'Box',
    fixedRotation: 'true',
    canSleep: 'true',
    ...properties,
  },
});

const now = Date.now();

const builtInTemplate = (template: {|
  id: string,
  name: string,
  description: string,
  category: string,
  tags: Array<string>,
  objects: Array<Object>,
  requiredExtensions?: Array<string>,
  sceneVariables?: Array<Object>,
|}): ObjectTemplate => ({
  id: `builtin-${template.id}`,
  name: template.name,
  description: template.description,
  category: template.category,
  tags: template.tags,
  objects: template.objects.map(object => ({
    name: object.name,
    type: object.type,
    object,
  })),
  resources: [],
  events: null,
  sceneVariables: template.sceneVariables || null,
  isBuiltIn: true,
  createdAt: now,
  updatedAt: now,
});

const BUILT_IN_TEMPLATES_LIST = [
  builtInTemplate({
    id: 'first-person-player',
    name: 'First-person player',
    description:
      'A 3D player object ready to be used with a first-person camera: 3D character physics behavior, movement/jump speed and mouse sensitivity variables. Assign a 3D model to the object, place it in a 3D scene and use the character controls in your events.',
    category: 'Player',
    tags: ['3d', 'fps', 'camera', 'physics'],
    objects: [
      createModelObject({
        name: 'FPSPlayer',
        variables: [
          num('moveSpeed', 200),
          num('jumpSpeed', 250),
          num('mouseSensitivity', 1.5),
          num('cameraHeight', 60),
          bool('usePointerLock', true),
        ],
        behaviors: [
          {
            name: 'PhysicsCharacter3D',
            type: 'Physics3D::PhysicsCharacter3DBehavior',
            properties: {
              maxSpeed: '200',
              acceleration: '600',
              deceleration: '800',
              slopeMaxAngle: '45',
              canJump: 'true',
              jumpSpeed: '250',
            },
          },
        ],
        width: 32,
        height: 64,
        depth: 32,
      }),
    ],
  }),
  builtInTemplate({
    id: 'third-person-player',
    name: 'Third-person player',
    description:
      'A 3D player object set up for a third-person camera: 3D character physics behavior plus follow distance, height and rotate-speed variables to drive an orbit camera around the player.',
    category: 'Player',
    tags: ['3d', 'third person', 'camera', 'physics'],
    objects: [
      createModelObject({
        name: 'ThirdPersonPlayer',
        variables: [
          num('moveSpeed', 220),
          num('followDistance', 250),
          num('cameraHeight', 120),
          num('cameraRotationSpeed', 120),
          bool('rotateToDirection', true),
        ],
        behaviors: [
          {
            name: 'PhysicsCharacter3D',
            type: 'Physics3D::PhysicsCharacter3DBehavior',
            properties: {
              maxSpeed: '220',
              acceleration: '700',
              deceleration: '900',
              slopeMaxAngle: '45',
              canJump: 'true',
              jumpSpeed: '260',
            },
          },
        ],
        width: 32,
        height: 64,
        depth: 32,
      }),
    ],
  }),
  builtInTemplate({
    id: 'mobile-touch-controls',
    name: 'Mobile touch controls',
    description:
      'On-screen controls for phones and tablets: a draggable joystick knob with its base, plus left/right/jump buttons with the variables used by the usual touch-control events (pressed state, dead zone, maximum distance).',
    category: 'Controls',
    tags: ['mobile', 'touch', 'joystick', 'buttons'],
    objects: [
      createTextObject({
        name: 'JoystickBase',
        text: 'O',
        characterSize: 96,
        color: '255;255;255',
        variables: [num('deadZone', 12), num('maxDistance', 64)],
      }),
      createTextObject({
        name: 'JoystickKnob',
        text: 'O',
        characterSize: 48,
        color: '200;200;200',
        variables: [num('horizontalValue', 0), num('verticalValue', 0)],
        behaviors: [
          {
            name: 'Draggable',
            type: 'DraggableBehavior::Draggable',
            properties: {},
          },
        ],
      }),
      createTextObject({
        name: 'TouchLeftButton',
        text: '<',
        characterSize: 60,
        color: '255;255;255',
        variables: [bool('isPressed', false)],
      }),
      createTextObject({
        name: 'TouchRightButton',
        text: '>',
        characterSize: 60,
        color: '255;255;255',
        variables: [bool('isPressed', false)],
      }),
      createTextObject({
        name: 'TouchJumpButton',
        text: 'Jump',
        characterSize: 32,
        color: '255;255;255',
        variables: [bool('isPressed', false), num('cooldown', 0.2)],
      }),
    ],
  }),
  builtInTemplate({
    id: 'static-physics-object',
    name: 'Static physics object',
    description:
      'An obstacle configured with the Physics2 behavior as a static body with a box shape: it blocks moving objects and never moves on its own. Resize it freely, the collision box follows the object size.',
    category: 'Physics',
    tags: ['physics2', 'static', 'obstacle', 'collision'],
    objects: [
      createTextObject({
        name: 'StaticBlock',
        text: 'Block',
        characterSize: 20,
        color: '120;120;120',
        behaviors: [physics2Static()],
      }),
    ],
  }),
  builtInTemplate({
    id: 'interactable-object',
    name: 'Interactable object',
    description:
      'An object the player can interact with: it stores its interaction radius, its prompt text, its one-time/interruptible state and the identifier of the action it triggers, so that a single generic "interact" event can handle all the objects of the scene.',
    category: 'Gameplay',
    tags: ['interaction', 'prompt', 'rpg'],
    objects: [
      createTextObject({
        name: 'Interactable',
        text: 'E',
        characterSize: 24,
        color: '255;230;120',
        variables: [
          num('interactionRadius', 64),
          str('prompt', 'Press E to interact'),
          str('actionId', 'open'),
          bool('canInteract', true),
          bool('onlyOnce', false),
          bool('alreadyInteracted', false),
        ],
      }),
    ],
  }),
  builtInTemplate({
    id: 'door-system',
    name: 'Door system',
    description:
      'A door object with its lock state, the key it requires, its opening direction and angle, plus a static physics body so the player cannot walk through it while it is closed.',
    category: 'Gameplay',
    tags: ['door', 'key', 'lock', 'physics2'],
    objects: [
      createTextObject({
        name: 'Door',
        text: 'Door',
        characterSize: 20,
        color: '150;110;70',
        variables: [
          bool('isLocked', true),
          str('requiredKey', 'gold_key'),
          bool('isOpen', false),
          num('openAngle', 90),
          num('openDuration', 0.4),
          str('openDirection', 'right'),
        ],
        behaviors: [physics2Static({ shape: 'Box', bodyType: 'Static' })],
      }),
    ],
  }),
  builtInTemplate({
    id: 'collectible-object',
    name: 'Collectible object',
    description:
      'A pickup with its score value, its type, its respawn delay and its collected state, ready to be used by a generic pick-up event (coins, ammo, keys...).',
    category: 'Gameplay',
    tags: ['pickup', 'coin', 'score', 'collectible'],
    objects: [
      createTextObject({
        name: 'Collectible',
        text: '*',
        characterSize: 32,
        color: '255;215;0',
        variables: [
          num('value', 10),
          str('collectibleType', 'coin'),
          bool('isCollected', false),
          num('respawnDelay', 0),
          bool('playSoundOnPickup', true),
        ],
      }),
    ],
  }),
  builtInTemplate({
    id: 'health-system',
    name: 'Health system',
    description:
      'A health holder with current/maximum health, invincibility time after a hit, regeneration delay and a "damage flash" flag, plus a health display object bound to the same variable names. Use it on the player (or on any damageable object) and in your damage events.',
    category: 'Gameplay',
    tags: ['health', 'damage', 'hit', 'hud'],
    objects: [
      createTextObject({
        name: 'HealthHolder',
        text: '',
        characterSize: 20,
        variables: [
          num('health', 100),
          num('maxHealth', 100),
          num('invincibilityTime', 1),
          bool('isInvincible', false),
          num('regenerationDelay', 5),
          num('regenerationAmount', 2),
        ],
      }),
      createTextObject({
        name: 'HealthDisplay',
        text: 'HP',
        characterSize: 24,
        color: '255;80;80',
        variables: [
          str('targetObject', 'HealthHolder'),
          bool('showMaximum', true),
        ],
      }),
    ],
  }),
  builtInTemplate({
    id: 'dialogue-system',
    name: 'Dialogue system',
    description:
      'A dialogue box with the speaker, the current line, the typing speed, the queue of lines and its open state, plus a choice button. Designed to be driven by a single dialogue event reading these variables.',
    category: 'Interface',
    tags: ['dialogue', 'npc', 'text', 'story'],
    objects: [
      createTextObject({
        name: 'DialogueBox',
        text: 'Dialogue',
        characterSize: 22,
        color: '255;255;255',
        variables: [
          str('speaker', ''),
          str('currentText', ''),
          num('typingSpeed', 40),
          bool('isOpen', false),
          bool('isTyping', false),
          str('nextLineId', ''),
        ],
      }),
      createTextObject({
        name: 'DialogueChoiceButton',
        text: 'Continue',
        characterSize: 18,
        color: '255;255;255',
        variables: [str('choiceId', 'continue'), bool('isHovered', false)],
      }),
    ],
  }),
  builtInTemplate({
    id: 'horror-player-setup',
    name: 'Horror game player setup',
    description:
      'A player configured for a horror game: movement and sprint speeds, stamina, flashlight state and battery, fear level and heartbeat rate variables, with the top-down movement behavior already configured.',
    category: 'Player',
    tags: ['horror', 'survival', 'flashlight', 'stamina'],
    objects: [
      createTextObject({
        name: 'HorrorPlayer',
        text: 'Player',
        characterSize: 24,
        color: '230;230;230',
        variables: [
          num('walkSpeed', 120),
          num('runSpeed', 220),
          num('stamina', 100),
          num('maxStamina', 100),
          bool('flashlightOn', false),
          num('flashlightBattery', 100),
          num('fearLevel', 0),
          num('heartbeatRate', 60),
          num('sanity', 100),
        ],
        behaviors: [
          {
            name: 'TopDownMovement',
            type: 'TopDownMovementBehavior::TopDownMovementBehavior',
            properties: {
              maxSpeed: '220',
              acceleration: '1500',
              deceleration: '1800',
              allowDiagonals: 'true',
              rotateObject: 'true',
            },
          },
        ],
      }),
    ],
  }),
  builtInTemplate({
    id: 'first-person-mobile-controls',
    name: 'First-person player with mobile controls',
    description:
      'A 3D first-person player together with on-screen mobile controls: the FPS player with 3D character physics plus a joystick base and knob, left/right buttons and a jump button. Place the player in a 3D scene and drive movement, look and jump from the mobile touch controls.',
    category: 'Player',
    tags: ['3d', 'fps', 'mobile', 'touch', 'controls', 'physics'],
    objects: [
      createModelObject({
        name: 'FPSPlayer',
        variables: [
          num('moveSpeed', 200),
          num('jumpSpeed', 250),
          num('mouseSensitivity', 1.5),
          num('cameraHeight', 60),
          bool('usePointerLock', true),
        ],
        behaviors: [
          {
            name: 'PhysicsCharacter3D',
            type: 'Physics3D::PhysicsCharacter3DBehavior',
            properties: {
              maxSpeed: '200',
              acceleration: '600',
              deceleration: '800',
              slopeMaxAngle: '45',
              canJump: 'true',
              jumpSpeed: '250',
            },
          },
        ],
        width: 32,
        height: 64,
        depth: 32,
      }),
      createTextObject({
        name: 'JoystickBase',
        text: 'O',
        characterSize: 96,
        color: '255;255;255',
        variables: [num('deadZone', 12), num('maxDistance', 64)],
      }),
      createTextObject({
        name: 'JoystickKnob',
        text: 'O',
        characterSize: 48,
        color: '200;200;200',
        variables: [num('horizontalValue', 0), num('verticalValue', 0)],
        behaviors: [
          {
            name: 'Draggable',
            type: 'DraggableBehavior::Draggable',
            properties: {},
          },
        ],
      }),
      createTextObject({
        name: 'TouchLeftButton',
        text: '<',
        characterSize: 60,
        color: '255;255;255',
        variables: [bool('isPressed', false)],
      }),
      createTextObject({
        name: 'TouchRightButton',
        text: '>',
        characterSize: 60,
        color: '255;255;255',
        variables: [bool('isPressed', false)],
      }),
      createTextObject({
        name: 'TouchJumpButton',
        text: 'Jump',
        characterSize: 32,
        color: '255;255;255',
        variables: [bool('isPressed', false), num('cooldown', 0.2)],
      }),
    ],
  }),
];
