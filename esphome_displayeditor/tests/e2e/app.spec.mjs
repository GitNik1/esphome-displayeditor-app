import { expect, test } from "@playwright/test";

import { acceptAskDialogs, clickProjectMenuItem, mockApi, openProjectMenu, openStoredProject, project, sourcePlanWithChanges } from "./mock-api.mjs";

let apiControl;

test.beforeEach(async ({ page }) => {
  apiControl = await mockApi(page);
  await page.goto("/");
  await expect(page.locator("#health")).toHaveClass(/ok/);
});

test("starts and switches primary views", async ({ page }) => {
  await expect(page.getByText("ESPHome Display Editor", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "System" }).click();
  await expect(page.locator("#system")).toHaveClass(/active/);
});

test("administrator creates, receives and revokes a scoped MCP credential", async ({ page }) => {
  await page.getByRole("button", { name: "System" }).click();
  await expect(page.locator("#mcp-token-card")).toBeVisible();
  await page.locator("#test-mcp-listener").click();
  await expect(page.locator("#mcp-listener-status.ok")).toBeVisible();
  await page.locator("#create-mcp-token").click();
  await page.locator("#mcp-token-name").fill("Claude Code Notebook");
  await expect(page.locator('#mcp-token-scopes input:checked')).toHaveCount(4);
  await page.locator("#submit-mcp-token").click();

  await expect(page.locator("#mcp-token-secret-dialog")).toBeVisible();
  await expect(page.locator("#mcp-token-secret")).toHaveValue("mcp_one-time-secret");
  await expect(page.locator("#mcp-client-endpoint")).toHaveValue("http://127.0.0.1:8100/mcp");
  await expect(page.locator("#mcp-claude-command")).toHaveValue(/Authorization: Bearer mcp_one-time-secret/);
  await expect(page.locator("#mcp-project-json")).toHaveValue(/ESPHOME_EDITOR_MCP_TOKEN/);
  await page.locator("#close-mcp-token-secret").click();
  await expect(page.locator("#mcp-token-secret")).toHaveValue("");
  await expect(page.locator("#mcp-claude-command")).toHaveValue("");
  await expect(page.locator("#mcp-token-list")).toContainText("Claude Code Notebook");

  await acceptAskDialogs(page);
  await page.locator("#mcp-token-list .button.danger").click();
  await expect(page.locator("#mcp-token-list .mcp-token-status.revoked")).toBeVisible();
  await expect(page.locator("#mcp-token-list .button.danger")).toHaveCount(0);
});

test("adds a widget and supports undo and redo", async ({ page }) => {
  await page.getByRole("button", { name: /Label/ }).click();
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(1);
  await page.locator("#undo").click();
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(0);
  await page.locator("#redo").click();
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(1);
});

