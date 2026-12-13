namespace gdjs {
  const logger = new gdjs.Logger('Scene button');

  /**
   * A behavior that opens a scene, typically on a button of a menu: the scene
   * is picked in the behavior properties, which list the scenes of the project
   * in the order they are played.
   *
   * @category Behaviors > Scene
   */
  export class SceneButtonRuntimeBehavior extends gdjs.RuntimeBehavior {
    _sceneName: string;
    _openOnClick: boolean;
    _hasRequestedSceneChange: boolean = false;
    _workingPoint: FloatPoint = [0, 0];

    constructor(
      instanceContainer: gdjs.RuntimeInstanceContainer,
      behaviorData: any,
      owner: gdjs.RuntimeObject
    ) {
      super(instanceContainer, behaviorData, owner);

      this._sceneName =
        typeof behaviorData.scene === 'string' ? behaviorData.scene : '';
      this._openOnClick =
        behaviorData.openOnClick === undefined
          ? true
          : !!behaviorData.openOnClick;
    }

    override applyBehaviorOverriding(behaviorData): boolean {
      if (behaviorData.scene !== undefined) {
        this._sceneName = behaviorData.scene || '';
      }
      if (behaviorData.openOnClick !== undefined) {
        this._openOnClick = !!behaviorData.openOnClick;
      }

      return true;
    }

    onDeActivate() {}

    doStepPreEvents(instanceContainer: gdjs.RuntimeInstanceContainer) {
      if (
        !this._openOnClick ||
        this._hasRequestedSceneChange ||
        !this._sceneName
      ) {
        return;
      }

      const scene = this.owner.getRuntimeScene();
      if (!scene) {
        return;
      }
      const inputManager = scene.getGame().getInputManager();
      if (
        !inputManager.isMouseButtonReleased(gdjs.InputManager.MOUSE_LEFT_BUTTON)
      ) {
        return;
      }

      try {
        // The point is converted using the base layer, so that the object is
        // tested in the same coordinates as its hitboxes.
        scene
          .getLayer('')
          .convertCoords(
            inputManager.getCursorX(),
            inputManager.getCursorY(),
            0,
            this._workingPoint
          );
      } catch (error) {
        return;
      }

      if (
        this.owner.isCollidingWithPoint(
          this._workingPoint[0],
          this._workingPoint[1]
        )
      ) {
        this.openScene();
      }
    }

    doStepPostEvents(instanceContainer: gdjs.RuntimeInstanceContainer) {}

    /**
     * Open the scene set in the behavior properties.
     */
    openScene() {
      if (!this._sceneName) {
        logger.warn(
          'No scene is set on this scene button, pick one in its properties.'
        );
        return;
      }

      const scene = this.owner.getRuntimeScene();
      if (!scene) {
        return;
      }

      this._hasRequestedSceneChange = true;
      scene.requestChange(
        gdjs.SceneChangeRequest.REPLACE_SCENE,
        this._sceneName
      );
    }

    /**
     * Check if the scene change was already requested by this behavior.
     */
    isSceneOpened(): boolean {
      return this._hasRequestedSceneChange;
    }
  }

  gdjs.registerBehavior(
    'SceneNavigation::SceneButton',
    gdjs.SceneButtonRuntimeBehavior
  );
}
