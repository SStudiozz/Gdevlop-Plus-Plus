// @flow
import { rgbToHexNumber } from '../Utils/ColorTransformer';

export type InstancesEditorSettings = {|
  /** Is grid shown? */
  grid: boolean,
  gridType: 'isometric' | 'rectangular',
  gridWidth: number,
  gridHeight: number,
  gridDepth: number,
  gridOffsetX: number,
  gridOffsetY: number,
  gridOffsetZ: number,
  gridColor: number,
  gridAlpha: number,

  /** Is snap to grid activated? */
  snap: boolean,

  /** The zoom of the editor, 1 by default. */
  zoomFactor: number,

  /** Is the window mask shown? */
  windowMask: boolean,

  /** The name of the layer selected to place instances on. */
  selectedLayer: string,

  gameEditorMode: 'embedded-game' | 'instances-editor',

  /**
   * The 2D or 3D editing mode of this scene. This is the source of truth for
   * whether the scene opens in the 2D or the 3D editor, and it is persisted
   * per scene so a scene never changes mode on its own.
   */
  editorMode: '2d-editor' | '3d-editor',

  /**
   * Orientation of the camera of the 3D view, in degrees.
   * 0 for both means the classic top-down view (looking straight down at the
   * scene). A non-zero tilt gives a perspective view of the 3D objects and of
   * the 2D layers, like in a 3D modeling tool.
   */
  threeCameraTilt: number,
  threeCameraYaw: number,
|};

export const getRecommendedInitialZoomFactor = (
  largestSizeInPixels: number
): number => {
  // 700 is an empirical value obtained multiplying the largest size (1920) with
  // the zoom factor (0.36) so that the screen black rectangle fits nicely on the canvas
  // with only the left and right side panels opened on a Macbook screen.
  return 700 / largestSizeInPixels;
};

export const prepareInstancesEditorSettings = (
  object: any,
  projectLargestResolutionSizeInPixels: number
): InstancesEditorSettings => {
  return {
    grid: object.grid || false,
    gridType: object.gridType || 'rectangular',
    gridWidth: object.gridWidth || 32,
    gridHeight: object.gridHeight || 32,
    gridDepth: object.gridDepth || 32,
    gridOffsetX: object.gridOffsetX || 0,
    gridOffsetY: object.gridOffsetY || 0,
    gridOffsetZ: object.gridOffsetZ || 0,
    gridColor:
      object.gridColor !== undefined
        ? object.gridColor
        : rgbToHexNumber(158, 180, 255),
    gridAlpha: object.gridAlpha !== undefined ? object.gridAlpha : 0.8,
    snap: object.snap || false,
    zoomFactor: Math.max(
      object.zoomFactor ||
        getRecommendedInitialZoomFactor(projectLargestResolutionSizeInPixels),
      0.01
    ),
    windowMask: object.windowMask || false,
    selectedLayer: object.selectedLayer || '',
    gameEditorMode: object.gameEditorMode || 'instances-editor',
    editorMode:
      object.editorMode ||
      // Compatibility with scenes saved before the per-scene mode existed.
      (object.gameEditorMode === 'embedded-game' ? '3d-editor' : '2d-editor'),
    // A new scene opens in a 3D perspective view (like every 3D editor),
    // not locked to a top view. The tilt is large enough to see the blue sky
    // above the horizon of the ground.
    threeCameraTilt:
      typeof object.threeCameraTilt === 'number' ? object.threeCameraTilt : 72,
    threeCameraYaw:
      typeof object.threeCameraYaw === 'number' ? object.threeCameraYaw : 0,
  };
};

export const cloneInstancesEditorSettings = (
  instancesEditorSettings: InstancesEditorSettings
): {
  gameEditorMode: 'embedded-game' | 'instances-editor',
  editorMode: '2d-editor' | '3d-editor',
  grid: boolean,
  gridAlpha: number,
  gridColor: number,
  gridDepth: number,
  gridHeight: number,
  gridOffsetX: number,
  gridOffsetY: number,
  gridOffsetZ: number,
  gridType: 'isometric' | 'rectangular',
  gridWidth: number,
  selectedLayer: string,
  snap: boolean,
  windowMask: boolean,
  zoomFactor: number,
} => {
  return { ...instancesEditorSettings };
};
