#include "ControllerMobile.h"
#include "GDCore/Extensions/PlatformExtension.h"
#include "GDCore/Project/BehaviorsSharedData.h"
#include "GDCore/Tools/Localization.h"

void DeclareControllerMobileExtension(gd::PlatformExtension& extension) {
  extension
      .SetExtensionInformation("ControllerMobile",
                               _("Controller Mobile"),
                               _("A reusable mobile controller for 3D games: "
                                 "virtual joystick, action buttons, camera "
                                 "touch zones and directional assignment."),
                               "GDevelop",
                               "Open source (MIT License)")
      .SetShortDescription("Mobile controller for 3D games.")
      .SetDimension("3D")
      .SetCategory("Controls")
      .SetTags("mobile, touch, controller, 3d, camera")
      .SetExtensionHelpPath("/behaviors/controller-mobile");

  gd::BehaviorMetadata& aut = extension.AddBehavior(
      "ControllerMobileBehavior",
      _("Controller Mobile"),
      "ControllerMobile",
      _("Reusable mobile controller for 3D games."),
      "",
      "CppPlatform/Extensions/controllermobileicon.png",
      "ControllerMobile",
      std::make_shared<ControllerMobileBehavior>(),
      std::make_shared<gd::BehaviorsSharedData>())
      .MarkAsActivatedByDefaultInEditor();

  gd::BehaviorMetadata& cm = extension.GetBehaviorMetadata(
      "ControllerMobile::ControllerMobileBehavior");

  cm.AddAction("SetJoystickValue",
                _("Set joystick value"),
                _("Set the joystick value of the controller."),
                _("Set joystick value of _PARAM0_ to _PARAM2_, _PARAM3_"),
                _("Controller Mobile"),
                "res/conditions/keyboard24.png",
                "res/conditions/keyboard.png")
      .AddParameter("object", _("Object"))
      .AddParameter("behavior", _("Behavior"), "ControllerMobile")
      .AddParameter("expression", _("Horizontal value"))
      .AddParameter("expression", _("Vertical value"))
      .SetFunctionName("setJoystickValue");

  cm.AddCondition("ButtonPressed",
                   _("Button pressed"),
                   _("Check if a controller button is pressed."),
                   _("_PARAM0_ button _PARAM2_ is pressed"),
                   _("Controller Mobile"),
                   "res/conditions/keyboard24.png",
                   "res/conditions/keyboard.png")
      .AddParameter("object", _("Object"))
      .AddParameter("behavior", _("Behavior"), "ControllerMobile")
      .AddParameter("string", _("Button name"))
      .SetFunctionName("isButtonPressed");

  cm.AddExpression("HorizontalValue",
                    _("Horizontal value"),
                    _("Horizontal value of the controller joystick"),
                    _("Controller Mobile"),
                    "CppPlatform/Extensions/topdownmovementicon16.png")
      .AddParameter("object", _("Object"))
      .AddParameter("behavior", _("Behavior"), "ControllerMobile")
      .SetFunctionName("getHorizontalValue");
}