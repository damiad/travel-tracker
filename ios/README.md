# Travel Tracker for iPhone

A small iPhone app that reads the location and date of every photo in your library with one permission, then lists the major cities you have visited. The pictures themselves are never loaded, and nothing leaves the phone.

## Install it on your iPhone

You need a Mac for the first install only. The app then runs on your phone by itself.

1. On the Mac, install Xcode from the App Store if it is not there already.
2. Copy this `ios` folder to the Mac, open Terminal in it, and run `brew install xcodegen` if you do not have XcodeGen, then `xcodegen`.
3. Open the generated `TravelTracker.xcodeproj`.
4. Plug in your iPhone, select it as the run destination, and set your Apple ID under Signing & Capabilities.
5. Press Run. The first launch asks you to trust the developer certificate on the phone: Settings, General, VPN & Device Management.

With a free Apple ID the app stays installed for 7 days, then needs one more Run from Xcode. A paid developer account removes that limit.

## What it does

- One button asks for access to all photos.
- It reads only the GPS coordinate and the date taken, skipping photos without a location.
- Nearby photos snap to the nearest city of 250,000 people or more.
- A From and To date range filters the city list, the journey, and the totals.