test("saving over a newer stored version asks instead of failing", async ({ page }) => {
  await page.getByRole("button", { name: /Label/ }).click();
  await page.locator("#project-name").evaluate((input) => {
    input.closest("details").open = true;
  });
  await page.locator("#project-name").fill("display.lvgldesign");
  await page.locator("#save-server-project").click();

  const dialog = page.locator("#save-conflict-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("[data-role=new-name]")).toHaveValue("display_2.lvgldesign");
  await dialog.locator("[data-action=overwrite]").click();

  await expect(dialog).toBeHidden();
  await expect(page.locator("#toast")).toContainText(/saved|gespeichert/);
  // First try without a revision, then the overwrite with the stored one.
  expect(apiControl.saves).toEqual([null, "sha256:bbb"]);
});

test("a restored autosave saves under its own name without a conflict", async ({ page }) => {
  await page.addInitScript((saved) => {
    window.localStorage.setItem("designer.autosave.v1", JSON.stringify(saved));
  }, {
    project, projectName: "display.lvgldesign", projectRevision: "sha256:bbb",
    nameField: "display.lvgldesign", savedAt: Date.now(),
  });
  await acceptAskDialogs(page);  // "restore the autosave?"
  await page.goto("/");
  await expect(page.locator("#project-name")).toHaveValue("display.lvgldesign");

  await page.locator("#project-name").evaluate((input) => {
    input.closest("details").open = true;
  });
  await page.locator("#save-server-project").click();

  await expect(page.locator("#save-conflict-dialog")).toBeHidden();
  await expect(page.locator("#toast")).toContainText(/saved|gespeichert/);
  expect(apiControl.saves).toEqual(["sha256:bbb"]);
});

test("notifications keep unread errors, announce them and follow open dialogs", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { createNotifications } = await import("/shell/notifications.js");
    const region = document.createElement("div");
    document.body.append(region);
    const notes = createNotifications({ region, closeLabel: () => "close", detailsLabel: () => "details" });
    notes.show("Speichern fehlgeschlagen", { error: true, details: { code: 1 } });
    notes.show("Gespeichert");
    const dialog = document.createElement("dialog");
    document.body.append(dialog);
    dialog.showModal();
    notes.show("Im Dialog", { error: true });
    const insideDialog = dialog.contains(region);
    const closed = new Promise((resolve) => dialog.addEventListener("close", resolve, { once: true }));
    dialog.close();
    await closed;  // "close" is dispatched as a task, not during close()
    return {
      insideDialog,
      backInBody: region.parentElement === document.body,
      items: [...region.children].map((item) => [
        item.getAttribute("role"), item.querySelector(".toast-message").textContent,
      ]),
    };
  });
  expect(result.insideDialog).toBe(true);
  expect(result.backInBody).toBe(true);
  // A later success notice no longer replaces the unread error.
  expect(result.items).toEqual([
    ["alert", "Speichern fehlgeschlagen"], ["status", "Gespeichert"], ["alert", "Im Dialog"],
  ]);
});

test("a viewer sees their user id and a user_roles snippet", async ({ page }) => {
  await page.route("**/api/v1/system", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ access_level: "write", user: { id: "0123abcd", role: "viewer", name: "gast" } }),
  }));
  await page.route("**/api/v1/capabilities", (route) => route.fulfill({
    status: 200, contentType: "application/json",
    body: JSON.stringify({ capabilities: { "designer.project": true, "designer.project_write": false } }),
  }));
  await page.reload();

  await expect(page.locator("#role-banner")).toBeVisible();
  await expect(page.locator("#role-banner-snippet")).toContainText('user_id: "0123abcd"');
  await page.getByRole("button", { name: "System" }).click();
  await expect(page.locator("#system-summary")).toContainText("gast · viewer");
});

test("the last opened project is opened again after a reload", async ({ page }) => {
  await openStoredProject(page);
  await page.reload();
  await expect(page.locator("#health")).toHaveClass(/ok/);
  await expect(page.locator("#project-name")).toHaveValue("display.lvgldesign");
  await expect(page.locator("#open-revisions")).toBeEnabled();
});

test("the toolbar save button saves into the app storage", async ({ page }) => {
  await openStoredProject(page);
  await page.getByRole("button", { name: /Label/ }).click();
  await page.locator("#toolbar-save").click();
  await expect(page.locator("#toast")).toContainText(/saved|gespeichert/);
  expect(apiControl.saves).toEqual(["sha256:bbb"]);
});

test("a save conflict can be resolved under a new name", async ({ page }) => {
  await page.locator("#project-name").evaluate((input) => {
    input.closest("details").open = true;
  });
  await page.locator("#project-name").fill("display.lvgldesign");
  await page.locator("#save-server-project").click();
  const dialog = page.locator("#save-conflict-dialog");
  await dialog.locator("[data-role=new-name]").fill("kopie");
  await dialog.locator("[data-action=rename]").click();

  await expect(page.locator("#project-name")).toHaveValue("kopie.lvgldesign");
  await expect(page.locator("#save-server-project")).toBeEnabled();
});

test("Shift+Ctrl+Z redoes, and Ctrl+Z inside a field stays in the field", async ({ page }) => {
  await page.getByRole("button", { name: /Label/ }).click();
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(1);
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+z");
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(0);
  await page.keyboard.press("Control+Shift+Z");
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(1);

  await page.locator("#canvas .canvas-widget").first().click();
  await page.locator("#prop-x").focus();
  await page.keyboard.press("Control+z");
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(1);
});

