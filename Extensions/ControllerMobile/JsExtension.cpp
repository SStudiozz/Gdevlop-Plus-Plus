#if defined(GD_IDE_ONLY)
#include <iostream>

#include "GDCore/Extensions/PlatformExtension.h"
#include "GDCore/Tools/Localization.h"

void DeclareControllerMobileExtension(gd::PlatformExtension& extension);

class ControllerMobileJsExtension : public gd::PlatformExtension {
 public:
  ControllerMobileJsExtension() {
    DeclareControllerMobileExtension(*this);

    GetBehaviorMetadata("ControllerMobile::ControllerMobileBehavior")
        .SetIncludeFile(
            "Extensions/ControllerMobile/controllermobileruntimebehavior.js");

    GD_COMPLETE_EXTENSION_COMPILATION_INFORMATION();
  };
};

#if defined(EMSCRIPTEN)
extern "C" gd::PlatformExtension* CreateGDJSControllerMobileExtension() {
  return new ControllerMobileJsExtension;
}
#else
extern "C" gd::PlatformExtension* GD_EXTENSION_API CreateGDJSExtension() {
  return new ControllerMobileJsExtension;
}
#endif
#endif