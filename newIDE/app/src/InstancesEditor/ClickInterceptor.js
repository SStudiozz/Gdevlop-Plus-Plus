// @flow

import * as PIXI from 'pixi.js-legacy';
import ViewPosition from './ViewPosition';
import { type TileMapTileSelection } from './TileSetVisualizer';
import panable, { type PanMoveEvent } from '../Utils/PixiSimpleGesture/pan';

type Coordinates = {| x: number, y: number |};

type Props = {|
  viewPosition: ViewPosition,
  getTileMapTileSelection: () => ?TileMapTileSelection,
  onPanMove: (deltaX: number, deltaY: number, x: number, y: number) => void,
  onClick: (scenePathCoordinates: Array<Coordinates>) => void,
  onInterceptPointerMove: () => void,
|};

class ClickInterceptor {
  viewPosition: ViewPosition;
  getTileMapTileSelection: () => ?TileMapTileSelection;
  onPanMove: (deltaX: number, deltaY: number, x: number, y: number) => void;
  onClick: (scenePathCoordinates: Array<Coordinates>) => void;
  pointerPathCoordinates: ?Array<Coordinates>;
  onInterceptPointerMove: () => void;
  _shouldCancelClick: boolean = false;
  _isIntercepting: boolean = false;
  _touchingPointerIds: Set<number> = new Set();
  _cancelUntilNoMoreTouches: boolean = false;
  // On touch, selection only happens after a 1-second hold (no movement).
  _touchLongPressTimer: ?TimeoutID = null;
  _touchLongPressReady: boolean = false;
  _touchStartX: number = 0;
  _touchStartY: number = 0;

  // $FlowFixMe[value-as-type]
  pixiContainer: PIXI.Container;
  // $FlowFixMe[value-as-type]
  interceptingSprite: PIXI.sprite;

  constructor({
    viewPosition,
    getTileMapTileSelection,
    onClick,
    onPanMove,
    onInterceptPointerMove,
  }: Props) {
    this.viewPosition = viewPosition;
    this.onClick = onClick;
    this.onPanMove = onPanMove;
    this.onInterceptPointerMove = onInterceptPointerMove;
    this.getTileMapTileSelection = getTileMapTileSelection;
    this.interceptingSprite = new PIXI.Sprite();
    panable(this.interceptingSprite);
    this.interceptingSprite.alpha = 0;
    this.interceptingSprite.eventMode = 'static';
    this.pointerPathCoordinates = null;
    this.interceptingSprite.addEventListener('panmove', (event: PanMoveEvent) =>
      this.onPanMove(
        event.deltaX,
        event.deltaY,
        event.data.global.x,
        event.data.global.y
      )
    );

    this.interceptingSprite.addEventListener(
      'pointerdown',
      // $FlowFixMe[value-as-type]
      (e: PIXI.FederatedPointerEvent) => {
        if (e.pointerType === 'touch') {
          this._touchingPointerIds.add(e.pointerId);
          if (this._touchingPointerIds.size >= 2) {
            this._cancelUntilNoMoreTouches = true;
            this.pointerPathCoordinates = null;
            return;
          }
          // Require a 1-second hold before a touch can select an object.
          this._touchLongPressReady = false;
          this._touchStartX = e.originalEvent.globalX;
          this._touchStartY = e.originalEvent.globalY;
          if (this._touchLongPressTimer) clearTimeout(this._touchLongPressTimer);
          this._touchLongPressTimer = setTimeout(() => {
            this._touchLongPressReady = true;
          }, 1000);
        } else if (e.pointerType === 'mouse') {
          if (e.button !== 0) return;
        }
        this._startClickInterception(
          e.originalEvent.globalX,
          e.originalEvent.globalY
        );
      }
    );
    this.interceptingSprite.addEventListener(
      'pointerup',
      // $FlowFixMe[value-as-type]
      (e: PIXI.FederatedMouseEvent) => {
        if (e.pointerType === 'touch') {
          this._touchingPointerIds.delete(e.pointerId);
          if (this._touchingPointerIds.size === 0) {
            this._cancelUntilNoMoreTouches = false;
          }
          if (this._touchLongPressTimer) {
            clearTimeout(this._touchLongPressTimer);
            this._touchLongPressTimer = null;
          }
          // A quick tap (less than 1 second) must not select an object.
          if (!this._touchLongPressReady) {
            this._shouldCancelClick = true;
          }
          this._touchLongPressReady = false;
        } else if (e.pointerType === 'mouse') {
          if (e.button !== 0) return;
        }
        this._endClickInterception();
      }
    );
    // It's important to listen to pointerleave event, as it can happen that
    // the user moves the touch/pointer outside the canvas - in which case pointerup
    // is NOT called.
    this.interceptingSprite.addEventListener(
      'pointerleave',
      // $FlowFixMe[value-as-type]
      (e: PIXI.FederatedMouseEvent) => {
        if (e.pointerType === 'touch') {
          this._touchingPointerIds.delete(e.pointerId);
          if (this._touchingPointerIds.size === 0) {
            this._cancelUntilNoMoreTouches = false;
          }
          if (this._touchLongPressTimer) {
            clearTimeout(this._touchLongPressTimer);
            this._touchLongPressTimer = null;
          }
          if (!this._touchLongPressReady) {
            this._shouldCancelClick = true;
          }
          this._touchLongPressReady = false;
        }
        this._endClickInterception();
      }
    );
    this.interceptingSprite.addEventListener(
      'pointermove',
      // $FlowFixMe[value-as-type]
      (e: PIXI.FederatedPointerEvent) => {
        this._interceptPointerMove(
          e.originalEvent.globalX,
          e.originalEvent.globalY
        );
      }
    );
    this.pixiContainer = new PIXI.Container();
    this.pixiContainer.addChild(this.interceptingSprite);
  }

