#include <fstream>
#include <string>
#include <vector>
#include <cstdint>
#include <cmath>

bool writeBinaryStl(
    const std::vector<float>& positions,
    const std::vector<uint32_t>& indices,
    const std::string& outputPath
) {
    std::ofstream out(outputPath, std::ios::binary);
    if (!out.is_open()) return false;

    char header[80] = "Steriolith Binary STL (metric millimeters)";
    out.write(header, 80);

    uint32_t triCount = static_cast<uint32_t>(indices.size() / 3);
    out.write(reinterpret_cast<const char*>(&triCount), sizeof(uint32_t));

    for (uint32_t t = 0; t < triCount; ++t) {
        uint32_t ia = indices[t * 3] * 3;
        uint32_t ib = indices[t * 3 + 1] * 3;
        uint32_t ic = indices[t * 3 + 2] * 3;

        float ax = positions[ia] * 1000.0f, ay = positions[ia + 1] * 1000.0f, az = positions[ia + 2] * 1000.0f;
        float bx = positions[ib] * 1000.0f, by = positions[ib + 1] * 1000.0f, bz = positions[ib + 2] * 1000.0f;
        float cx = positions[ic] * 1000.0f, cy = positions[ic + 1] * 1000.0f, cz = positions[ic + 2] * 1000.0f;

        float nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
        float ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        float nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        float len = std::sqrt(nx*nx + ny*ny + nz*nz);
        if (len > 1e-8f) { nx /= len; ny /= len; nz /= len; }

        float record[12] = { nx, ny, nz, ax, ay, az, bx, by, bz, cx, cy, cz };
        out.write(reinterpret_cast<const char*>(record), sizeof(record));
        uint16_t attr = 0;
        out.write(reinterpret_cast<const char*>(&attr), sizeof(uint16_t));
    }
    return true;
}
