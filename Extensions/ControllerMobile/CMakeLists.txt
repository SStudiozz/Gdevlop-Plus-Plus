cmake_minimum_required(VERSION 3.5)

project(ControllerMobile)
gd_add_extension_includes()

gd_add_extension_definitions(ControllerMobile)

include_directories(.)
file(
  GLOB
  source_files
  *.cpp
  *.h)
gd_add_clang_utils(ControllerMobile "${source_files}")
gd_add_extension_target(ControllerMobile "${source_files}")

gd_extension_link_libraries(ControllerMobile)