test("selecting a widget after undo keeps the redo step", async ({ page }) => {
  await page.getByRole("button", { name: /Label/ }).click();
  await page.getByRole("button", { name: /Label/ }).click();
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(2);
  await page.locator("#undo").click();
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(1);

  // A click is a pointer-down that *might* start a drag; it used to commit
  // an undo step on the spot and throw the redo stack away.
  await page.locator("#canvas .canvas-widget").first().click();
  await page.locator("#prop-x").focus();
  await expect(page.locator("#redo")).toBeEnabled();
  await page.locator("#redo").click();
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(2);
});

test("inspects, names, locks and restores an earlier version", async ({ page }) => {
  await acceptAskDialogs(page);
  // The project toolbar lives in a collapsed <details>.
  await openProjectMenu(page);
  await page.locator("#server-projects").selectOption("display.lvgldesign");
  await clickProjectMenuItem(page, "#open-revisions");
  await expect(page.locator("#revisions-dialog")).toBeVisible();

  // Newest first, and the version on disk is marked as such.
  await expect(page.locator("#revisions-list .revision-row")).toHaveCount(2);
  const rows = page.locator("#revisions-list .revision-row");
  await expect(rows.first()).toHaveClass(/selected/);
  await expect(rows.first().locator(".revision-chip.current")).toBeVisible();
  await expect(rows.nth(1).locator(".revision-chip.mcp")).toBeVisible();
  // The current version cannot be restored onto itself.
  await expect(page.locator("#restore-revision")).toBeDisabled();

  // Selecting the older MCP-authored version shows the diff.
  await rows.nth(1).click();
  await expect(page.locator("#revisions-diff .diff-line")).not.toHaveCount(0);
  // The shared renderer pairs an adjacent -/+ run into changed-old/changed-new.
  await expect(page.locator("#revisions-diff .diff-changed-old")).toBeVisible();
  await expect(page.locator("#revisions-diff .diff-changed-new")).toBeVisible();
  await expect(page.locator("#restore-revision")).toBeEnabled();

  // Naming and locking are independent actions.
  await page.locator("#revision-label").fill("vor dem Umbau");
  await page.locator("#save-revision-label").click();
  await expect(rows.nth(1).locator("strong")).toHaveText("vor dem Umbau");
  await expect(rows.nth(1)).not.toHaveClass(/locked/);
  await page.locator("#toggle-revision-lock").click();
  await expect(rows.nth(1)).toHaveClass(/locked/);
  await expect(rows.nth(1).locator(".revision-chip.locked")).toBeVisible();

  // Restoring adds a new entry on top; the displaced version stays put.
  await page.locator("#restore-revision").click();
  await expect(page.locator("#revisions-list .revision-row")).toHaveCount(3);
  await expect(rows.first().locator(".revision-chip.restore")).toBeVisible();
  await expect(rows.first().locator(".revision-chip.current")).toBeVisible();
  await expect(rows.nth(1).locator(".revision-chip.ui")).toBeVisible();
});

test("a feed entry opens the version it refers to", async ({ page }) => {
  await page.getByRole("button", { name: "System" }).click();
  const feedRows = page.locator("#revision-feed .revision-row");
  await expect(feedRows).toHaveCount(2);

  // The older, MCP-authored entry - the dialog must preselect exactly it.
  await feedRows.nth(1).click();

  await expect(page.locator("#revisions-dialog")).toBeVisible();
  const rows = page.locator("#revisions-list .revision-row");
  await expect(rows.nth(1)).toHaveClass(/selected/);
  await expect(rows.nth(1).locator(".revision-chip.mcp")).toBeVisible();
});

test("a change made elsewhere raises a banner that leads to the versions", async ({ page }) => {
  await openStoredProject(page);
  await expect(page.locator("#external-change-banner")).toBeHidden();

  // Someone else - another session or the MCP server - writes the project.
  apiControl.currentRevision = "sha256:ccc";
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

  const banner = page.locator("#external-change-banner");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("display.lvgldesign");

  await page.locator("#external-change-open").click();
  await expect(page.locator("#revisions-dialog")).toBeVisible();
  await expect(banner).toBeHidden();
});

