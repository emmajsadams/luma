import AxeBuilder from "@axe-core/playwright";
import { randomBytes, randomUUID } from "node:crypto";
import { addDays } from "../../lib/calendar";
import { admin, localSite } from "../../lib/local/runtime";
import { sha256 } from "../../lib/token";
import { expect, test as base } from "./fixtures";

// These tests write to the backend they find, so they must never find the one in daily use.
if (localSite() !== "http://127.0.0.1:3311") throw new Error("Browser tests need a throwaway backend. In a separate checkout, run: LUMA_PORT=3310 pnpm luma:setup");

/** Each test gets its own throwaway owner in the real local backend, and an API client acting as another device. */
const test = base.extend<{ device: { token: string; call: <T>(fn: string, args?: object) => Promise<T> } }>({
  baseURL: "http://127.0.0.1:3101",
  device: async ({}, provide) => {
    const token = `luma_${randomBytes(32).toString("base64url")}`;
    await admin("run", "tokens:create", JSON.stringify({ hash: await sha256(token), subject: `eval-${randomUUID()}`, name: "e2e", timeZone: "America/Los_Angeles" }));
    await provide({ token, call: async (fn, args = {}) => {
      const answer = await fetch("http://127.0.0.1:3311/app", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ fn, args }) });
      const body = await answer.json();
      if (!answer.ok) throw new Error(body.error);
      return body.value;
    } });
  },
  page: async ({ page, device }, provide) => {
    await page.goto(`/sign-in#${device.token}`);
    await expect(page).not.toHaveURL(/luma_/); // the token leaves the address bar
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator(".today-head")).toBeVisible();
    await provide(page);
  },
});
test.use({ timezoneId: "America/Los_Angeles", locale: "en-US" });
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
type Tasks = { tasks: { id: string; title: string; dueDate: string | null; remindAt: string | null; project: string | null; priority: number; version: number; description: string }[] };

async function fits(page: import("@playwright/test").Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect((await new AxeBuilder({ page }).disableRules(["scrollable-region-focusable"]).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

const wide = async (page: import("@playwright/test").Page) => { const places = page.locator(".places"); if ((await places.getAttribute("open")) === null) await places.locator("summary").click(); };
test("tasks: quick add, edit, complete, undo", async ({ page, device }) => {
  await page.goto("/tasks");
  await page.getByLabel("Add a task").fill("Pay rent tomorrow 9am #Home !1");
  await expect(page.locator(".quick-read")).toContainText("Tomorrow");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("button", { name: "Complete Pay rent" })).toBeVisible();
  const tomorrow = addDays(today(), 1);
  expect((await device.call<Tasks>("snapshot")).tasks).toMatchObject([{ title: "Pay rent", dueDate: tomorrow, remindAt: `${tomorrow}T09:00`, project: "Home", priority: 1 }]);

  await page.locator(".task-main").click();
  await page.getByLabel("Details").fill("Use the shared account");
  await page.getByRole("button", { name: "Today", exact: true }).last().click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await device.call<Tasks>("snapshot")).tasks).toMatchObject([{ dueDate: today(), remindAt: `${today()}T09:00`, description: "Use the shared account" }]);

  await page.getByRole("button", { name: "Complete Pay rent" }).click();
  await expect(page.getByRole("button", { name: "Complete Pay rent" })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: "Complete Pay rent" })).toBeVisible();
});

test("a change made by another device appears, and an open form does not undo it", async ({ page, device }) => {
  await device.call("createTasks", { tasks: [{ title: "Book venue", dueDate: today(), priority: 3 }] });
  await expect(page.getByText("Book venue")).toBeVisible({ timeout: 8000 });
  await page.getByText("Book venue").click();
  const [task] = (await device.call<Tasks>("snapshot")).tasks;
  await device.call("updateTasks", { updates: [{ id: task.id, dueDate: addDays(today(), 3), description: "Call first" }] });
  await page.waitForTimeout(4000); // let the page hear about it
  await page.getByLabel("Priority").selectOption("1");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect((await device.call<Tasks>("snapshot")).tasks).toMatchObject([{ priority: 1, dueDate: addDays(today(), 3), description: "Call first" }]);
});

