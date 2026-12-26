# iPhone app

A SwiftUI app in `ios/`, iOS 17 or later, with no third-party code. It calls the same MCP endpoint as every other client (`find_tasks`, `update_tasks` and so on), so there is no second API.

## Put it on your phone

1. Install Xcode on a Mac and open `ios/Luma.xcodeproj`.
2. In Xcode > Settings > Accounts, add your Apple ID. Put your team in `ios/Config/Local.xcconfig` (git ignores it): `DEVELOPMENT_TEAM = ABCDE12345`.
3. Connect the phone, pick it at the top of the window, and press Run. The phone asks you to turn on Developer Mode the first time.

With a free Apple ID the app stops opening after 7 days and has to be run from Xcode again. A paid developer account extends that to a year.

## Pair it

The phone must be on your tailnet. On the Mac that runs Luma:

    pnpm luma:share                # once
    pnpm luma:token pair iphone    # prints a QR code

Scan the code with the Camera app. The token is kept in the phone's Keychain, is not included in backups, and can be cancelled with `pnpm luma:token revoke iphone`.

## Reminders

Any client can set `remindAt` on a task. The app turns those into local notifications, which go off with no connection. **A new or changed reminder reaches the phone only when the app syncs**: when you open it, or when iOS allows a background refresh, which is not guaranteed. A reminder that came due before the phone heard about it, within the last day, is shown as soon as it syncs. Until remote push exists, don't rely on this alone for anything critical, such as medication.

A repeating task moves on when you mark it done. If you skip one, the phone still reminds you at the next 7 occurrences, each with the same task to complete.

Times are wall-clock times: 9:00 means 9:00 wherever the phone is. iOS allows 64 pending notifications per app; Luma schedules the soonest 56 and adds the rest at later syncs.

## Offline

Tasks from the last sync stay readable. Notes and all changes need a connection, and a change that fails says so.

## Tests

CI runs the unit and UI tests in a simulator and uploads screenshots. UI tests launch with `-demo`, which uses made-up data in memory; they do not prove the backend works. Locally: `xcodebuild test -project ios/Luma.xcodeproj -scheme Luma -destination 'platform=iOS Simulator,name=iPhone 17'`.
