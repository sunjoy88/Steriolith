#include <opencv2/calib3d.hpp>
#include <opencv2/imgproc.hpp>

class DepthEstimator {
public:
    void computeMetricDepthMm(
        const cv::Mat& leftRectRgb,
        const cv::Mat& rightRectRgb,
        double fRect,
        double baselineM,
        cv::Mat& outDepthMm16
    ) const {
        cv::Mat leftGray, rightGray;
        cv::cvtColor(leftRectRgb, leftGray, cv::COLOR_RGB2GRAY);
        cv::cvtColor(rightRectRgb, rightGray, cv::COLOR_RGB2GRAY);

        const int blockSize = 5;
        auto leftMatcher = cv::StereoSGBM::create(
            0, 128, blockSize,
            8 * 3 * blockSize * blockSize,
            32 * 3 * blockSize * blockSize,
            1, 63, 10, 100, 32,
            cv::StereoSGBM::MODE_SGBM_3WAY
        );

        cv::Mat dispL;
        leftMatcher->compute(leftGray, rightGray, dispL);

        outDepthMm16.create(dispL.size(), CV_16UC1);
        const double fTimesB = fRect * baselineM;

        for (int v = 0; v < dispL.rows; ++v) {
            const int16_t* dRow = dispL.ptr<int16_t>(v);
            uint16_t* zRow = outDepthMm16.ptr<uint16_t>(v);
            for (int u = 0; u < dispL.cols; ++u) {
                float d = static_cast<float>(dRow[u]) / 16.0f;
                if (d > 1.0f) {
                    double zM = fTimesB / static_cast<double>(d);
                    if (zM >= 0.25 && zM <= 3.0) {
                        zRow[u] = static_cast<uint16_t>(zM * 1000.0);
                        continue;
                    }
                }
                zRow[u] = 0;
            }
        }
    }
};
