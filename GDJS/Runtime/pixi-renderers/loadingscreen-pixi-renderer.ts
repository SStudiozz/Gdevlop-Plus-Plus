namespace gdjs {
  enum LoadingScreenState {
    NOT_STARTED,
    STARTED,
    FINISHED,
  }

  const fadeIn = (
    object: { alpha: number } | null,
    duration: float,
    deltaTimeInMs: float
  ) => {
    if (!object) return;
    if (duration > 0) {
      object.alpha += ((1 / duration) * deltaTimeInMs) / 1000;
      if (object.alpha > 1) object.alpha = 1;
    } else {
      object.alpha = 1;
    }
  };
  const hasFadedIn = (object: PIXI.DisplayObject | null) => {
    return !object || object.alpha >= 1;
  };

  /**
   * Settings applied when the loading screen is shown while switching from
   * one scene to another (they can't be skipped, unlike the ones of the
   * initial loading, which are only displayed while assets are downloaded).
   */
  export interface SceneChangeLoadingScreenSettings {
    /** Time in seconds the loading screen stays on screen. */
    minimumDurationInSeconds?: float;
    /** Text displayed on the loading screen (may contain the scene name). */
    text?: string;
    /** Color of the text, as a hexadecimal number. */
    textColor?: integer;
  }

  class LoadingScreenPixiRenderer {
    _pixiRenderer: PIXI.Renderer | null;
    _loadingScreenData: LoadingScreenData;
    _isFirstLayout: boolean;
    _sceneChangeSettings: SceneChangeLoadingScreenSettings | null = null;

    _loadingScreenContainer: PIXI.Container;
    _backgroundSprite: PIXI.Sprite | null = null;
    _gdevelopLogoSprite: PIXI.Sprite | null = null;
    _progressBarGraphics: PIXI.Graphics | null = null;
    _textSprite: PIXI.Text | null = null;

    _state: LoadingScreenState = LoadingScreenState.NOT_STARTED;
    _startTimeInMs: float = 0;
    _backgroundReadyTimeInMs: float = 0;
    _lastFrameTimeInMs: float = 0;
    _progressPercent: float = 0;
    /** True once a real loading progress was reported. */
    _hasProgress: boolean = false;

    private _isWatermarkEnabled: boolean;

    constructor(
      runtimeGamePixiRenderer: gdjs.RuntimeGamePixiRenderer,
      imageManager: gdjs.PixiImageManager,
      loadingScreenData: LoadingScreenData,
      isWatermarkEnabled: boolean,
      isFirstScene: boolean,
      sceneChangeSettings?: SceneChangeLoadingScreenSettings | null
    ) {
      this._loadingScreenData = loadingScreenData;
      this._isWatermarkEnabled = isWatermarkEnabled;
      this._isFirstLayout = isFirstScene;
      this._sceneChangeSettings = sceneChangeSettings || null;
      this._loadingScreenContainer = new PIXI.Container();
      this._pixiRenderer = runtimeGamePixiRenderer.getPIXIRenderer();
      if (!this._pixiRenderer) {
        // A PIXI Renderer can be missing during tests, when creating a runtime game
        // without a canvas.
        return;
      }

      const backgroundTexture = imageManager.getOrLoadPIXITexture(
        loadingScreenData.backgroundImageResourceName
      );
      if (backgroundTexture !== imageManager.getInvalidPIXITexture()) {
        this._backgroundSprite = PIXI.Sprite.from(backgroundTexture);
        this._backgroundSprite.alpha = 0;
        this._backgroundSprite.anchor.x = 0.5;
        this._backgroundSprite.anchor.y = 0.5;
        this._loadingScreenContainer.addChild(this._backgroundSprite);
      }

      if (loadingScreenData.showGDevelopSplash && isFirstScene) {
        this._gdevelopLogoSprite = PIXI.Sprite.from(gdjs.gdevelopLogo);
        this._gdevelopLogoSprite.alpha = 0;
        this._gdevelopLogoSprite.anchor.x = 0.5;
        this._gdevelopLogoSprite.anchor.y = 0.5;
        this._loadingScreenContainer.addChild(this._gdevelopLogoSprite);
      }
      if (loadingScreenData.showProgressBar) {
        this._progressBarGraphics = new PIXI.Graphics();
        this._progressBarGraphics.alpha = 0;
        this._loadingScreenContainer.addChild(this._progressBarGraphics);
      }

      const loadingText =
        (this._sceneChangeSettings && this._sceneChangeSettings.text) || '';
      if (loadingText) {
        this._textSprite = new PIXI.Text(loadingText, {
          fontFamily: 'sans-serif',
          fontSize: 18,
          fontWeight: '600',
          fill:
            this._sceneChangeSettings &&
            typeof this._sceneChangeSettings.textColor === 'number'
              ? this._sceneChangeSettings.textColor
              : 0xffffff,
          align: 'center',
          wordWrap: true,
          wordWrapWidth: Math.max(80, this._pixiRenderer.width - 40),
        });
        this._textSprite.anchor.x = 0.5;
        this._textSprite.anchor.y = 0.5;
        this._textSprite.alpha = 0;
        this._loadingScreenContainer.addChild(this._textSprite);
      }

      this._render(performance.now());
    }

    setPercent(percent: number) {
      this._progressPercent = percent;
      if (percent > 0) this._hasProgress = true;
    }

    private _startLoadingScreen() {
      if (!this._pixiRenderer) return;
      this._state = LoadingScreenState.STARTED;
      this._startTimeInMs = performance.now();
    }

    /**
     * The vertical position of the progress bar (also used to place the text).
     */
    private _getProgressBarY(): float {
      if (!this._pixiRenderer) return 0;
      const progressBarHeight = this._loadingScreenData.progressBarHeight;
      return this._pixiRenderer.height < 350
        ? Math.floor(this._pixiRenderer.height - 10 - progressBarHeight)
        : Math.floor(this._pixiRenderer.height - 90 - progressBarHeight);
    }

    private _updatePositions() {
      if (!this._pixiRenderer) return;

      if (this._backgroundSprite && this._backgroundSprite.texture.valid) {
        this._backgroundSprite.position.x = this._pixiRenderer.width / 2;
        this._backgroundSprite.position.y = this._pixiRenderer.height / 2;
        const scale = Math.max(
          this._pixiRenderer.width / this._backgroundSprite.texture.width,
          this._pixiRenderer.height / this._backgroundSprite.texture.height
        );
        this._backgroundSprite.scale.x = scale;
        this._backgroundSprite.scale.y = scale;
      }

      if (this._textSprite) {
        this._textSprite.position.x = this._pixiRenderer.width / 2;
        const textY = this._loadingScreenData.showProgressBar
          ? this._getProgressBarY() - 14
          : this._pixiRenderer.height * 0.6;
        this._textSprite.position.y = Math.max(
          this._textSprite.height / 2 + 8,
          textY - this._textSprite.height / 2
        );
      }

      if (this._gdevelopLogoSprite) {
        this._gdevelopLogoSprite.position.x = this._pixiRenderer.width / 2;
        this._gdevelopLogoSprite.position.y = this._pixiRenderer.height / 2;
        const logoWidth = 680;
        const border =
          this._pixiRenderer.width > this._pixiRenderer.height &&
          this._pixiRenderer.width > 500
            ? 150
            : 35;
        const desiredWidth = Math.min(
          logoWidth,
          Math.max(1, this._pixiRenderer.width - border * 2)
        );
        const scale = desiredWidth / logoWidth;
        this._gdevelopLogoSprite.scale.x = scale;
        this._gdevelopLogoSprite.scale.y = scale;

        // Give up trying to show the logo if the resolution is really too small.
        // TODO: use a low resolution logo instead.
        this._gdevelopLogoSprite.visible =
          this._pixiRenderer.width > 200 && this._pixiRenderer.height > 200;
      }
    }

    private _render(timeInMs: float) {
      if (!this._pixiRenderer) {
        return;
      }

      // Continue the rendering loop as long as the loading screen is not finished.
      if (this._state !== LoadingScreenState.FINISHED) {
        requestAnimationFrame(() => this._render(performance.now()));
        this._renderIfNeeded(timeInMs);
      }
    }

    renderIfNeeded(): boolean {
      return this._renderIfNeeded(performance.now());
    }

    private _renderIfNeeded(timeInMs: float): boolean {
      if (timeInMs - this._lastFrameTimeInMs < 1000 / 60) {
        return false;
      }

      if (!this._pixiRenderer) {
        return false;
      }

      const deltaTimeInMs = this._lastFrameTimeInMs
        ? timeInMs - this._lastFrameTimeInMs
        : 0;
      this._lastFrameTimeInMs = timeInMs;

      this._updatePositions();

      if (this._state === LoadingScreenState.FINISHED) {
        return true;
      }
      if (this._state == LoadingScreenState.NOT_STARTED) {
        this._pixiRenderer.background.color =
          this._loadingScreenData.backgroundColor;
        if (!this._backgroundSprite || this._backgroundSprite.texture.valid) {
          this._startLoadingScreen();
        }
        return true;
      }

      const backgroundFadeInDuration =
        this._loadingScreenData.backgroundFadeInDuration;

      if (!this._backgroundSprite) {
        fadeIn(
          this._pixiRenderer.background,
          backgroundFadeInDuration,
          deltaTimeInMs
        );
      }
      this._pixiRenderer.clear();
      fadeIn(this._backgroundSprite, backgroundFadeInDuration, deltaTimeInMs);

      if (hasFadedIn(this._backgroundSprite)) {
        if (!this._backgroundReadyTimeInMs)
          this._backgroundReadyTimeInMs = timeInMs;

        const logoAndProgressFadeInDuration =
          this._loadingScreenData.logoAndProgressFadeInDuration;
        const logoAndProgressLogoFadeInDelay =
          this._loadingScreenData.logoAndProgressLogoFadeInDelay;

        if (
          timeInMs - this._backgroundReadyTimeInMs >
          logoAndProgressLogoFadeInDelay * 1000
        ) {
          fadeIn(
            this._gdevelopLogoSprite,
            logoAndProgressFadeInDuration,
            deltaTimeInMs
          );
          fadeIn(
            this._progressBarGraphics,
            logoAndProgressFadeInDuration,
            deltaTimeInMs
          );
          fadeIn(
            this._textSprite,
            logoAndProgressFadeInDuration,
            deltaTimeInMs
          );
        }
      }

      if (
        !this._isFirstLayout &&
        this._sceneChangeSettings &&
        !this._hasProgress
      ) {
        // When a scene is changed, the assets are often already loaded: the
        // progress bar is animated during the time the loading screen is
        // kept on screen so that the player sees it progressing.
        const minimumDuration =
          typeof this._sceneChangeSettings.minimumDurationInSeconds === 'number'
            ? this._sceneChangeSettings.minimumDurationInSeconds
            : 0;
        if (minimumDuration > 0) {
          const elapsedTime = (timeInMs - this._startTimeInMs) / 1000;
          this._progressPercent = Math.min(
            95,
            Math.floor((elapsedTime / minimumDuration) * 100)
          );
        }
      }

      if (this._progressBarGraphics) {
        const color = this._loadingScreenData.progressBarColor;
        let progressBarWidth =
          (this._loadingScreenData.progressBarWidthPercent / 100) *
          this._pixiRenderer.width;
        if (this._loadingScreenData.progressBarMaxWidth > 0) {
          if (progressBarWidth > this._loadingScreenData.progressBarMaxWidth)
            progressBarWidth = this._loadingScreenData.progressBarMaxWidth;
        }
        if (this._loadingScreenData.progressBarMinWidth > 0) {
          if (progressBarWidth < this._loadingScreenData.progressBarMinWidth)
            progressBarWidth = this._loadingScreenData.progressBarMinWidth;
        }

        const progressBarHeight = this._loadingScreenData.progressBarHeight;
        const progressBarX = Math.floor(
          this._pixiRenderer.width / 2 - progressBarWidth / 2
        );
        const progressBarY = this._getProgressBarY();
        const lineWidth = 1;
        // Display bar with an additional 1% to ensure it's filled at the end.
        const progress = Math.min(1, (this._progressPercent + 1) / 100);
        this._progressBarGraphics.clear();
        this._progressBarGraphics.lineStyle(lineWidth, color, 1, 0);
        this._progressBarGraphics.drawRect(
          progressBarX,
          progressBarY,
          progressBarWidth,
          progressBarHeight
        );

        this._progressBarGraphics.beginFill(color, 1);
        this._progressBarGraphics.lineStyle(0, color, 1);
        this._progressBarGraphics.drawRect(
          progressBarX + lineWidth,
          progressBarY + lineWidth,
          progressBarWidth * progress - lineWidth * 2,
          progressBarHeight - lineWidth * 2
        );
        this._progressBarGraphics.endFill();
      }

      this._pixiRenderer.render(this._loadingScreenContainer);
      return true;
    }

    unload(): Promise<void> {
      const totalElapsedTime = (performance.now() - this._startTimeInMs) / 1000;

      if (!this._isFirstLayout) {
        // When changing scenes, the loading screen is kept on screen for the
        // duration set in the project settings, so that the player always sees
        // it (even when the assets of the scene were already loaded).
        const minimumDuration =
          this._sceneChangeSettings &&
          typeof this._sceneChangeSettings.minimumDurationInSeconds === 'number'
            ? Math.max(0, this._sceneChangeSettings.minimumDurationInSeconds)
            : 0;
        this.setPercent(100);
        const remainingTime = Math.max(0, minimumDuration - totalElapsedTime);
        return new Promise((resolve) => {
          setTimeout(() => {
            this._state = LoadingScreenState.FINISHED;
            resolve();
          }, remainingTime * 1000);
        });
      }

      /**
       * The duration before something bright may appear on screen at 100%
       * opacity.
       */
      const fadeInDuration = Math.min(
        this._loadingScreenData.showGDevelopSplash
          ? this._loadingScreenData.logoAndProgressLogoFadeInDelay +
              this._loadingScreenData.logoAndProgressFadeInDuration
          : Number.POSITIVE_INFINITY,
        this._loadingScreenData.backgroundImageResourceName ||
          this._loadingScreenData.backgroundColor
          ? this._loadingScreenData.backgroundFadeInDuration
          : Number.POSITIVE_INFINITY
      );

      if (
        // Intermediate loading screens can be skipped as soon as possible.
        !this._isFirstLayout ||
        // Skip the 1st loading screen if nothing is too much visible yet to
        // avoid flashing users eyes.
        // This will likely only happen when the game is played a 2nd time
        // and resources are already in cache.
        (this._isWatermarkEnabled && totalElapsedTime < fadeInDuration / 2) ||
        // Otherwise, display the loading screen at least the minimal duration
        // set in game settings.
        totalElapsedTime > this._loadingScreenData.minDuration
      ) {
        this._state = LoadingScreenState.FINISHED;
        return Promise.resolve();
      }
      const remainingTime =
        this._loadingScreenData.minDuration - totalElapsedTime;
      this.setPercent(100);
      return new Promise((resolve) =>
        setTimeout(() => {
          this._state = LoadingScreenState.FINISHED;
          resolve();
        }, remainingTime * 1000)
      );
    }
  }

  //Register the class to let the engine use it.
  /**
   * @category Renderers > Loading Screen
   */
  export const LoadingScreenRenderer = LoadingScreenPixiRenderer;
  /**
   * @category Renderers > Loading Screen
   */
  export type LoadingScreenRenderer = LoadingScreenPixiRenderer;
}
