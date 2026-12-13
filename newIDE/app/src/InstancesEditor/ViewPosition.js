// @flow
import * as PIXI from 'pixi.js-legacy';
import * as THREE from 'three';
import Rectangle from '../Utils/Rectangle';
import { type InstancesEditorSettings } from './InstancesEditorSettings';
import RenderedInstance from '../ObjectsRendering/Renderers/RenderedInstance';

type Props = {|
  initialViewX: number,
  initialViewY: number,
  width: number,
  height: number,
  instancesEditorSettings: InstancesEditorSettings,
|};

export default class ViewPosition {
  viewX: number = 0;
  viewY: number = 0;
  _width: number;
  _height: number;
  instancesEditorSettings: InstancesEditorSettings;
  // $FlowFixMe[missing-local-annot]
  _pixiContainer = (new PIXI.Container(): any);

  constructor({
    initialViewX,
    initialViewY,
    width,
    height,
    instancesEditorSettings,
  }: Props) {
    this.viewX = initialViewX;
    this.viewY = initialViewY;
    this.instancesEditorSettings = instancesEditorSettings;
    this.resize(width, height);
  }

  setInstancesEditorSettings(instancesEditorSettings: InstancesEditorSettings) {
    this.instancesEditorSettings = instancesEditorSettings;
  }

  resize(width: number, height: number) {
    this._width = width;
    this._height = height;
  }

  getWidth(): any {
    return this._width;
  }

  getHeight(): any {
    return this._height;
  }

  containsPoint(x: number, y: number): any {
    const canvasPoint = this.toCanvasCoordinates(x, y);
    return (
      0 <= canvasPoint[0] &&
      canvasPoint[0] <= this._width &&
      0 <= canvasPoint[1] &&
      canvasPoint[1] <= this._height
    );
  }

  /**
   * Convert a point from the canvas coordinates (for example, the mouse position) to the
   * "world" coordinates.
   */
  toSceneCoordinates = (x: number, y: number): [number, number] => {
    x -= this._width / 2;
    y -= this._height / 2;
    x /= Math.abs(this.instancesEditorSettings.zoomFactor);
    y /= Math.abs(this.instancesEditorSettings.zoomFactor);

    var viewRotation = 0;
    var tmp = x;
    x =
      Math.cos((viewRotation / 180) * Math.PI) * x -
      Math.sin((viewRotation / 180) * Math.PI) * y;
    y =
      Math.sin((viewRotation / 180) * Math.PI) * tmp +
      Math.cos((viewRotation / 180) * Math.PI) * y;

    return [x + this.viewX, y + this.viewY];
  };

  /**
   * Convert a length from canvas referential to scene referential.
   */
  toSceneScale = (a: number): number =>
    this.instancesEditorSettings.zoomFactor === 0
      ? a
      : a / Math.abs(this.instancesEditorSettings.zoomFactor);
  /**
   * Convert a length from scene referential to canvas referential.
   */
  toCanvasScale = (a: number): number =>
    a * Math.abs(this.instancesEditorSettings.zoomFactor);

  /**
   * Convert a point from the "world" coordinates (for example, an object position) to the
   * canvas coordinates.
   */
  toCanvasCoordinates = (x: number, y: number): [number, number] => {
    x -= this.viewX;
    y -= this.viewY;

    var viewRotation = -0;
    var tmp = x;
    x =
      Math.cos((viewRotation / 180) * Math.PI) * x -
      Math.sin((viewRotation / 180) * Math.PI) * y;
    y =
      Math.sin((viewRotation / 180) * Math.PI) * tmp +
      Math.cos((viewRotation / 180) * Math.PI) * y;

    x *= Math.abs(this.instancesEditorSettings.zoomFactor);
    y *= Math.abs(this.instancesEditorSettings.zoomFactor);

    return [x + this._width / 2, y + this._height / 2];
  };

  scrollBy(x: number, y: number) {
    this.viewX += x;
    this.viewY += y;
  }

  scrollTo(x: number, y: number) {
    this.viewX = x;
    this.viewY = y;
  }

  /**
   * Moves view to the rectangle center and returns the ideal zoom
   * factor to fit to the rectangle.
   */
  fitToRectangle(rectangle: Rectangle): number {
    this.viewX = rectangle.centerX();
    this.viewY = rectangle.centerY();
    const idealZoomOnX = this._width / rectangle.width();
    const idealZoomOnY = this._height / rectangle.height();

    return Math.min(idealZoomOnX, idealZoomOnY) * 0.95; // Add margin so that the object doesn't feel cut
  }

  getViewX(): any {
    return this.viewX;
  }

  getViewY(): any {
    return this.viewY;
  }

  /**
   * Return true when the 3D view is not looking straight down at the scene.
   * In that case, the 2D layers must be rendered on a plane to be seen in
   * perspective, instead of being rendered directly by PixiJS.
   */
  hasPerspectiveView(): boolean {
    const settings = this.instancesEditorSettings;
    return !!(settings.threeCameraTilt || settings.threeCameraYaw);
  }