test.describe("notes", () => {
test.use({ expectedError: /status of 409/ });
test("notes save themselves, and a clash asks instead of overwriting", async ({ page, device }) => {
  await page.goto("/notes");
  await page.getByRole("button", { name: "New note" }).click();
  await page.getByLabel("Note title").fill("Trip ideas");
  await page.getByLabel("Note text").fill("# Coast\n\n- [x] Lighthouse\n\n<img src=x onerror=alert(1)>\n\n![map](https://example.test/a.png)");
  await expect(page.locator(".save-state")).toHaveText("Saved");
  const id = new URL(page.url()).searchParams.get("id")!;
  type Note = { title: string; body: string; version: number };
  expect(await device.call<Note>("note", { id })).toMatchObject({ title: "Trip ideas", body: expect.stringContaining("Lighthouse") });
  await page.getByRole("button", { name: "Read" }).click();
  await expect(page.getByRole("heading", { name: "Coast" })).toBeVisible();
  await expect(page.locator(".prose img")).toHaveCount(0);
  await fits(page);

  await page.getByRole("button", { name: "Edit" }).click();
  let theirs = false;
  await page.route("**/api/luma", async (route) => {
    if (theirs || !route.request().postData()?.includes("updateNote")) return route.continue();
    theirs = true;
    await device.call("updateNote", { id, body: "Theirs" }); // lands just before ours
    await route.continue();
  });
  await page.getByLabel("Note text").fill("Mine");
  await expect(page.getByText("also changed somewhere else")).toBeVisible();
  expect((await device.call<Note>("note", { id })).body).toBe("Theirs");
  await page.getByRole("button", { name: "Replace it with mine" }).click();
  await expect(page.locator(".save-state")).toHaveText("Saved");
  expect((await device.call<Note>("note", { id })).body).toBe("Mine");
});
});

test.describe("organizing notes", () => {
  // Filing a note elsewhere while it is open can make its next save start from an older version, which sorts itself out.
  test.use({ expectedError: /status of 409/ });
  type Note = { title: string; body: string; folder: string | null; tags: string[] };
  test("folders, tags, pins and trash", async ({ page, device }) => {
    await device.call("createNote", { title: "Tide times", body: "", folder: "Travel/Coast" });
    const { id } = await device.call<{ id: string }>("createNote", { title: "Paint", body: "Sage", folder: "Home" });
    await page.goto("/notes"); await wide(page);
    const tree = page.getByRole("navigation", { name: "Folders" });
    await expect(tree.getByRole("button", { name: "Coast" })).toHaveCount(0);
    await page.getByRole("button", { name: "Open Travel" }).click();
    await tree.getByRole("button", { name: "Coast 1" }).click();
    await expect(page.locator(".cards strong")).toHaveText(["Tide times"]);
    await page.getByRole("button", { name: "Rename or move" }).click();
    await page.getByLabel("Folder", { exact: true }).fill("Trips/Sea");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(tree.getByRole("button", { name: "Sea 1" })).toHaveAttribute("aria-pressed", "true");
    await fits(page);

    await page.goto(`/notes?id=${id}`);
    await page.getByRole("button", { name: "Home", exact: true }).last().click();
    await page.getByLabel("Folder", { exact: true }).fill("Home/Walls");
    await page.getByRole("textbox", { name: "Tags" }).fill("paint, green");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".note-about")).toContainText("paint, green");
    expect(await device.call<Note>("note", { id })).toMatchObject({ folder: "Home/Walls", tags: ["paint", "green"], body: "Sage" });
    await page.getByRole("button", { name: "Keep at the top" }).click();
    await expect(page.getByRole("button", { name: "Keep at the top" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Move note to trash" }).click();
    await wide(page);
    await page.getByRole("button", { name: "Trash", exact: true }).click();
    await page.getByRole("button", { name: "Restore Paint" }).click();
    await expect(page.getByText("The trash is empty")).toBeVisible();
    expect((await device.call<Note>("note", { id })).title).toBe("Paint");
  });
  test("link notes, and tick a box while reading", async ({ page, device }) => {
    const { id: target } = await device.call<{ id: string }>("createNote", { title: "Packing [short]", body: "Coat" });
    const { id } = await device.call<{ id: string }>("createNote", { title: "Trip", body: "- [ ] Book\n  - [ ] Pay\n- [x] Ask\n\nSee " });
    await page.goto(`/notes?id=${id}`);
    await page.locator(".prose input").nth(1).click();
    await expect.poll(async () => (await device.call<Note>("note", { id })).body).toContain("- [ ] Book\n  - [x] Pay\n- [x] Ask");
    await page.getByRole("button", { name: "Edit" }).click();
    const text = page.getByLabel("Note text");
    await text.evaluate((el: HTMLTextAreaElement) => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }); await text.pressSequentially("[[");
    await page.getByLabel("Find a note to link to").fill("pack");
    await page.keyboard.press("Enter");
    await expect(text).toHaveValue(new RegExp(`See \\[Packing \\\\\\[short\\\\\\]\\]\\(/notes\\?id=${target}\\)$`));
    await expect(page.locator(".save-state")).toHaveText("Saved");
    await page.getByRole("button", { name: "Read" }).click();
    await page.locator(".prose").getByRole("link", { name: "Packing [short]" }).click();
    await expect(page.locator(".prose")).toHaveText("Coat");
    await page.locator(".note-about").getByRole("link", { name: "Trip" }).click();
    await expect(page.locator(".note-title")).toHaveText("Trip");
    await fits(page);
  });
  test("a diary page for today is made once", async ({ page, device }) => {
    await page.goto("/notes");
    await page.getByRole("button", { name: "Today’s diary" }).click();
    await page.getByLabel("Note text").fill("Rain. Tea.");
    await expect(page.locator(".save-state")).toHaveText("Saved");
    await page.goto("/notes");
    await page.getByRole("button", { name: "Today’s diary" }).click();
    await expect(page.locator(".prose")).toHaveText("Rain. Tea.");
    expect((await device.call<{ notes: Note[] }>("notes", { folder: "Diary" })).notes).toMatchObject([{ title: today() }]);
  });
});

