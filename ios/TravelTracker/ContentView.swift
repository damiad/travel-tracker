import SwiftUI
import Photos

struct ContentView: View {
    @State private var status = PhotoLibrary.authorizationStatus()
    @State private var points: [PhotoPoint] = []
    @State private var scanning = false
    @State private var scanned = 0
    @State private var located = 0
    @State private var fromDate: Date?
    @State private var toDate: Date?
    @State private var hiddenCityKey: String?

    private let population = 250_000

    private var travel: TravelData {
        Geo.build(points: points, minPopulation: population, hiddenCityKey: hiddenCityKey, from: fromDate, to: toDate)
    }

    var body: some View {
        NavigationStack {
            Group {
                if status == .authorized || status == .limited {
                    if points.isEmpty && !scanning {
                        scanPrompt
                    } else {
                        results
                    }
                } else {
                    permissionPrompt
                }
            }
            .navigationTitle("Travel Tracker")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var permissionPrompt: some View {
        VStack(spacing: 16) {
            Image(systemName: "photo.on.rectangle.angled")
                .font(.system(size: 52))
                .foregroundStyle(.blue)
            Text("Read your whole photo library in one tap")
                .font(.title3.bold())
                .multilineTextAlignment(.center)
            Text("The app reads only the location and date saved in each photo. The pictures themselves stay on your phone and nothing is uploaded.")
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
            if status == .denied || status == .restricted {
                Text("Photo access is turned off. Open Settings, tap Photos, and choose All Photos.")
                    .font(.footnote)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
                Button("Open Settings") { openSettings() }
                    .buttonStyle(.borderedProminent)
            } else {
                Button("Allow Access to All Photos") { requestAccess() }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.large)
            }
        }
        .padding(32)
    }

    private var scanPrompt: some View {
        VStack(spacing: 16) {
            Image(systemName: "globe.europe.africa")
                .font(.system(size: 52))
                .foregroundStyle(.blue)
            Text("Access granted")
                .font(.title3.bold())
            Button("Scan All Photos") { scan() }
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
        }
    }

    private var results: some View {
        List {
            if scanning {
                Section {
                    ProgressView("Scanning photos… \(scanned) checked, \(located) with a location")
                }
            }

            Section("Date range") {
                DatePicker(
                    "From",
                    selection: Binding(get: { fromDate ?? travel.minDate ?? Date() }, set: { fromDate = $0 }),
                    in: (travel.minDate ?? Date.distantPast)...(toDate ?? travel.maxDate ?? Date()),
                    displayedComponents: .date
                )
                DatePicker(
                    "To",
                    selection: Binding(get: { toDate ?? travel.maxDate ?? Date() }, set: { toDate = $0 }),
                    in: (fromDate ?? travel.minDate ?? Date.distantPast)...(travel.maxDate ?? Date()),
                    displayedComponents: .date
                )
                if fromDate != nil || toDate != nil {
                    Button("Reset to all dates") {
                        fromDate = nil
                        toDate = nil
                    }
                }
            }

            Section {
                stat("Countries", travel.countries.count)
                stat("Cities", travel.cities.count)
                stat("Visits", travel.visits.count)
                stat("Distance", "\(travel.totalDistanceKm.formatted()) km")
                stat("Photos with location", "\(travel.filteredPhotoCount.formatted())")
            }

            Section("All cities") {
                ForEach(travel.cities) { city in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(Geo.flag(city.countryCode)) \(city.cityName), \(city.countryName)")
                            .font(.body.bold())
                        Text("\(city.visitCount) visits · \(city.totalDays) days · \(dateRange(city.firstVisit, city.lastVisit))")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }

            Section("Journey") {
                ForEach(travel.visits.reversed()) { visit in
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(Geo.flag(visit.countryCode)) \(visit.cityName)")
                            .font(.body.bold())
                        Text("\(dateRange(visit.startDate, visit.endDate)) · \(visit.days) days · \(visit.photoCount) photos")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                }
            }

            Section {
                Button("Scan again") { scan() }
                    .disabled(scanning)
            }
        }
    }

    private func stat(_ label: String, _ value: Int) -> some View {
        stat(label, value.formatted())
    }

    private func stat(_ label: String, _ value: String) -> some View {
        HStack {
            Text(label)
            Spacer()
            Text(value).bold()
        }
    }

    private func dateRange(_ start: Date, _ end: Date) -> String {
        let startText = start.formatted(date: .abbreviated, time: .omitted)
        let endText = end.formatted(date: .abbreviated, time: .omitted)
        return startText == endText ? startText : "\(startText) – \(endText)"
    }

    private func requestAccess() {
        Task {
            status = await PhotoLibrary.requestAccess()
            if status == .authorized || status == .limited {
                scan()
            }
        }
    }

    private func scan() {
        scanning = true
        scanned = 0
        located = 0
        Task {
            let loaded = await PhotoLibrary.loadPoints { done, found in
                scanned = done
                located = found
            }
            points = loaded
            scanning = false
        }
    }

    private func openSettings() {
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }
}
