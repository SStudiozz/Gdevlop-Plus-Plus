// @flow
import RenderedInstance from './RenderedInstance';
import PixiResourcesLoader from '../../ObjectsRendering/PixiResourcesLoader';
import ResourcesLoader from '../../ResourcesLoader';
import * as PIXI from 'pixi.js-legacy';

const gd: libGDevelop = global.gd;

/**
 * Renders a 3D model object placed in a 2D scene as a clearly visible box
 * that can be moved, resized and rotated with the usual editor handles,
 * instead of a tiny unknown-object icon.
 */
export default class RenderedModel3DInstance extends RenderedInstance {
  _graphics: PIXI.Graphics;
  _label: PIXI.Text;

  constructor(
    project: gdProject,
    instance: gdInitialInstance,
    associatedObjectConfiguration: gdObjectConfiguration,
    // $FlowFixMe[value-as-type]
    pixiContainer: PIXI.Container,
    pixiResourcesLoader: Class<PixiResourcesLoader>
  ) {
    super(
      project,
      instance,
      associatedObjectConfiguration,
      pixiContainer,
      pixiResourcesLoader
    );

    this._graphics = new PIXI.Graphics();
    this._pixiContainer.addChild(this._graphics);

    this._label = new PIXI.Text('3D', {
      fontFamily: 'Arial',
      fontSize: 12,
      fill: 0xffffff,
    });
    this._label.anchor.set(0.5);
    this._pixiContainer.addChild(this._label);

    this._pixiObject = this._graphics;
  }

  onRemovedFromScene(): void {
    if (this._label.parent) this._label.parent.removeChild(this._label);
    super.onRemovedFromScene();
    this._graphics.destroy();
    this._label.destroy();
  }

  static getThumbnail(
    project: gdProject,
    resourcesLoader: Class<ResourcesLoader>,
    objectConfiguration: gdObjectConfiguration
  ): string {
    return 'res/unknown32.png';
  }

  _getConfiguredSize(): [number, number] {
    try {
      const properties = this._associatedObjectConfiguration.getProperties();
      const getNumber = (name: string): number => {
        if (!properties.has(name)) return 0;
        return parseFloat(properties.get(name).getValue()) || 0;
      };
      const width = getNumber('width') || 64;
      const height = getNumber('height') || 64;
      return [width, height];
    } catch (e) {
      return [64, 64];
    }
  }

  getDefaultWidth(): number {
    return this._getConfiguredSize()[0];
  }

  getDefaultHeight(): number {
    return this._getConfiguredSize()[1];
  }

  getOriginX(): number {
    return 0;
  }

  getOriginY(): number {
    return 0;
  }

  getCenterX(): number {
    return this.getWidth() / 2;
  }

  getCenterY(): number {
    return this.getHeight() / 2;
  }

  update() {
    const width = this.getWidth();
    const height = this.getHeight();

    this._graphics.clear();
    this._graphics.beginFill(0x4a90d9, 0.35);
    this._graphics.lineStyle(2, 0x1f5aa6, 1);
    this._graphics.drawRect(0, 0, width, height);
    this._graphics.endFill();

    this._graphics.rotation = RenderedInstance.toRad(this._instance.getAngle());
    this._graphics.scale.x = this._instance.isFlippedX() ? -1 : 1;
    this._graphics.scale.y = this._instance.isFlippedY() ? -1 : 1;
    this._graphics.position.x =
      this._instance.getX() + this.getCenterX() * this._graphics.scale.x;
    this._graphics.position.y =
      this._instance.getY() + this.getCenterY() * this._graphics.scale.y;

    const alphaForDisplay = Math.max(this._instance.getOpacity() / 255, 0.5);
    this._graphics.alpha = alphaForDisplay;

    this._label.position.x = this._graphics.position.x;
    this._label.position.y = this._graphics.position.y;
    this._label.rotation = this._graphics.rotation;
    this._label.alpha = alphaForDisplay;
  }
}