test.describe("files in notes", () => {
  test.use({ expectedError: /status of 409/ });
  test("a picture shows for its owner only, and a page never runs", async ({ page, device, request }) => {
    const { id } = await device.call<{ id: string }>("createNote", { title: "Photos", body: "Start" });
    await page.goto(`/notes?id=${id}`);
    await page.getByRole("button", { name: "Edit" }).click();
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    await page.getByLabel("Add a picture or file").setInputFiles([{ name: "sea [1].png", mimeType: "image/png", buffer: png }, { name: "page.html", mimeType: "text/html", buffer: Buffer.from("<script>parent.pwned=1</script>") }]);
    await expect(page.getByLabel("Note text")).toHaveValue(/!\[sea \\\[1\\\]\.png\]\(\/files\/\w+\)\n\[page\.html\]\(\/files\/\w+\)/);
    await expect(page.locator(".save-state")).toHaveText("Saved");
    await page.getByRole("button", { name: "Read" }).click();
    const picture = page.locator(".prose img");
    await expect.poll(() => picture.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);
    const src = (await picture.getAttribute("src"))!, html = (await page.getByRole("link", { name: "page.html" }).getAttribute("href"))!;
    expect((await request.get(src, { maxRedirects: 0 })).status()).not.toBe(200); // not signed in
    const file = await page.context().request.get(html);
    expect(file.headers()).toMatchObject({ "content-disposition": expect.stringContaining("attachment"), "content-security-policy": expect.stringContaining("sandbox"), "x-content-type-options": "nosniff" });
    expect(await (await page.context().request.get(src)).body()).toEqual(png);
    expect((await page.context().request.post("/api/files", { data: png, headers: { origin: "https://evil.test", "content-type": "image/png" } })).status()).toBe(403);
    const big = await page.context().request.post("/api/files", { data: Buffer.alloc(12_000_000, 7), headers: { origin: "http://127.0.0.1:3101", "content-type": "application/octet-stream", "x-file-name": "big.bin" } });
    expect((await big.json()).value.size).toBe(12_000_000); // not cut short on the way
  });
});