test("opening a project reports what its source config changed", async ({ page }) => {
  apiControl.sourcePlan = sourcePlanWithChanges;
  await openStoredProject(page);

  const dialog = page.locator("#resync-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("display.yaml");
  // The suite runs in the browser default locale, which the app resolves to en.
  await expect(page.locator("#resync-groups")).toContainText("Line 12 · sensor.pump_state");
  // Adding a sensor is free; replacing the layout drops a widget, so only the
  // first group is ticked for the user.
  await expect(page.locator("#resync-groups input[data-group='entities']")).toBeChecked();
  await expect(page.locator("#resync-groups input[data-group='layout']")).not.toBeChecked();
  // What the importer cannot take over is named with the line it sits on.
  await expect(page.locator("#resync-unsupported")).toContainText("Line 31");
  await expect(page.locator("#resync-unsupported")).toContainText("spinbox");
});

test("ticking a destructive group states its cost before anything is applied", async ({ page }) => {
  apiControl.sourcePlan = sourcePlanWithChanges;
  await openStoredProject(page);
  await expect(page.locator("#resync-losses")).toContainText("Nothing");

  await page.locator("#resync-groups input[data-group='layout']").check();
  await expect(page.locator("#resync-losses")).toContainText("label title");
  await expect(page.locator("#resync-losses")).toContainText("show_level");
  expect(apiControl.lastResync).toBeNull();

  await page.locator("#resync-groups input[data-group='layout']").uncheck();
  await page.locator("#resync-apply").click();
  await expect(page.locator("#resync-dialog")).toBeHidden();
  expect(apiControl.lastResync).toEqual({
    groups: ["entities"], expected_revision: "sha256:bbb", lock_previous: false,
  });
});

test("adopting nothing is refused, and an unchanged source says so", async ({ page }) => {
  apiControl.sourcePlan = sourcePlanWithChanges;
  await openStoredProject(page);
  await page.locator("#resync-groups input[data-group='entities']").uncheck();
  await expect(page.locator("#resync-apply")).toBeDisabled();

  await page.locator("#resync-later").click();
  apiControl.sourcePlan = { available: true, changed: false, groups: [] };
  await clickProjectMenuItem(page, "#check-source");
  await expect(page.locator("#toast")).toContainText("unchanged");
  await expect(page.locator("#resync-dialog")).toBeHidden();
});

test("an import is marked in the history and can be taken back", async ({ page }) => {
  apiControl.sourcePlan = sourcePlanWithChanges;
  await openStoredProject(page);
  await page.locator("#resync-lock-previous").check();
  await page.locator("#resync-apply").click();
  await expect(page.locator("#resync-dialog")).toBeHidden();
  expect(apiControl.lastResync.lock_previous).toBe(true);

  await clickProjectMenuItem(page, "#open-revisions");
  const newest = page.locator("#revisions-list .revision-row").first();
  // The version says which configuration moved, and from where to where.
  await expect(newest).toContainText("display.yaml: ccc → ddd");
  await expect(newest).toContainText("Entities");
  // The version it displaced was pinned, so the way back cannot rotate out.
  await expect(page.locator("#revisions-list .revision-row").nth(1)).toContainText("locked");

  await newest.click();
  await expect(page.locator("#undo-import")).toBeVisible();
  await expect(page.locator("#undo-import")).toBeEnabled();
  await acceptAskDialogs(page);
  await page.locator("#undo-import").click();
  // Undoing restores the version the import replaced - id 2, not the import.
  await expect(page.locator("#revisions-list .revision-row").first()).toContainText("Restored");
  await expect(page.locator("#toast")).toContainText("restored");
});

test("an ordinary version offers no undo-import button", async ({ page }) => {
  await openStoredProject(page);
  await clickProjectMenuItem(page, "#open-revisions");
  await page.locator("#revisions-list .revision-row").nth(1).click();
  await expect(page.locator("#undo-import")).toBeHidden();
});

test("a dismissed banner stays dismissed until the next change", async ({ page }) => {
  await openStoredProject(page);
  apiControl.currentRevision = "sha256:ccc";
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator("#external-change-banner")).toBeVisible();

  await page.locator("#external-change-dismiss").click();
  await expect(page.locator("#external-change-banner")).toBeHidden();

  // Polling again on the same revision must not nag.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.waitForTimeout(300);
  await expect(page.locator("#external-change-banner")).toBeHidden();

  // A further change is a new fact and shows again.
  apiControl.currentRevision = "sha256:ddd";
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator("#external-change-banner")).toBeVisible();
});

