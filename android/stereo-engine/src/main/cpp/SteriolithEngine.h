#pragma once

#include <opencv2/core.hpp>
#include <cstdint>
#include <vector>

struct SteriolithMesh {
    std::vector<float> positions;
    std::vector<float> normals;
    std::vector<float> uvs;
    std::vector<float> colors;
    std::vector<float> depthNorm;
    std::vector<int32_t> indices;
};

class StereoRectifier {
public:
    cv::Mat map1X, map1Y, map2X, map2Y;
    cv::Mat Q;
    cv::Size configuredSize{0, 0};
    double fRect = 900.0;
    double cxRect = 320.0;
    double cyRect = 240.0;
    double baselineM = 0.0184;
    bool initialized = false;

    static cv::Mat quatToMat3x3(const float q[4]);

    void init(
        const cv::Mat& kUltra, const cv::Mat& dUltra,
        const cv::Mat& kMain, const cv::Mat& dMain,
        const float qUltra[4], const float tUltra[3],
        const float qMain[4], const float tMain[3],
        cv::Size imageSize
    );

    void remapPair(
        const cv::Mat& rawUltraRgba,
        const cv::Mat& rawMainRgba,
        cv::Mat& outLeftRgba,
        cv::Mat& outRightRgba
    ) const;
};

class DepthEstimator {
public:
    float computeMetricDepthAndConfidence(
        const cv::Mat& leftRectRgba,
        const cv::Mat& rightRectRgba,
        double fRect,
        double baselineM,
        float wlsWeight,
        cv::Mat& outDepthMm16,
        cv::Mat& outConfidence8
    ) const;
};

SteriolithMesh buildSilhouetteAwareMesh(
    const uint16_t* depthMm16,
    const uint8_t* albedoRgba,
    int width,
    int height,
    float fRect,
    float cxRect,
    float cyRect,
    float farClipM,
    float tauEdgeM,
    float wlsWeight,
    bool watertightCap
);