test("a finished upload disturbs neither a selection nor typing", async ({ page, device }) => {
  const { id } = await device.call<{ id: string }>("createNote", { title: "T", body: "One\nIMPORTANT\nThree" });
  let finish = () => {};
  await page.route("/api/files", async (route) => { await new Promise<void>((done) => { finish = done; }); await route.continue(); });
  await page.goto(`/notes?id=${id}&write=1`);
  const text = page.getByLabel("Note text"), select = (from: number, to: number) => text.evaluate((el: HTMLTextAreaElement, [from, to]) => { el.focus(); el.setSelectionRange(from, to); }, [from, to]);
  const attach = async (name: string) => { const sent = page.waitForRequest("**/api/files"); await page.getByLabel("Add a picture or file").setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(name) }); await sent; };
  await select(4, 4); await attach("a.txt");
  await select(0, 0); await page.keyboard.type("Zero "); await select(9, 18);
  finish();
  await expect(text).toHaveValue(/^Zero One\n\[a\.txt\]\(\/files\/\w+\)\nIMPORTANT\nThree$/);
  expect(await text.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe("IMPORTANT");
  await attach("b.txt");
  await page.getByLabel("Note title").focus(); await page.keyboard.press("End"); await page.keyboard.type("itle ");
  finish();
  await expect(text).toHaveValue(/IMPORTANT\[b\.txt\]\(\/files\/\w+\)\n\nThree$/);
  await page.keyboard.type("goes on");
  await expect(page.getByLabel("Note title")).toHaveValue("Title goes on");
  await text.evaluate((el: HTMLTextAreaElement) => { const at = el.value.indexOf("Three"); el.focus(); el.setSelectionRange(at, at + 5); });
  await page.getByRole("button", { name: "Link to a note" }).click();
  await device.call("createNote", { title: "Other `x*", body: "" });
  await page.getByRole("option", { name: "Other `x*" }).click();
  await expect(text).toHaveValue(/\[Three\]\(\/notes\?id=\w+\)$/);
  await expect(page.locator(".save-state")).toHaveText("Saved");
});