test("a project deleted elsewhere is reported as deleted", async ({ page }) => {
  await openStoredProject(page);
  apiControl.exists = false;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

  await expect(page.locator("#external-change-banner")).toBeVisible();
  // The suite runs in whichever locale the browser reports, so match both.
  await expect(page.locator("#external-change-message")).toContainText(/deleted|gelöscht/);
});

test("an earlier version can be viewed and compared against the current state", async ({ page }) => {
  await openStoredProject(page);
  await clickProjectMenuItem(page, "#open-revisions");
  const rows = page.locator("#revisions-list .revision-row");
  await rows.nth(1).click();

  await page.locator("#preview-revision").click();

  // The viewer takes over from the dialog and says what is on screen.
  await expect(page.locator("#viewer-dialog")).toBeVisible();
  await expect(page.locator("#revisions-dialog")).toBeHidden();
  const bar = page.locator("#viewer-history-bar");
  await expect(bar).toBeVisible();
  await expect(page.locator("#viewer-history-version")).toHaveClass(/active/);
  await expect(page.locator("#viewer-title")).toContainText("display.lvgldesign");
  await expect(page.locator("#viewer-display")).toContainText("Alt");

  // Flipping to the current state swaps what is rendered, in place.
  await page.locator("#viewer-history-compare").click();
  await expect(page.locator("#viewer-history-compare")).toHaveClass(/active/);
  await expect(page.locator("#viewer-history-version")).not.toHaveClass(/active/);
  await expect(page.locator("#viewer-display")).not.toContainText("Alt");

  // And back to the history, with the same version still selected.
  await page.locator("#viewer-history-back").click();
  await expect(page.locator("#viewer-dialog")).toBeHidden();
  await expect(page.locator("#revisions-dialog")).toBeVisible();
  await expect(rows.nth(1)).toHaveClass(/selected/);
});

test("a deleted project falls back to comparing two of its versions", async ({ page }) => {
  await openStoredProject(page);
  apiControl.exists = false;
  await clickProjectMenuItem(page, "#open-revisions");
  await page.locator("#revisions-list .revision-row").nth(1).click();

  // There is no current state to offer, so only the other version remains.
  const options = page.locator("#revision-compare option");
  await expect(options).toHaveCount(1);
  await expect(options.first()).not.toHaveValue("current");

  await page.locator("#preview-revision").click();
  await expect(page.locator("#viewer-history-bar")).toBeVisible();
  // Still comparable - just against a sibling version rather than "current".
  await expect(page.locator("#viewer-history-compare")).toBeEnabled();
  await expect(page.locator('#viewer-history-compare option[value="current"]')).toHaveCount(0);
});

test("the ordinary live preview never inherits the history bar", async ({ page }) => {
  await openStoredProject(page);
  await clickProjectMenuItem(page, "#open-revisions");
  await page.locator("#revisions-list .revision-row").nth(1).click();
  await page.locator("#preview-revision").click();
  await expect(page.locator("#viewer-history-bar")).toBeVisible();

  await page.locator("#viewer-history-back").click();
  await page.locator("#close-revisions").click();
  await page.locator("#open-viewer").click();

  await expect(page.locator("#viewer-dialog")).toBeVisible();
  await expect(page.locator("#viewer-history-bar")).toBeHidden();
});

