//@ts-check
/// <reference path="../JsExtensionTypes.d.ts" />
/**
 * Declares a behavior to open a scene from an object, for example a button of
 * a menu: add the behavior to the button, pick the scene in its properties and
 * the player opens that scene by clicking on it.
 *
 * Scenes are listed top to bottom in the Scenes panel in the order they are
 * played, so the first one is the scene the game starts with.
 */
module.exports = {
  createExtension: function (_, gd) {
    const extension = new gd.PlatformExtension();
    extension
      .setExtensionInformation(
        'SceneNavigation',
        _('Scene navigation'),
        _(
          'Open the scenes of your game from objects, for example buttons of a menu.'
        ),
        'GDevelop community',
        'MIT'
      )
      .setShortDescription(
        'Assign a scene to a button: the player opens it by clicking on the button.'
      )
      .setCategory('Scene');
    extension
      .addInstructionOrExpressionGroupMetadata(_('Scene navigation'))
      .setIcon('CppPlatform/Extensions/lightIcon32.png');

    const sceneButtonBehavior = new gd.BehaviorJsImplementation();

    sceneButtonBehavior.updateProperty = function (
      behaviorContent,
      propertyName,
      newValue
    ) {
      if (propertyName === 'scene') {
        behaviorContent.setStringAttribute('scene', newValue);
        return true;
      }
      if (propertyName === 'openOnClick') {
        behaviorContent.setBoolAttribute(
          'openOnClick',
          newValue === 'true' || newValue === true || newValue === '1'
        );
        return true;
      }

      return false;
    };

    sceneButtonBehavior.getProperties = function (behaviorContent) {
      const behaviorProperties = new gd.MapStringPropertyDescriptor();

      behaviorProperties
        .getOrCreate('scene')
        .setValue(behaviorContent.getStringAttribute('scene'))
        .setLabel(_('Scene to open'))
        .setDescription(
          _(
            'The scene opened when the player clicks on the object. Scenes are listed in the order they appear in the Scenes panel.'
          )
        )
        // A scene property is displayed by the editor as a list of the scenes
        // of the project.
        .setType('scene');

      behaviorProperties
        .getOrCreate('openOnClick')
        .setValue(
          behaviorContent.getBoolAttribute('openOnClick') ? 'true' : 'false'
        )
        .setLabel(_('Open when clicked'))
        .setDescription(
          _(
            'Open the scene when the player clicks or taps on the object. Turn it off to only open the scene with the action "Open the scene".'
          )
        )
        .setType('boolean');

      return behaviorProperties;
    };

    sceneButtonBehavior.initializeContent = function (behaviorContent) {
      behaviorContent.setStringAttribute('scene', '');
      behaviorContent.setBoolAttribute('openOnClick', true);
    };

    const behavior = extension
      .addBehavior(
        'SceneButton',
        _('Scene button'),
        'SceneButton',
        _(
          'Opens a scene when the player clicks on the object. Pick the scene in the behavior properties.'
        ),
        '',
        'CppPlatform/Extensions/lightIcon32.png',
        'SceneButton',
        //@ts-ignore The class hierarchy is incorrect leading to a type error, but this is valid.
        sceneButtonBehavior,
        new gd.BehaviorsSharedData()
      )
      .setIncludeFile(
        'Extensions/SceneNavigation/scenebuttonruntimebehavior.js'
      );

    behavior
      .addAction(
        'OpenScene',
        _('Open the scene'),
        _('Open the scene set in the properties of the behavior.'),
        _('Open the scene of _PARAM0_'),
        _('Scene navigation'),
        'CppPlatform/Extensions/lightIcon24.png',
        'CppPlatform/Extensions/lightIcon32.png'
      )
      .addParameter('object', _('Object'), '', false)
      .addParameter('behavior', _('Behavior'), 'SceneButton', false)
      .getCodeExtraInformation()
      .setFunctionName('openScene');

    behavior
      .addCondition(
        'IsSceneOpened',
        _('The scene is opened'),
        _(
          'Check if this behavior has already opened its scene (the scene change is requested at the end of the frame, so it may still be the current one).'
        ),
        _('The scene of _PARAM0_ is opened'),
        _('Scene navigation'),
        'CppPlatform/Extensions/lightIcon24.png',
        'CppPlatform/Extensions/lightIcon32.png'
      )
      .addParameter('object', _('Object'), '', false)
      .addParameter('behavior', _('Behavior'), 'SceneButton', false)
      .getCodeExtraInformation()
      .setFunctionName('isSceneOpened');

    return extension;
  },

  runExtensionSanityTests: function (gd, extension) {
    return [];
  },
};