test("a link goes where it was asked for, even if an upload lands first", async ({ page, device }) => {
  const { id } = await device.call<{ id: string }>("createNote", { title: "T", body: "One\nTwo\nThree" });
  await device.call("createNote", { title: "Other", body: "" });
  let finish = () => {};
  await page.route("/api/files", async (route) => { await new Promise<void>((done) => { finish = done; }); await route.continue(); });
  await page.goto(`/notes?id=${id}&write=1`);
  const text = page.getByLabel("Note text"), select = (word: string, end = false) => text.evaluate((el: HTMLTextAreaElement, [word, end]) => { const at = el.value.indexOf(word as string); el.focus(); el.setSelectionRange(end ? at + (word as string).length : at, at + (word as string).length); }, [word, end] as const);
  const attach = async () => { const sent = page.waitForRequest("**/api/files"); await page.getByLabel("Add a picture or file").setInputFiles({ name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("a") }); await sent; };
  await select("One", true); await attach();
  await select("Two"); await page.getByRole("button", { name: "Link to a note" }).click();
  finish(); await expect(text).toHaveValue(/a\.txt/);
  await page.getByRole("option", { name: "Other" }).click();
  await expect(text).toHaveValue(/^One\[a\.txt\]\(\/files\/\w+\)\n\n\[Two\]\(\/notes\?id=\w+\)\nThree$/);
  await select("One", true); await attach();
  await select("Three", true); await page.keyboard.type(" [[");
  await expect(page.getByLabel("Find a note to link to")).toBeFocused();
  await page.keyboard.press("Escape"); await expect(text).toBeFocused();
  await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace"); await page.keyboard.type("[[");
  await expect(page.getByLabel("Find a note to link to")).toBeFocused();
  finish(); await expect(text).toHaveValue(/a\.txt[^]*a\.txt/);
  await page.getByRole("option", { name: "Other" }).click();
  await expect(text).toHaveValue(/\nThree \[Other\]\(\/notes\?id=\w+\)$/);
  await expect(page.locator(".save-state")).toHaveText("Saved");
});
test.describe("a folder move that stops halfway", () => {
  test.use({ expectedError: /status of 502/ });
  test("goes on to the same place", async ({ page, device }) => {
    await device.call("createNote", { title: "Kept", body: "", folder: "Old" });
    let step = 0;
    await page.route("**/api/luma", async (route) => {
      if (!route.request().postData()?.includes("moveFolder")) return route.fallback();
      if (++step === 1) return route.fulfill({ contentType: "application/json", body: JSON.stringify({ value: { moved: 200, more: true, after: 1 } }) });
      if (step === 2) return route.fulfill({ status: 502, contentType: "application/json", body: '{"error":"Down"}' });
      return route.fallback();
    });
    await page.goto("/notes");
    await wide(page);
    await page.getByRole("navigation", { name: "Folders" }).getByRole("button", { name: "Old 1" }).click();
    await page.getByRole("button", { name: "Rename or move" }).click();
    await page.getByLabel("Folder", { exact: true }).fill("New");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Some notes are already in “New”")).toBeVisible();
    await expect(page.getByLabel("Folder", { exact: true })).not.toBeEditable();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect.poll(async () => (await device.call<{ notes: { title: string; folder: string }[] }>("snapshot")).notes.find((n) => n.title === "Kept")?.folder).toBe("New");
  });
});

test.describe("offline", () => {
  // 409: a closing tab's last save can arrive without an answer. The next tab tries again, finds its own text, and goes on.
  test.use({ expectedError: /status of (502|409)/ });
  test("a note that cannot be saved is kept, and saves when the connection returns", async ({ page, device }) => {
  const { id } = await device.call<{ id: string }>("createNote", { title: "Draft", body: "One" });
  await page.goto(`/notes?id=${id}`);
  await page.getByRole("button", { name: "Edit" }).click();
  await page.route("**/api/luma", (route) => route.fulfill({ status: 502, contentType: "application/json", body: '{"error":"Down"}' }));
  await page.getByLabel("Note text").fill("One and two");
  await expect(page.locator(".save-state")).toHaveText("Not saved yet");
  await page.getByRole("link", { name: "Calendar" }).click();
  await expect(page.getByText("Changes to “Draft” aren’t saved yet")).toBeVisible();
  await page.unroute("**/api/luma");
  // Without opening the note again.
  await expect.poll(async () => (await device.call<{ body: string }>("note", { id })).body, { timeout: 15_000 }).toBe("One and two");
  await expect(page.getByText("aren’t saved yet")).toHaveCount(0);
  });
  test("text left in a closed tab is there when the note opens in a new one", async ({ page, device, context }) => {
    const { id } = await device.call<{ id: string }>("createNote", { title: "Essay", body: "One" });
    const down = (p: typeof page) => p.route("**/api/luma", (route) => (route.request().postData()?.includes("updateNote") ? route.fulfill({ status: 502, contentType: "application/json", body: '{"error":"Down"}' }) : route.continue()));
    const closing = await context.newPage();
    await down(closing); await down(page);
    await closing.goto(`/notes?id=${id}`);
    await closing.getByRole("button", { name: "Edit" }).click();
    await closing.getByLabel("Note text").fill("One. An hour of writing");
    await expect(closing.locator(".save-state")).toHaveText("Not saved yet");
    await closing.close();
    await page.goto(`/notes?id=${id}`);
    await expect(page.locator(".prose")).toContainText("An hour of writing");
    await page.unroute("**/api/luma");
    await expect(page.locator(".save-state")).toHaveText("Saved", { timeout: 12_000 });
    expect((await device.call<{ body: string }>("note", { id })).body).toBe("One. An hour of writing");
  });
  test("signing out discards unsaved text in other tabs too", async ({ page, device, context }) => {
    const { id } = await device.call<{ id: string }>("createNote", { title: "Diary", body: "One" });
    const other = await context.newPage();
    await other.route("**/api/luma", (route) => (route.request().postData()?.includes("updateNote") ? route.fulfill({ status: 502, contentType: "application/json", body: '{"error":"Down"}' }) : route.continue()));
    await other.goto(`/notes?id=${id}`);
    await other.getByRole("button", { name: "Edit" }).click();
    await other.getByLabel("Note text").fill("One. Not for keeping");
    await expect(other.locator(".save-state")).toHaveText("Not saved yet");
    await page.goto("/settings");
    page.on("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL(/sign-in/);
    await expect(other).toHaveURL(/sign-in/);
    expect(await other.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("luma:unsaved")))).toEqual([]);
  });
  test("typing waits while a trashed note is saved as a new one", async ({ page, device }) => {
    const { id } = await device.call<{ id: string }>("createNote", { title: "Plan", body: "One" });
    await page.goto(`/notes?id=${id}`);
    await page.getByRole("button", { name: "Edit" }).click();
    await device.call("setTrashed", { type: "note", id, trashed: true });
    await page.getByLabel("Note text").fill("One mine");
    let go = () => {};
    const held = new Promise<void>((done) => { go = done; });
    await page.route("**/api/luma", async (route) => { if (route.request().postData()?.includes("createNote")) await held; await route.continue(); });
    await page.getByRole("button", { name: "Save as a new note" }).click();
    await expect(page.getByLabel("Note text")).not.toBeEditable();
    go();
    await expect(page).not.toHaveURL(new RegExp(id));
    await expect(page.locator(".prose")).toHaveText("One mine");
  });
  test("events load again by themselves after a failure", async ({ page, device }) => {
    await device.call("createEvents", { timeZone: "America/Los_Angeles", events: [{ title: "Matinee", start: `${today()}T14:00` }] });
    await page.route("**/api/luma", (route) => (route.request().postData()?.includes('"events"') ? route.fulfill({ status: 502, contentType: "application/json", body: '{"error":"Down"}' }) : route.continue()));
    await page.goto("/calendar");
    await expect(page.getByText("Couldn’t load your events")).toBeVisible();
    await expect(page.getByText("Nothing planned")).toHaveCount(0);
    await page.unroute("**/api/luma");
    await expect(page.locator(".agenda").getByText("Matinee")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Couldn’t load your events")).toHaveCount(0);
  });
});

test.describe("signed out while writing", () => {
  test.use({ expectedError: /status of 401/ });
  test("the text is kept and saved after signing in again", async ({ page, device }) => {
    const { id } = await device.call<{ id: string }>("createNote", { title: "Letter", body: "Dear" });
    await page.goto(`/notes?id=${id}`);
    await page.getByRole("button", { name: "Edit" }).click();
    await page.route("**/api/luma", (route) => route.fulfill({ status: 401, contentType: "application/json", body: '{"error":"Signed out"}' }));
    await page.getByLabel("Note text").fill("Dear Rei");
    await expect(page).toHaveURL(/sign-in/);
    await page.unroute("**/api/luma");
    await page.goto(`/sign-in#${device.token}`);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect.poll(async () => (await device.call<{ body: string }>("note", { id })).body, { timeout: 15_000 }).toBe("Dear Rei");
  });
});

test.describe("two devices", () => {
  test.use({ expectedError: /status of 409/ });
  type Ev = { title: string; location: string; start: string; end: string; description: string };
  test("an event changed elsewhere keeps both sets of changes, and a real clash asks", async ({ page, device }) => {
    const [e] = await device.call<{ id: string }[]>("createEvents", { timeZone: "America/Los_Angeles", events: [{ title: "Recital", start: `${today()}T18:00` }] });
    await page.goto("/calendar");
    await page.locator(".agenda").getByText("Recital").click();
    await device.call("updateEvents", { updates: [{ id: e.id, location: "Hall B" }] });
    await page.getByLabel("Notes", { exact: true }).fill("Bring flowers");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await device.call<Ev>("event", { id: e.id })).toMatchObject({ location: "Hall B", description: "Bring flowers" });

    await page.locator(".agenda").getByText("Recital").click();
    await device.call("updateEvents", { updates: [{ id: e.id, location: "Hall C" }] });
    await page.getByLabel("Location").fill("Garden");
    await page.getByRole("button", { name: "Save" }).click();
    const message = page.getByRole("dialog").getByText("also changed somewhere else");
    await expect(message).toBeVisible();
    // On top of the dialog, not behind it.
    expect(await message.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); })).toBe(true);
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await device.call<Ev>("event", { id: e.id })).location).toBe("Garden");
  });
  test("picking a date does not undo a reminder set elsewhere", async ({ page, device }) => {
    const [t] = await device.call<{ id: string }[]>("createTasks", { tasks: [{ title: "Call the vet", remindAt: `${addDays(today(), 2)}T09:00` }] });
    await page.goto("/tasks");
    await page.getByText("Call the vet").click();
    await device.call("updateTasks", { updates: [{ id: t.id, remindAt: `${addDays(today(), 2)}T18:00` }] });
    await page.waitForTimeout(4000); // let the page hear about it
    await page.getByRole("button", { name: "Tomorrow", exact: true }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect((await device.call<Tasks>("snapshot")).tasks).toMatchObject([{ dueDate: addDays(today(), 1), remindAt: `${addDays(today(), 2)}T18:00` }]);
  });
});