test("compares two earlier versions, not only against the current state", async ({ page }) => {
  await openStoredProject(page);
  await clickProjectMenuItem(page, "#open-revisions");
  const rows = page.locator("#revisions-list .revision-row");
  await rows.nth(1).click();

  // Default target is the current state, and the selected version is not
  // offered as a target for itself.
  await expect(page.locator("#revision-compare")).toHaveValue("current");
  await expect(page.locator("#revision-compare option")).toHaveCount(2);
  await expect(page.locator('#revision-compare option[value="1"]')).toHaveCount(0);

  // Pick the other version as the comparison target.
  await page.locator("#revision-compare").selectOption("2");
  await expect.poll(() => apiControl.lastDiff).toEqual({ id: 1, against: "2" });

  // The viewer inherits that choice instead of falling back to "current".
  await page.locator("#preview-revision").click();
  await expect(page.locator("#viewer-history-compare")).toHaveValue("2");
  await page.locator("#viewer-history-compare").click();
  await expect(page.locator("#viewer-history-compare")).toHaveClass(/active/);
  await expect(page.locator("#viewer-display")).toContainText("Alt");
});

test("a target that becomes the selection gives way", async ({ page }) => {
  await openStoredProject(page);
  await clickProjectMenuItem(page, "#open-revisions");
  const rows = page.locator("#revisions-list .revision-row");
  await rows.nth(1).click();
  await page.locator("#revision-compare").selectOption("2");

  // Selecting the version that was the target must not compare it with itself.
  await rows.nth(0).click();
  await expect(page.locator("#revision-compare")).toHaveValue("current");
  await expect(page.locator('#revision-compare option[value="2"]')).toHaveCount(0);
});

test("the comparison target can be changed inside the viewer", async ({ page }) => {
  await openStoredProject(page);
  await clickProjectMenuItem(page, "#open-revisions");
  await page.locator("#revisions-list .revision-row").nth(1).click();
  await page.locator("#preview-revision").click();

  // Inherited from the dialog, and the inspected version is not offered as a
  // target for itself.
  await expect(page.locator("#viewer-history-compare")).toHaveValue("current");
  await expect(page.locator('#viewer-history-compare option[value="1"]')).toHaveCount(0);

  // Choosing a target shows it straight away - no second click needed.
  await page.locator("#viewer-history-compare").selectOption("2");
  await expect(page.locator("#viewer-history-compare")).toHaveClass(/active/);
  await expect(page.locator("#viewer-history-version")).not.toHaveClass(/active/);
  await expect(page.locator("#viewer-display")).toContainText("Alt");

  // And the dialog picks the choice back up on the way out.
  await page.locator("#viewer-history-back").click();
  await expect(page.locator("#revision-compare")).toHaveValue("2");
});

test("the graph lays out every version oldest-first and navigates between them", async ({ page }) => {
  await openStoredProject(page);
  await clickProjectMenuItem(page, "#open-revisions");
  await page.locator("#revisions-list .revision-row").nth(1).click();
  await page.locator("#preview-revision").click();

  const nodes = page.locator("#revision-graph-nodes .revision-node");
  await expect(nodes).toHaveCount(2);
  // Oldest on the left, so the graph reads in the direction time runs.
  await expect(nodes.first()).toHaveAttribute("data-revision-id", "1");
  await expect(nodes.last()).toHaveAttribute("data-revision-id", "2");
  await expect(nodes.first()).toHaveClass(/showing/);
  await expect(page.locator("#viewer-display")).toContainText("Alt 1");

  // Clicking a node moves the inspected version without leaving the viewer.
  await nodes.last().click();
  await expect(nodes.last()).toHaveClass(/showing/);
  await expect(nodes.first()).not.toHaveClass(/showing/);
  await expect(page.locator("#viewer-display")).toContainText("Alt 2");
  // And it becomes the version the bar names, so the target list drops it.
  await expect(page.locator('#viewer-history-compare option[value="2"]')).toHaveCount(0);
});

test("a restore is drawn as an edge back to the version it came from", async ({ page }) => {
  await acceptAskDialogs(page);
  await openStoredProject(page);
  await clickProjectMenuItem(page, "#open-revisions");
  const rows = page.locator("#revisions-list .revision-row");
  await rows.nth(1).click();
  await page.locator("#restore-revision").click();
  await expect(rows).toHaveCount(3);

  // The restored version sits on top and points back at its source.
  await rows.first().click();
  await page.locator("#preview-revision").click();
  await expect(page.locator("#revision-graph-nodes .revision-node")).toHaveCount(3);
  await expect(page.locator("#revision-graph-edges path")).toHaveCount(1);
});

