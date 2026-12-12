#include "SteriolithEngine.h"
#include <opencv2/calib3d.hpp>
#include <opencv2/imgproc.hpp>
#include <algorithm>
#include <cmath>
#include <vector>

float DepthEstimator::computeMetricDepthAndConfidence(
    const cv::Mat& leftRectRgba,
    const cv::Mat& rightRectRgba,
    double fRect,
    double baselineM,
    float wlsWeight,
    cv::Mat& outDepthMm16,
    cv::Mat& outConfidence8
) const {
    const int fullW = rightRectRgba.cols;
    const int fullH = rightRectRgba.rows;

    // Run StereoSGBM at crisp processing resolution (320x240) for fast real-time mobile speed
    const int procW = std::min(fullW, 320);
    const int procH = std::max(1, static_cast<int>(std::round(static_cast<double>(procW) * fullH / fullW)));

    cv::Mat leftSmall, rightSmall, leftGray, rightGray;
    cv::resize(leftRectRgba, leftSmall, cv::Size(procW, procH), 0, 0, cv::INTER_AREA);
    cv::resize(rightRectRgba, rightSmall, cv::Size(procW, procH), 0, 0, cv::INTER_AREA);
    cv::cvtColor(leftSmall, leftGray, cv::COLOR_RGBA2GRAY);
    cv::cvtColor(rightSmall, rightGray, cv::COLOR_RGBA2GRAY);

    // Mild CLAHE-like contrast normalization helps StereoSGBM lock indoors
    cv::Mat leftEq, rightEq;
    cv::GaussianBlur(leftGray, leftEq, cv::Size(3, 3), 0.6);
    cv::GaussianBlur(rightGray, rightEq, cv::Size(3, 3), 0.6);

    const int numDisparities = 64; // divisible by 16
    const int blockSize = 5;
    auto sgbm = cv::StereoSGBM::create(
        0,
        numDisparities,
        blockSize,
        8 * 3 * blockSize * blockSize,
        32 * 3 * blockSize * blockSize,
        2,
        31,
        8,
        80,
        32,
        cv::StereoSGBM::MODE_SGBM_3WAY
    );

    cv::Mat dispRaw;
    sgbm->compute(leftEq, rightEq, dispRaw);

    auto countValid = [](const cv::Mat& raw) -> int {
        int valid = 0;
        for (int v = 0; v < raw.rows; ++v) {
            const int16_t* row = raw.ptr<int16_t>(v);
            for (int u = 0; u < raw.cols; ++u) {
                if (row[u] > 16) ++valid;
            }
        }
        return valid;
    };

    const int validNormal = countValid(dispRaw);
    if (validNormal < (procW * procH) / 10) {
        cv::Mat dispSwapped;
        sgbm->compute(rightEq, leftEq, dispSwapped);
        if (countValid(dispSwapped) > validNormal) {
            dispRaw = dispSwapped;
        }
    }

    // Convert fixed-point disparity (raw / 16.0f) to float disparity map
    cv::Mat dispF(procH, procW, CV_32FC1);
    for (int v = 0; v < procH; ++v) {
        const int16_t* sRow = dispRaw.ptr<int16_t>(v);
        float* dRow = dispF.ptr<float>(v);
        for (int u = 0; u < procW; ++u) {
            float d = static_cast<float>(sRow[u]) / 16.0f;
            dRow[u] = (d > 1.0f) ? d : 0.0f;
        }
    }

    // Edge-guided joint-bilateral / WLS-style smoothing guided by rectified main grayscale luminance
    cv::Mat dispFiltered = dispF.clone();
    if (wlsWeight > 0.05f) {
        const int radius = 2;
        const float sigmaL = 18.0f + wlsWeight * 22.0f;
        const float invTwoSigmaL2 = 1.0f / (2.0f * sigmaL * sigmaL);
        const float invTwoSigmaD2 = 1.0f / (2.0f * 6.0f * 6.0f);

        for (int v = radius; v < procH - radius; ++v) {
            float* outRow = dispFiltered.ptr<float>(v);
            const uint8_t* gCenterRow = rightGray.ptr<uint8_t>(v);
            for (int u = radius; u < procW - radius; ++u) {
                float cd = dispF.at<float>(v, u);
                float cl = static_cast<float>(gCenterRow[u]);
                float sumD = (cd > 0.0f) ? cd : 0.0f;
                float sumW = (cd > 0.0f) ? 1.0f : 0.0f;

                for (int dy = -radius; dy <= radius; ++dy) {
                    const float* dRow = dispF.ptr<float>(v + dy);
                    const uint8_t* gRow = rightGray.ptr<uint8_t>(v + dy);
                    for (int dx = -radius; dx <= radius; ++dx) {
                        if (dx == 0 && dy == 0) continue;
                        float nd = dRow[u + dx];
                        if (nd <= 0.0f) continue;
                        float dl = static_cast<float>(gRow[u + dx]) - cl;
                        float dd = (cd > 0.0f) ? (nd - cd) : 0.0f;
                        float w = std::exp(-(dl * dl) * invTwoSigmaL2 - (dd * dd) * invTwoSigmaD2) * wlsWeight;
                        sumD += nd * w;
                        sumW += w;
                    }
                }
                outRow[u] = (sumW > 0.05f) ? (sumD / sumW) : 0.0f;
            }
        }
    }

    // Convert disparity to 16-bit metric millimeters Z = (f_proc * B) / d
    const double fProc = fRect * (static_cast<double>(procW) / static_cast<double>(fullW));
    const double fTimesB = fProc * baselineM;

    cv::Mat depthSmall(procH, procW, CV_16UC1, cv::Scalar(0));
    cv::Mat confSmall(procH, procW, CV_8UC1, cv::Scalar(0));

    for (int v = 1; v < procH - 1; ++v) {
        const float* dRow = dispFiltered.ptr<float>(v);
        uint16_t* zRow = depthSmall.ptr<uint16_t>(v);
        uint8_t* cRow = confSmall.ptr<uint8_t>(v);
        const uint8_t* gU = rightGray.ptr<uint8_t>(v - 1);
        const uint8_t* gM = rightGray.ptr<uint8_t>(v);
        const uint8_t* gD = rightGray.ptr<uint8_t>(v + 1);

        for (int u = 1; u < procW - 1; ++u) {
            float d = dRow[u];
            int gx = std::abs(static_cast<int>(gM[u + 1]) - static_cast<int>(gM[u - 1]));
            int gy = std::abs(static_cast<int>(gD[u]) - static_cast<int>(gU[u]));
            int grad = gx + gy;

            if (d > 1.0f) {
                double zM = fTimesB / static_cast<double>(d);
                if (zM >= 0.25 && zM <= 3.0) {
                    zRow[u] = static_cast<uint16_t>(std::round(zM * 1000.0));
                    int confScore = std::min(255, 70 + grad * 4);
                    cRow[u] = static_cast<uint8_t>(confScore);
                    continue;
                }
            }
            zRow[u] = 0;
            cRow[u] = static_cast<uint8_t>(std::min(64, grad * 2));
        }
    }

    // Upscale back to full output buffer size using nearest-neighbor for crisp depth edges
    if (procW != fullW || procH != fullH) {
        cv::resize(depthSmall, outDepthMm16, cv::Size(fullW, fullH), 0, 0, cv::INTER_NEAREST);
        cv::resize(confSmall, outConfidence8, cv::Size(fullW, fullH), 0, 0, cv::INTER_NEAREST);
    } else {
        depthSmall.copyTo(outDepthMm16);
        confSmall.copyTo(outConfidence8);
    }

    // Compute median center-pixel metric working distance
    std::vector<float> centerSamples;
    const int cx = procW / 2;
    const int cy = procH / 2;
    for (int dy = -6; dy <= 6; ++dy) {
        const uint16_t* row = depthSmall.ptr<uint16_t>(std::clamp(cy + dy, 0, procH - 1));
        for (int dx = -6; dx <= 6; ++dx) {
            uint16_t mm = row[std::clamp(cx + dx, 0, procW - 1)];
            if (mm > 0) centerSamples.push_back(static_cast<float>(mm) * 0.001f);
        }
    }
    if (centerSamples.empty()) return 0.0f;
    std::sort(centerSamples.begin(), centerSamples.end());
    return centerSamples[centerSamples.size() / 2];
}