test("Escape asks every time before dropping edits, and midnight ends stay on their day", async ({ page, device }) => {
  await device.call("createEvents", { timeZone: "America/Los_Angeles", events: [{ title: "Late show", start: `${today()}T22:00`, end: `${addDays(today(), 1)}T00:00` }] });
  await page.goto("/calendar");
  await page.locator(".agenda").getByText("Late show").click();
  await page.getByLabel("All day").check();
  await expect(page.getByLabel("Ends")).toHaveValue(today());
  let asked = 0;
  page.on("dialog", (d) => { asked++; void d.dismiss(); });
  for (let i = 0; i < 4; i++) { await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toBeVisible(); }
  expect(asked).toBe(4);
});

test("calendar: add an event, see it in the private feed, turn the feed off", async ({ page, request }) => {
  await page.goto("/calendar");
  await page.getByRole("button", { name: "New event" }).click();
  await page.getByLabel("Event", { exact: true }).fill("Dentist");
  await page.getByLabel("Starts").fill(`${today()}T15:00`);
  await expect(page.getByLabel("Ends")).toHaveValue(`${today()}T16:00`);
  await page.getByLabel("Repeats").selectOption("1 week");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.locator(".agenda").getByText("Dentist")).toBeVisible();
  await fits(page);
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.locator(".block", { hasText: "Dentist" })).toBeVisible();

  await page.getByRole("button", { name: "Apple Calendar" }).click();
  await page.getByRole("button", { name: "Make a link" }).click();
  const link = await page.getByLabel("Calendar link").inputValue();
  const feed = await request.get(link);
  expect(feed.headers()["content-type"]).toContain("text/calendar");
  expect(await feed.text()).toContain("SUMMARY:Dentist");
  page.on("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByRole("button", { name: "Turn off" })).toHaveCount(0);
  expect((await request.get(link)).status()).toBe(404);
});

