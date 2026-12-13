/*
GDevelop - Controller Mobile Behavior Extension
*/

namespace gdjs {
  /**
   * @category Behaviors > Controller Mobile
   */
  export class ControllerMobileRuntimeBehavior extends gdjs.RuntimeBehavior {
    private _joystickSize: number;
    private _buttonSize: number;
    private _showOnDesktop: boolean;
    private _enableFreeLookZone: boolean;
    private _lookSensitivity: number;
    private _holdThreshold: number;
    private _toggleButtons: boolean;
    private _cameraZones: any[];
    private _horizontalValue: number = 0;
    private _verticalValue: number = 0;
    private _buttonPressed: { [key: string]: boolean } = {};

    constructor(instanceContainer, behaviorData, owner) {
      super(instanceContainer, behaviorData, owner);
      this._joystickSize = behaviorData.joystickSize || 96;
      this._buttonSize = behaviorData.buttonSize || 60;
      this._showOnDesktop = !!behaviorData.showOnDesktop;
      this._enableFreeLookZone = behaviorData.enableFreeLookZone !== false;
      this._lookSensitivity = behaviorData.lookSensitivity || 1;
      this._holdThreshold = behaviorData.holdThreshold || 0.2;
      this._toggleButtons = !!behaviorData.toggleButtons;
      try {
        this._cameraZones = behaviorData.cameraZones
          ? JSON.parse(behaviorData.cameraZones)
          : [];
      } catch (e) {
        this._cameraZones = [];
      }
    }

    doStepPreEvents(instanceContainer) {
      // Minimal: nothing extra; input handled by events.
    }

    getHorizontalValue() {
      return this._horizontalValue;
    }
    getVerticalValue() {
      return this._verticalValue;
    }
    setJoystickValue(x, y) {
      this._horizontalValue = x;
      this._verticalValue = y;
    }
    isButtonPressed(name) {
      return !!this._buttonPressed[name];
    }
    setButtonPressed(name, pressed) {
      this._buttonPressed[name] = pressed;
    }
    getCameraZones() {
      return this._cameraZones;
    }
    getLookSensitivity() {
      return this._lookSensitivity;
    }
  }

  gdjs.registerBehavior(
    'ControllerMobile::ControllerMobileBehavior',
    gdjs.ControllerMobileRuntimeBehavior
  );
}