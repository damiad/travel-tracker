import Foundation

struct PhotoPoint {
    let latitude: Double
    let longitude: Double
    let timestamp: Date
}

struct MajorCity {
    let name: String
    let countryCode: String
    let latitude: Double
    let longitude: Double
    let population: Int
}

struct CityVisit: Identifiable {
    let id: String
    let cityKey: String
    let cityName: String
    let countryCode: String
    let countryName: String
    let latitude: Double
    let longitude: Double
    let startDate: Date
    let endDate: Date
    var photoCount: Int
    var days: Int
}

struct CitySummary: Identifiable {
    var id: String { cityKey }
    let cityKey: String
    let cityName: String
    let countryCode: String
    let countryName: String
    let latitude: Double
    let longitude: Double
    let visitCount: Int
    let totalDays: Int
    let photoCount: Int
    let firstVisit: Date
    let lastVisit: Date
}

struct CountrySummary: Identifiable {
    var id: String { countryCode }
    let countryCode: String
    let countryName: String
    let cityCount: Int
    let visitCount: Int
    let photoCount: Int
    let cities: [String]
}

struct TravelData {
    let visits: [CityVisit]
    let cities: [CitySummary]
    let countries: [CountrySummary]
    let totalDistanceKm: Int
    let filteredPhotoCount: Int
    let minDate: Date?
    let maxDate: Date?
}

enum Geo {
    private static let cities: [MajorCity] = loadCities()