  _startClickInterception(deviceX: number, deviceY: number) {
    this._shouldCancelClick = false;
    this._isIntercepting = true;
    const sceneCoordinates = this.viewPosition.toSceneCoordinates(
      deviceX,
      deviceY
    );
    this.pointerPathCoordinates = [
      { x: sceneCoordinates[0], y: sceneCoordinates[1] },
    ];
  }

  _endClickInterception() {
    this._isIntercepting = false;
    if (!this.pointerPathCoordinates) return;
    if (this._shouldCancelClick) {
      this._shouldCancelClick = false;
      return;
    }
    this.onClick(this.pointerPathCoordinates);
    this.pointerPathCoordinates = null;
  }

  _interceptPointerMove(deviceX: number, deviceY: number) {
    // Cancel the long-press selection if the finger moves too much.
    if (this._touchLongPressTimer) {
      const dx = deviceX - this._touchStartX;
      const dy = deviceY - this._touchStartY;
      if (Math.hypot(dx, dy) > 10) {
        clearTimeout(this._touchLongPressTimer);
        this._touchLongPressTimer = null;
        this._shouldCancelClick = true;
      }
    }
    if (this._shouldCancelClick || this._cancelUntilNoMoreTouches) return;
    this.onInterceptPointerMove();
    const pointerPathCoordinates = this.pointerPathCoordinates;
    if (!pointerPathCoordinates) return;

    const sceneCoordinates = this.viewPosition.toSceneCoordinates(
      deviceX,
      deviceY
    );

    const tileMapTileSelection = this.getTileMapTileSelection();

    // For floodfill and picker, keep only a single coordinate (no drag path).
    if (
      tileMapTileSelection &&
      (tileMapTileSelection.kind === 'floodfill' ||
        tileMapTileSelection.kind === 'picker')
    ) {
      pointerPathCoordinates[0] = {
        x: sceneCoordinates[0],
        y: sceneCoordinates[1],
      };
      return;
    }

    if (tileMapTileSelection && tileMapTileSelection.kind === 'freehand') {
      const lastPoint =
        pointerPathCoordinates[pointerPathCoordinates.length - 1];
      if (lastPoint) {
        // Prevent near-duplicate points within minimum distance
        const MIN_DISTANCE = 2; // pixels
        const dx = sceneCoordinates[0] - lastPoint.x;
        const dy = sceneCoordinates[1] - lastPoint.y;
        if (Math.abs(dx) < MIN_DISTANCE && Math.abs(dy) < MIN_DISTANCE) {
          return;
        }
      }
      // Limit path points to prevent excessive memory usage
      const MAX_PATH_POINTS = 10000;
      if (pointerPathCoordinates.length < MAX_PATH_POINTS) {
        pointerPathCoordinates.push({
          x: sceneCoordinates[0],
          y: sceneCoordinates[1],
        });
      }
    } else if (pointerPathCoordinates[1]) {
      pointerPathCoordinates[1] = {
        x: sceneCoordinates[0],
        y: sceneCoordinates[1],
      };
    } else {
      pointerPathCoordinates.push({
        x: sceneCoordinates[0],
        y: sceneCoordinates[1],
      });
    }
  }

  // $FlowFixMe[value-as-type]
  getPixiObject(): PIXI.Container {
    return this.pixiContainer;
  }

  getPointerPathCoordinates(): ?Array<Coordinates> {
    return this.pointerPathCoordinates;
  }

  isIntercepting(): boolean {
    return this._isIntercepting;
  }

  cancelClickInterception() {
    this._shouldCancelClick = true;
    if (this.pointerPathCoordinates) {
      this.pointerPathCoordinates = null;
    }
  }

  render() {
    const tileMapTileSelection = this.getTileMapTileSelection();
    if (!tileMapTileSelection) {
      if (this.pixiContainer.children.length > 0) {
        this.pixiContainer.removeChildren(0);
      }
      return;
    }
    this.pixiContainer.position.x = 0;
    this.pixiContainer.position.y = 0;
    this.interceptingSprite.width = this.viewPosition.getWidth();
    this.interceptingSprite.height = this.viewPosition.getHeight();
    // Adding the sprite again on every frame removed and re-added it from the
    // PixiJS container for nothing.
    if (this.interceptingSprite.parent !== this.pixiContainer) {
      this.pixiContainer.addChild(this.interceptingSprite);
    }
  }
}
export default ClickInterceptor;
