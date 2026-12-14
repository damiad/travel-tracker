import Foundation
import Photos

enum PhotoLibrary {
    static func authorizationStatus() -> PHAuthorizationStatus {
        PHPhotoLibrary.authorizationStatus(for: .readWrite)
    }

    static func requestAccess() async -> PHAuthorizationStatus {
        await withCheckedContinuation { continuation in
            PHPhotoLibrary.requestAuthorization(for: .readWrite) { status in
                continuation.resume(returning: status)
            }
        }
    }

    /// Reads only location and date from every photo. The image data itself is never loaded.
    static func loadPoints(onProgress: @escaping (Int, Int) -> Void) async -> [PhotoPoint] {
        let options = PHFetchOptions()
        options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: true)]
        let assets = PHAsset.fetchAssets(with: .image, options: options)
        let total = assets.count

        var points: [PhotoPoint] = []
        points.reserveCapacity(total / 4)

        for index in 0..<total {
            let asset = assets.object(at: index)
            if let location = asset.location, let date = asset.creationDate {
                points.append(PhotoPoint(
                    latitude: location.coordinate.latitude,
                    longitude: location.coordinate.longitude,
                    timestamp: date
                ))
            }
            if index % 500 == 0 || index == total - 1 {
                let done = index + 1
                let found = points.count
                await MainActor.run { onProgress(done, found) }
            }
        }
        return points
    }
}