test("discarding unsaved work asks in an app dialog and can be declined", async ({ page }) => {
  await page.getByRole("button", { name: /Label/ }).click();
  await clickProjectMenuItem(page, "#new-project");
  const ask = page.locator("#confirm-dialog");
  await expect(ask).toBeVisible();
  // A destructive question never has its confirm button pre-focused.
  await expect(ask.locator('[data-action="cancel"]')).toBeFocused();
  await expect(ask.locator('[data-action="ok"]')).toHaveText(/Verwerfen|Discard/);
  await ask.locator('[data-action="cancel"]').click();
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(1);
  await clickProjectMenuItem(page, "#new-project");
  await ask.locator('[data-action="ok"]').click();
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(0);
});

test("? opens the shortcut overview", async ({ page }) => {
  await page.locator("#canvas").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Shift+?");
  const overview = page.locator(".shortcuts-dialog");
  await expect(overview).toBeVisible();
  await expect(overview.locator("kbd").first()).toContainText("+Z");
  await page.keyboard.press("Escape");
  await expect(overview).toHaveCount(0);
});

test("escape in the scenario editor keeps unapplied edits unless discarded", async ({ page }) => {
  await page.locator("#open-viewer").click();
  await page.locator("#viewer-scenario-edit").click();
  const area = page.locator("#viewer-scenario-yaml");
  await area.fill(["- name: Nacht", "  actions: []", ""].join(String.fromCharCode(10)));
  await area.press("Escape");
  const ask = page.locator("#confirm-dialog");
  await expect(ask).toBeVisible();
  await ask.locator('[data-action="cancel"]').click();
  await expect(page.locator("#viewer-dialog")).toBeVisible();
  await expect(area).toHaveValue(/Nacht/);
  await area.press("Escape");
  await page.locator('#confirm-dialog [data-action="ok"]').click();
  await expect(page.locator("#viewer-scenario-editor")).toBeHidden();
  await expect(page.locator("#viewer-dialog")).toBeVisible();
});

test("creates a fresh project", async ({ page }) => {
  await page.evaluate((nextProject) => { window.__appState.project = nextProject; }, { ...project, widgets: [{ id: "old", widget_type: "label", children: [], properties: {}, style_tree: {} }] });
  await acceptAskDialogs(page);
  await clickProjectMenuItem(page, "#new-project");
  await expect(page.locator("#canvas .canvas-widget")).toHaveCount(0);
});

test("viewer remains switchable between HTML and complete LVGL WASM", async ({ page }) => {
  await page.evaluate((nextProject) => {
    window.__appState.project = nextProject;
  }, {
    ...project,
    canvas: { width: 320, height: 240 },
    widgets: [
      { id: "title", widget_type: "label", x: 15, y: 15, width: 160, height: 28, properties: { text: "Dual renderer" }, style_tree: {}, children: [] },
      { id: "toggle", widget_type: "switch", x: 20, y: 70, width: 54, height: 28, properties: { state_checked: true }, style_tree: {}, children: [] },
      { id: "action", widget_type: "button", x: 100, y: 70, width: 120, height: 42, properties: { text: "Update" }, style_tree: {}, children: [], events: { on_click: [{ "lvgl.label.update": { id: "title", text: "Native action" } }] } },
    ],
  });
  await page.locator("#open-viewer").click();
  await expect(page.locator("#viewer-dialog")).toBeVisible();
  await expect(page.locator("#viewer-display .viewer-widget")).toHaveCount(3);
  await page.locator("#viewer-renderer").selectOption("wasm");
  await expect(page.locator("#viewer-display canvas.viewer-wasm-canvas")).toBeVisible();
  await expect(page.locator("#viewer-status")).toContainText("LVGL v9.2.2 / WASM");
  const box = await page.locator("#viewer-display canvas").boundingBox();
  await page.mouse.click(box.x + box.width * 160 / 320, box.y + box.height * 91 / 240);
  await page.locator("#viewer-renderer").selectOption("html");
  await expect(page.locator("#viewer-display .viewer-widget")).toHaveCount(3);
  await expect(page.locator('[data-widget-id="title"] .viewer-widget-text')).toHaveText("Native action");
});
