cmake_minimum_required(VERSION 3.22.1)
project(steriolith_stereo LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(DEFINED ENV{OPENCV_ANDROID_SDK})
    set(OpenCV_DIR "$ENV{OPENCV_ANDROID_SDK}")
endif()

find_package(OpenCV REQUIRED)

add_library(
    steriolith_stereo SHARED
    JniBridge.cpp
    StereoRectifier.cpp
    DepthEstimator.cpp
    MeshBuilder.cpp
    ModelExporter.cpp
)

find_library(log-lib log)
find_library(android-lib android)

target_include_directories(steriolith_stereo PRIVATE ${OpenCV_INCLUDE_DIRS} ${CMAKE_CURRENT_SOURCE_DIR})
target_link_libraries(
    steriolith_stereo
    ${OpenCV_LIBS}
    ${log-lib}
    ${android-lib}
)
