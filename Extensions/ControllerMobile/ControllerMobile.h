#pragma once

#include <map>
#include <vector>
#include "GDCore/Project/Behavior.h"
#include "GDCore/Project/Object.h"
namespace gd {
class SerializerElement;
class Project;
}  // namespace gd

class GD_EXTENSION_API ControllerMobileBehavior : public gd::Behavior {
 public:
  ControllerMobileBehavior() {}
  virtual ~ControllerMobileBehavior() {}
  virtual std::unique_ptr<gd::Behavior> Clone() const override {
    return gd::make_unique<ControllerMobileBehavior>(*this);
  }

  virtual std::map<gd::String, gd::PropertyDescriptor> GetProperties(
      const gd::SerializerElement& behaviorContent) const override;
  virtual bool UpdateProperty(gd::SerializerElement& behaviorContent,
                              const gd::String& name,
                              const gd::String& value) override;
  virtual void InitializeContent(
      gd::SerializerElement& behaviorContent) override;
};