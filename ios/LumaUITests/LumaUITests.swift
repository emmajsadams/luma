import XCTest

final class LumaUITests: XCTestCase {
    private var app: XCUIApplication!
    override func setUp() { continueAfterFailure = false; app = XCUIApplication() }

    private func start(_ arguments: String...) { app.launchArguments = arguments; app.launch() }
    private func shot(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name; shot.lifetime = .keepAlways
        add(shot)
    }

    @MainActor func testTasks() {
        start("-demo")
        XCTAssertTrue(app.staticTexts["Send the invoice"].waitForExistence(timeout: 20))
        XCTAssertTrue(app.staticTexts["Return library books"].exists)
        shot("1-today")

        app.buttons["Add task"].tap()
        let title = app.descendants(matching: .any)["title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.tap(); title.typeText("Buy stamps")
        app.switches["Remind me"].switches.firstMatch.tap()
        shot("2-new-task")
        app.buttons["Save"].tap()
        XCTAssertTrue(app.staticTexts["Buy stamps"].waitForExistence(timeout: 5))

        app.buttons["Complete Buy stamps"].tap()
        XCTAssertTrue(app.buttons["Undo"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Buy stamps"].waitForNonExistence(timeout: 5))
        shot("3-undo")
        app.buttons["Undo"].tap()
        XCTAssertTrue(app.staticTexts["Buy stamps"].waitForExistence(timeout: 5))

        app.tabBars.buttons["Tasks"].tap()
        XCTAssertTrue(app.staticTexts["Studio"].waitForExistence(timeout: 5))
        shot("4-projects")
        app.staticTexts["Studio"].tap()
        XCTAssertTrue(app.staticTexts["Send the invoice"].waitForExistence(timeout: 5))
    }

    @MainActor func testNotesAndSettings() {
        start("-demo")
        app.tabBars.buttons["Notes"].tap()
        XCTAssertTrue(app.staticTexts["Trip ideas"].waitForExistence(timeout: 20))
        shot("5-notes")
        app.staticTexts["Trip ideas"].tap()
        XCTAssertTrue(app.staticTexts["Lighthouse walk"].waitForExistence(timeout: 5))
        shot("6-note")
        app.tabBars.buttons["Settings"].tap()
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "Sample data")).firstMatch.waitForExistence(timeout: 5))
        shot("7-settings")
    }

    @MainActor func testAFailedSaveSaysSoAndKeepsTheText() {
        start("-demo", "-offline")
        XCTAssertTrue(app.buttons["Add task"].waitForExistence(timeout: 20))
        app.buttons["Add task"].tap()
        let title = app.descendants(matching: .any)["title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.tap(); title.typeText("Buy stamps")
        app.buttons["Save"].tap()
        XCTAssertTrue(app.alerts["That didn't work"].waitForExistence(timeout: 5))
        shot("9-failed-save")
        app.alerts.buttons["OK"].tap()
        XCTAssertEqual(title.value as? String, "Buy stamps")
        app.buttons["Cancel"].tap()
        app.buttons["Discard"].firstMatch.tap()

        app.buttons["Complete Send the invoice"].tap()
        XCTAssertTrue(app.alerts["That didn't work"].waitForExistence(timeout: 5))
        app.alerts.buttons["OK"].tap()
        XCTAssertTrue(app.staticTexts["Send the invoice"].exists)
    }

    /// Tapping a notification goes through the same gate, and cannot be done from here.
    @MainActor func testNothingInterruptsAnOpenEditor() {
        start("-demo")
        XCTAssertTrue(app.buttons["Add task"].waitForExistence(timeout: 20))
        app.buttons["Add task"].tap()
        let title = app.descendants(matching: .any)["title"].firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        title.tap(); title.typeText("Buy stamps")
        // Through the system, as a scanned code would be: app.open would restart Luma and close the editor.
        XCUIDevice.shared.system.open(URL(string: "luma://connect?url=https://luma.test/mcp&token=luma_" + String(repeating: "a", count: 43))!)
        let ask = XCUIApplication(bundleIdentifier: "com.apple.springboard").buttons["Open"].firstMatch
        if ask.waitForExistence(timeout: 5) { ask.tap() } // iOS may check first
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 10))
        let question = app.alerts["Connect to this Luma?"]
        XCTAssertFalse(question.waitForExistence(timeout: 4))
        XCTAssertEqual(title.value as? String, "Buy stamps")
        app.buttons["Cancel"].tap()
        app.buttons["Discard"].firstMatch.tap()
        XCTAssertTrue(question.waitForExistence(timeout: 5))
        question.buttons["Cancel"].tap()
    }

    @MainActor func testUnpairedPhoneExplainsHowToConnect() {
        start()
        XCTAssertTrue(app.staticTexts["Connect to your Luma"].waitForExistence(timeout: 20))
        XCTAssertFalse(app.buttons["Connect"].isEnabled)
        shot("8-connect")
    }
}
