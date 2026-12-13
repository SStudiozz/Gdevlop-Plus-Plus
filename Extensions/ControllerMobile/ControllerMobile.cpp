#include "ControllerMobile.h"

#include <map>

#include "GDCore/CommonTools.h"
#include "GDCore/Project/PropertyDescriptor.h"
#include "GDCore/Serialization/SerializerElement.h"
#include "GDCore/Tools/Localization.h"

void ControllerMobileBehavior::InitializeContent(gd::SerializerElement& content) {
  content.SetAttribute("joystickSize", 96);
  content.SetAttribute("buttonSize", 60);
  content.SetAttribute("showOnDesktop", false);
  content.SetAttribute("enableFreeLookZone", true);
  content.SetAttribute("lookSensitivity", 1.0);
  content.SetAttribute("holdThreshold", 0.2);
  content.SetAttribute("toggleButtons", false);
  content.SetAttribute("cameraZones", "[]");
}

std::map<gd::String, gd::PropertyDescriptor>
ControllerMobileBehavior::GetProperties(
    const gd::SerializerElement& behaviorContent) const {
  std::map<gd::String, gd::PropertyDescriptor> properties;

  properties["joystickSize"]
      .SetValue(gd::String::From(behaviorContent.GetIntAttribute("joystickSize")))
      .SetType("Number")
      .SetLabel(_("Joystick size"));
  properties["buttonSize"]
      .SetValue(gd::String::From(behaviorContent.GetIntAttribute("buttonSize")))
      .SetType("Number")
      .SetLabel(_("Button size"));
  properties["showOnDesktop"]
      .SetValue(behaviorContent.GetBoolAttribute("showOnDesktop") ? "true"
                                                                  : "false")
      .SetType("Boolean")
      .SetLabel(_("Show on desktop"));
  properties["enableFreeLookZone"]
      .SetValue(behaviorContent.GetBoolAttribute("enableFreeLookZone") ? "true"
                                                                      : "false")
      .SetType("Boolean")
      .SetLabel(_("Enable free-look zone"));
  properties["lookSensitivity"]
      .SetValue(gd::String::From(
          behaviorContent.GetDoubleAttribute("lookSensitivity")))
      .SetType("Number")
      .SetLabel(_("Look sensitivity"));
  properties["holdThreshold"]
      .SetValue(gd::String::From(
          behaviorContent.GetDoubleAttribute("holdThreshold")))
      .SetType("Number")
      .SetLabel(_("Hold threshold (seconds)"));
  properties["toggleButtons"]
      .SetValue(behaviorContent.GetBoolAttribute("toggleButtons") ? "true"
                                                                  : "false")
      .SetType("Boolean")
      .SetLabel(_("Toggle buttons"));
  properties["cameraZones"]
      .SetValue(behaviorContent.GetStringAttribute("cameraZones"))
      .SetType("String")
      .SetLabel(_("Camera zones (JSON)"));
  return properties;
}

bool ControllerMobileBehavior::UpdateProperty(
    gd::SerializerElement& behaviorContent, const gd::String& name,
    const gd::String& value) {
  if (name == "joystickSize")
    behaviorContent.SetAttribute("joystickSize", (int)std::stoi(value.c_str()));
  else if (name == "buttonSize")
    behaviorContent.SetAttribute("buttonSize", (int)std::stoi(value.c_str()));
  else if (name == "showOnDesktop")
    behaviorContent.SetAttribute("showOnDesktop", value == "true" || value == "1");
  else if (name == "enableFreeLookZone")
    behaviorContent.SetAttribute("enableFreeLookZone",
                                 value == "true" || value == "1");
  else if (name == "lookSensitivity")
    behaviorContent.SetAttribute("lookSensitivity", std::stod(value.c_str()));
  else if (name == "holdThreshold")
    behaviorContent.SetAttribute("holdThreshold", std::stod(value.c_str()));
  else if (name == "toggleButtons")
    behaviorContent.SetAttribute("toggleButtons", value == "true" || value == "1");
  else if (name == "cameraZones")
    behaviorContent.SetAttribute("cameraZones", value);
  else
    return false;
  return true;
}