    private static func loadCities() -> [MajorCity] {
        guard let url = Bundle.main.url(forResource: "cities", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let raw = try? JSONSerialization.jsonObject(with: data) as? [[Any]] else {
            return []
        }
        return raw.compactMap { entry in
            guard entry.count >= 5,
                  let name = entry[0] as? String,
                  let code = entry[1] as? String,
                  let lat = entry[2] as? Double,
                  let lon = entry[3] as? Double,
                  let pop = entry[4] as? Int else { return nil }
            return MajorCity(name: name, countryCode: code, latitude: lat, longitude: lon, population: pop * 1000)
        }
    }

    static func countryName(_ code: String) -> String {
        Locale.current.localizedString(forRegionCode: code) ?? code
    }

    static func flag(_ code: String) -> String {
        guard code.count == 2 else { return "" }
        return code.uppercased().unicodeScalars.reduce("") { partial, scalar in
            guard let flag = UnicodeScalar(127397 + scalar.value) else { return partial }
            return partial + String(flag)
        }
    }

    static func haversineKm(_ lat1: Double, _ lon1: Double, _ lat2: Double, _ lon2: Double) -> Double {
        let deg = Double.pi / 180
        let dLat = (lat2 - lat1) * deg
        let dLon = (lon2 - lon1) * deg
        let a = pow(sin(dLat / 2), 2)
            + cos(lat1 * deg) * cos(lat2 * deg) * pow(sin(dLon / 2), 2)
        return 6371 * 2 * atan2(sqrt(a), sqrt(1 - a))
    }

    static func nearestMajorCity(latitude: Double, longitude: Double, minPopulation: Int) -> MajorCity? {
        let metroRadiusKm = 35.0
        var bestInMetro: MajorCity?
        var nearest: MajorCity?
        var nearestDistance = Double.infinity

        for city in cities where city.population >= minPopulation {
            let distance = haversineKm(latitude, longitude, city.latitude, city.longitude)
            if distance <= metroRadiusKm, bestInMetro == nil || city.population > bestInMetro!.population {
                bestInMetro = city
            }
            if distance < nearestDistance {
                nearestDistance = distance
                nearest = city
            }
        }
        return bestInMetro ?? nearest
    }

    static func build(
        points: [PhotoPoint],
        minPopulation: Int,
        hiddenCityKey: String?,
        from: Date?,
        to: Date?
    ) -> TravelData {
        let sorted = points.sorted { $0.timestamp < $1.timestamp }
        let fiveDays: TimeInterval = 5 * 24 * 60 * 60
        let clusterRadiusKm = 50.0

        let ranged = sorted.filter { point in
            if let from, point.timestamp < from { return false }
            if let to, point.timestamp > to { return false }
            return true
        }

        struct Cluster {
            var latitudeSum: Double
            var longitudeSum: Double
            var count: Int
            var start: Date
            var end: Date
        }

        var clusters: [Cluster] = []
        for point in ranged {
            if var last = clusters.last,
               point.timestamp.timeIntervalSince(last.end) <= fiveDays {
                let centerLat = last.latitudeSum / Double(last.count)
                let centerLon = last.longitudeSum / Double(last.count)
                if haversineKm(centerLat, centerLon, point.latitude, point.longitude) <= clusterRadiusKm {
                    last.latitudeSum += point.latitude
                    last.longitudeSum += point.longitude
                    last.count += 1
                    last.end = point.timestamp
                    clusters[clusters.count - 1] = last
                    continue
                }
            }
            clusters.append(Cluster(
                latitudeSum: point.latitude,
                longitudeSum: point.longitude,
                count: 1,
                start: point.timestamp,
                end: point.timestamp
            ))
        }

        struct Snapped {
            let cluster: Cluster
            let city: MajorCity
            let cityKey: String
        }

        let snapped: [Snapped] = clusters.compactMap { cluster in
            let latitude = cluster.latitudeSum / Double(cluster.count)
            let longitude = cluster.longitudeSum / Double(cluster.count)
            guard let city = nearestMajorCity(latitude: latitude, longitude: longitude, minPopulation: minPopulation) else {
                return nil
            }
            let key = "\(city.name)|\(city.countryCode)"
            if key == hiddenCityKey { return nil }
            return Snapped(cluster: cluster, city: city, cityKey: key)
        }

        var visits: [CityVisit] = []
        for item in snapped {
            if var last = visits.last,
               last.cityKey == item.cityKey,
               item.cluster.start.timeIntervalSince(last.endDate) <= fiveDays {
                last = CityVisit(
                    id: last.id,
                    cityKey: last.cityKey,
                    cityName: last.cityName,
                    countryCode: last.countryCode,
                    countryName: last.countryName,
                    latitude: last.latitude,
                    longitude: last.longitude,
                    startDate: last.startDate,
                    endDate: max(last.endDate, item.cluster.end),
                    photoCount: last.photoCount + item.cluster.count,
                    days: max(1, daysBetween(last.startDate, max(last.endDate, item.cluster.end)))
                )
                visits[visits.count - 1] = last
            } else {
                visits.append(CityVisit(
                    id: "\(item.cityKey)-\(item.cluster.start.timeIntervalSince1970)",
                    cityKey: item.cityKey,
                    cityName: item.city.name,
                    countryCode: item.city.countryCode,
                    countryName: countryName(item.city.countryCode),
                    latitude: item.city.latitude,
                    longitude: item.city.longitude,
                    startDate: item.cluster.start,
                    endDate: item.cluster.end,
                    photoCount: item.cluster.count,
                    days: max(1, daysBetween(item.cluster.start, item.cluster.end))
                ))
            }
        }

        var totalDistance = 0
        for pair in zip(visits, visits.dropFirst()) {
            totalDistance += Int(haversineKm(pair.0.latitude, pair.0.longitude, pair.1.latitude, pair.1.longitude).rounded())
        }

        var summaries: [String: CitySummary] = [:]
        for visit in visits {
            if var existing = summaries[visit.cityKey] {
                existing = CitySummary(
                    cityKey: existing.cityKey,
                    cityName: existing.cityName,
                    countryCode: existing.countryCode,
                    countryName: existing.countryName,
                    latitude: existing.latitude,
                    longitude: existing.longitude,
                    visitCount: existing.visitCount + 1,
                    totalDays: existing.totalDays + visit.days,
                    photoCount: existing.photoCount + visit.photoCount,
                    firstVisit: min(existing.firstVisit, visit.startDate),
                    lastVisit: max(existing.lastVisit, visit.endDate)
                )
                summaries[visit.cityKey] = existing
            } else {
                summaries[visit.cityKey] = CitySummary(
                    cityKey: visit.cityKey,
                    cityName: visit.cityName,
                    countryCode: visit.countryCode,
                    countryName: visit.countryName,
                    latitude: visit.latitude,
                    longitude: visit.longitude,
                    visitCount: 1,
                    totalDays: visit.days,
                    photoCount: visit.photoCount,
                    firstVisit: visit.startDate,
                    lastVisit: visit.endDate
                )
            }
        }

        let cities = summaries.values.sorted { $0.lastVisit > $1.lastVisit }

        var countries: [String: CountrySummary] = [:]
        for city in cities {
            if var existing = countries[city.countryCode] {
                existing = CountrySummary(
                    countryCode: existing.countryCode,
                    countryName: existing.countryName,
                    cityCount: existing.cityCount + 1,
                    visitCount: existing.visitCount + city.visitCount,
                    photoCount: existing.photoCount + city.photoCount,
                    cities: existing.cities + [city.cityName]
                )
                countries[city.countryCode] = existing
            } else {
                countries[city.countryCode] = CountrySummary(
                    countryCode: city.countryCode,
                    countryName: city.countryName,
                    cityCount: 1,
                    visitCount: city.visitCount,
                    photoCount: city.photoCount,
                    cities: [city.cityName]
                )
            }
        }

        return TravelData(
            visits: visits,
            cities: cities,
            countries: countries.values.sorted { $0.cityCount > $1.cityCount },
            totalDistanceKm: totalDistance,
            filteredPhotoCount: ranged.count,
            minDate: sorted.first?.timestamp,
            maxDate: sorted.last?.timestamp
        )
    }

    private static func daysBetween(_ start: Date, _ end: Date) -> Int {
        Int((end.timeIntervalSince(start) / (24 * 60 * 60)).rounded()) + 1
    }
}