test("signing out and foreign requests are refused", async ({ page, device, playwright }) => {
  const outside = await playwright.request.newContext({ baseURL: "http://127.0.0.1:3101", extraHTTPHeaders: { cookie: `luma_session=${device.token}` } });
  expect((await outside.post("/api/luma", { data: { fn: "snapshot" }, headers: { origin: "https://evil.test" } })).status()).toBe(403);
  expect((await outside.post("/api/luma", { data: { fn: "snapshot" }, headers: { origin: "http://127.0.0.1:3101" } })).status()).toBe(200);
  expect(await page.evaluate(() => document.cookie)).toBe("");
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/sign-in/);
  await page.goto("/tasks");
  await expect(page).toHaveURL(/sign-in/);

  // The link works in the tab that asked for it, where only the part after the # changes.
  await expect(page.getByLabel("Or paste an access token")).toBeVisible();
  await page.evaluate((token) => { location.hash = token; }, device.token);
  await expect(page).not.toHaveURL(/luma_/);
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
});

test("every page carries the security headers", async ({ page }) => {
  for (const path of ["/", "/notes", "/sign-in"]) expect((await page.goto(path))!.headers()).toMatchObject({ "content-security-policy": expect.stringContaining("frame-ancestors 'none'"), "x-content-type-options": "nosniff" });
  expect((await page.request.get("/files/a/b")).headers()["x-content-type-options"]).toBe("nosniff");
});
test("the bundled fonts load", async ({ page }) => {
  await page.goto("/");
  // The families come from the page's own styles, so a wrong name there fails too.
  const load = (variable: string, weight: number) => page.evaluate(async ([variable, weight]) => (await document.fonts.load(`${weight} 16px ${getComputedStyle(document.body).getPropertyValue(String(variable))}`, "a日")).map((f) => `${f.family.replace(/"/g, "")} ${f.status}`), [variable, weight] as const);
  for (const weight of [400, 500, 700]) expect(await load("--font-text", weight)).toEqual(["Zen Kaku Gothic New loaded", "Zen Kaku Gothic New loaded"]);
  expect(await load("--font-code", 400)).toEqual(["M PLUS 1 Code Variable loaded", "M PLUS 1 Code Variable loaded"]);
});
test("looks right with a full day", async ({ page, device }) => {
  const day = today(), on = (n: number) => addDays(day, n);
  await device.call("createTasks", { tasks: [
    { title: "Send the invoice", dueDate: day, priority: 1, project: "Studio" }, { title: "Water the ferns", dueDate: day, remindAt: `${day}T18:00`, recurrence: { every: 1, unit: "week" }, project: "Home" },
    { title: "Return library books", dueDate: on(-3), priority: 2, project: "Errands" }, { title: "Pick paint samples", dueDate: on(2), priority: 3, project: "Home" }, { title: "Learn three constellations" },
  ] });
  await device.call("createEvents", { timeZone: "America/Los_Angeles", events: [
    { title: "Standup", start: `${on(-7)}T09:30`, end: `${on(-7)}T09:45`, recurrence: { every: 1, unit: "weekday" } }, { title: "Lunch with Rei", start: `${day}T12:30`, end: `${day}T13:30`, location: "Noodle bar" },
    { title: "Design review", start: `${day}T13:00`, end: `${day}T14:30` }, { title: "Coast trip", start: on(3), end: on(5) }, { title: "Planetarium", start: `${on(1)}T19:00`, end: `${on(1)}T21:00` },
  ] });
  await device.call("createNote", { title: "Tide times", folder: "Travel/Coast", tags: ["sea"], body: "High at noon." });
  await device.call("createNote", { title: "Trip ideas", folder: "Travel", body: "# Coast weekend\n\nTake the **early** train.\n\n- Lighthouse walk\n- Tide pools\n- [x] Ask about bikes\n- [ ] Book a room\n\n> Bring a warm coat." });
  const { id } = await device.call<{ id: string }>("createNote", { title: "Paint colors", folder: "Home", tags: ["paint", "someday"], body: "Sage for the kitchen, chalk white for the hall." });
  await device.call("createNote", { title: "House", folder: "Home", body: `[Paint colors](/notes?id=${id})` });
  const shot = async (name: string) => { await fits(page); await page.screenshot({ path: `test-results/look/${test.info().project.name}-${name}.png` }); };
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/"); await expect(page.locator(".agenda").getByText("Design review")).toBeVisible(); await shot(`${theme}-today`);
    await page.goto("/tasks"); await expect(page.getByText("Learn three constellations")).toBeVisible(); await shot(`${theme}-tasks`);
    await page.goto("/calendar"); await expect(page.locator(".agenda").getByText("Design review")).toBeVisible(); await shot(`${theme}-month`);
    await page.getByRole("button", { name: "Week", exact: true }).click(); await shot(`${theme}-week`);
    await page.goto(`/notes?id=${id}`); await expect(page.locator(".prose")).toBeVisible(); await shot(`${theme}-notes`);
    await page.getByRole("button", { name: "Edit" }).click(); await shot(`${theme}-note-edit`);
    await page.goto("/notes"); await expect(page.locator(".cards li")).toHaveCount(4);
    if (test.info().project.name === "mobile") await page.locator(".places summary").click();
    await page.getByRole("button", { name: "Open Travel" }).click(); await shot(`${theme}-note-list`);
  }
});