  // $FlowFixMe[value-as-type]
  applyTransformationToPixi(container: PIXI.Container) {
    container.position.x =
      -this.viewX * this.instancesEditorSettings.zoomFactor;
    container.position.y =
      -this.viewY * this.instancesEditorSettings.zoomFactor;
    container.position.x += this._width / 2;
    container.position.y += this._height / 2;
    container.scale.x = this.instancesEditorSettings.zoomFactor;
    container.scale.y = this.instancesEditorSettings.zoomFactor;
  }

  applyTransformationToThree(
    // $FlowFixMe[value-as-type]
    threeCamera: THREE.Camera,
    // $FlowFixMe[value-as-type]
    threePlaneMesh: THREE.Mesh
  ) {
    threeCamera.aspect = this._width / this._height;

    const zoomFactor = this.instancesEditorSettings.zoomFactor;

    // Set the camera so that it displays the whole PixiJS plane, as if it was a 2D rendering.
    // The Z position is computed by taking the half height of the displayed rendering,
    // and using the angle of the triangle defined by the field of view to compute the length
    // of the triangle defining the distance between the camera and the rendering plane.
    const cameraFovInRadians = RenderedInstance.toRad(threeCamera.fov);
    const cameraZPosition =
      (0.5 * this._height) / zoomFactor / Math.tan(0.5 * cameraFovInRadians);

    const tiltInDegrees = this.instancesEditorSettings.threeCameraTilt || 0;
    const yawInDegrees = this.instancesEditorSettings.threeCameraYaw || 0;

    if (tiltInDegrees === 0 && yawInDegrees === 0) {
      // Classic top-down view: the camera looks straight down at the scene and
      // the 2D rendering is displayed as if it was a 2D editor.
      threeCamera.position.x = this.viewX;
      threeCamera.position.y = -this.viewY; // Inverted because the scene is mirrored on Y axis.
      threeCamera.position.z = cameraZPosition;
      threeCamera.rotation.set(0, 0, 0);

      // Adapt the plane size so that it covers the whole screen.
      threePlaneMesh.scale.x = this._width / zoomFactor;
      threePlaneMesh.scale.y = this._height / zoomFactor;
      // Adapt the plane position so that it's always displayed on the whole screen.
      threePlaneMesh.position.x = threeCamera.position.x;
      threePlaneMesh.position.y = -threeCamera.position.y; // Inverted because the scene is mirrored on Y axis.
      threePlaneMesh.position.z = 0;
      threePlaneMesh.rotation.z = 0;
    } else {
      // Perspective view: the camera orbits around the point of the scene being
      // looked at, so that 3D objects (and the 2D layers) can be seen from an
      // angle. The point looked at is the center of the view, so that panning
      // and scrolling keep working as expected.
      const targetX = this.viewX;
      const targetY = -this.viewY;
      const targetZ = 0;

      const tiltInRadians = RenderedInstance.toRad(tiltInDegrees);
      const yawInRadians = RenderedInstance.toRad(yawInDegrees);

      // Keep a small angle so that the camera never ends up exactly on the
      // plane of the scene (which would make it impossible to look at it).
      const clampedTiltInRadians = Math.min(
        Math.max(tiltInRadians, -Math.PI / 2 + 0.01),
        Math.PI / 2 - 0.01
      );

      const horizontalDistance =
        cameraZPosition * Math.sin(clampedTiltInRadians);
      threeCamera.position.x =
        targetX + horizontalDistance * Math.sin(yawInRadians);
      threeCamera.position.y =
        targetY + horizontalDistance * Math.cos(yawInRadians);
      threeCamera.position.z =
        targetZ + cameraZPosition * Math.cos(clampedTiltInRadians);

      // The 3D world has Z as its "up" axis: point the top of the camera this
      // way so that the ground stays at the bottom of the view and the sky at
      // the top. Using the Y axis here (as in the top view) would leave the
      // camera almost parallel to its up vector and flip the whole view.
      const viewDirection = new THREE.Vector3(
        targetX - threeCamera.position.x,
        targetY - threeCamera.position.y,
        targetZ - threeCamera.position.z
      ).normalize();
      const upDirection = new THREE.Vector3(0, 0, 1);
      upDirection.addScaledVector(
        viewDirection,
        -upDirection.dot(viewDirection)
      );
      if (upDirection.lengthSq() < 0.0001) {
        // Looking straight down: keep the 2D convention (the scene Y axis
        // goes down the screen).
        threeCamera.up.set(0, 1, 0);
      } else {
        threeCamera.up.copy(upDirection.normalize());
      }
      threeCamera.lookAt(targetX, targetY, targetZ);

      // The 2D rendering plane stays on the scene plane, at the point being
      // looked at, so that 2D objects remain where they are.
      threePlaneMesh.scale.x = this._width / zoomFactor;
      threePlaneMesh.scale.y = this._height / zoomFactor;
      threePlaneMesh.position.x = targetX;
      threePlaneMesh.position.y = targetY;
      threePlaneMesh.position.z = targetZ;
      threePlaneMesh.rotation.set(0, 0, 0);
    }

    threeCamera.far = cameraZPosition + 4000;
    threeCamera.updateProjectionMatrix();
  }
}
