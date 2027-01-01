import { test, expect } from "@playwright/test";
import { sign } from "../src/server/policy";

test("scenario buttons recover as event slots refill", async ({ page }) => {
  await page.clock.install();
  await page.route("**/api/stream", (route) => route.abort());
  await page.route("**/api/deliveries", (route) =>
    route.fulfill({
      json: {
        deliveries: [],
        summary: { attempts: 0, duplicates: 0 },
        orders: [],
        queue: null,
        eventSlots: { slots: 0, nextRefillInMs: 2000 },
      },
    }),
  );
  await page.goto("/");

  const cooldown = page.getByText("Cooling down — slots refilling...");
  const happyPath = page.getByRole("button", { name: "Successful Delivery" });
  const burst = page.getByRole("button", { name: "Burst (5×)" });
  await expect(cooldown).toBeVisible();
  await expect(happyPath).toBeDisabled();
  await expect(burst).toBeDisabled();

  await page.clock.runFor(2000);
  await expect(happyPath).toBeEnabled();
  await expect(cooldown).toBeHidden();
  await expect(burst).toBeDisabled();
});

test("lost acknowledgment and manual replay leave two attempts and one actual order", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto("/");
  const simulate = page.getByRole("button", {
    name: "Lost Response",
  });
  await expect(page.getByText("Session totals", { exact: true })).toBeVisible();
  await expect(simulate).toBeInViewport();
  await simulate.click();
  const failed = page.getByTestId("run-row").filter({ hasText: "Failed" });
  await expect(failed).toBeVisible({
    timeout: 18000,
  });
  await expect(page.locator(".result")).toContainText("Timed out");
  await expect(page.locator(".result")).toContainText("Order created");
  await expect(page.getByTestId("duplicates")).toHaveText("0");
  await expect(
    page.locator('[data-node="worker"] .flow-outcome-label'),
  ).toHaveText("Sender timed out");
  await expect(failed).toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByTestId("attempt").getByText("Timeout", { exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("orders")).toHaveText("1");
  const orderId = await page.getByTestId("selected-order").textContent();
  expect(orderId).toMatch(/^[a-f0-9-]{36}$/u);
  await expect(page.locator(".guide code")).toHaveText(
    orderId?.slice(0, 8) ?? "",
  );
  const replayAction = page.locator(".overview").getByRole("button", {
    name: "Retry Same Event",
    exact: true,
  });
  await expect(replayAction).toBeInViewport();
  await replayAction.click();
  const replay = page
    .getByTestId("run-row")
    .filter({ hasText: "Deduplicated" });
  await expect(replay).toBeVisible({
    timeout: 12000,
  });
  await expect(replay).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/Duplicate prevented/)).toBeVisible();
  await expect(page.locator(".guide code")).toHaveText(
    orderId?.slice(0, 8) ?? "",
  );
  await expect(page.getByTestId("selected-order")).toHaveText(orderId ?? "");
  await expect(page.getByTestId("attempts-total")).toHaveText("2");
  await expect(page.getByTestId("duplicates")).toHaveText("1");
  await expect(page.getByTestId("run-row")).toHaveCount(2);
  await expect(page.getByTestId("attempt")).toHaveCount(1);
  await expect(page.getByTestId("orders")).toHaveText("1");
});

test("a fresh SSE connection loads a completed delivery and rejects invalid authentication", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("Live updates", { exact: true })).toBeVisible();
  await page.goto("about:blank");
  const event = {
    type: "order.created",
    order: { sku: "SSE-EXAMPLE", quantity: 1 },
  };
  const submission = await page.request.post("/api/events", {
    headers: { "idempotency-key": "while-disconnected" },
    data: event,
  });
  expect(submission.status()).toBe(202);
  const accepted = (await submission.json()) as { eventId: string };
  await expect
    .poll(async () => {
      const snapshot = (await (
        await page.request.get("/api/deliveries")
      ).json()) as { deliveries: { status: string }[] };
      return snapshot.deliveries[0]?.status;
    })
    .toBe("delivered");
  await page.goto("/");
  await expect(
    page.getByTestId("run-row").filter({ hasText: "Delivered" }),
  ).toBeVisible();
  await expect(page.getByTestId("orders")).toHaveText("1");
  const stale = sign(
    process.env.WEBHOOK_SECRET ?? "replace-this-with-a-long-random-secret",
    accepted.eventId,
    Math.floor(Date.now() / 1000) - 301,
    JSON.stringify(event),
  );
  const rejection = await page.request.post("/api/sink", {
    headers: Object.fromEntries(stale),
    data: JSON.stringify(event),
  });
  expect(rejection.status()).toBe(401);
  stale.set("x-webhook-timestamp", String(Math.floor(Date.now() / 1000)));
  const mismatch = await page.request.post("/api/sink", {
    headers: Object.fromEntries(stale),
    data: JSON.stringify(event),
  });
  expect(mismatch.status()).toBe(401);
});

test("burst shows its own progress and results until a run is selected", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Duplicate Delivery" }).click();
  await expect(
    page.getByText("Duplicate prevented", { exact: true }),
  ).toBeVisible();
  const previous = page
    .getByTestId("run-row")
    .filter({ hasText: "Deduplicated" });
  await expect(previous).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Burst (5×)" }).click();
  const batch = page.getByTestId("batch");
  await expect(batch).toContainText("Burst in progress");
  await expect(
    page.locator('[data-testid="run-row"][aria-pressed="true"]'),
  ).toHaveCount(0);
  await expect(
    page.getByText("Duplicate prevented", { exact: true }),
  ).toBeHidden();
  await expect(batch).toContainText("Burst completed", { timeout: 20000 });
  await expect(batch).toContainText("5 of 5 events");
  await expect(batch).toContainText("7 attempts");
  await expect(batch).toContainText("5 orders");
  await expect(batch).toContainText("2 duplicates prevented");
  await expect(page.getByTestId("attempts-total")).toHaveText("9");
  await expect(page.getByTestId("orders")).toHaveText("6");
  await expect(page.getByTestId("duplicates")).toHaveText("3");

  const run = page
    .getByTestId("run-row")
    .filter({ hasText: "Successful Delivery" })
    .first();
  await run.click();
  await expect(run).toHaveAttribute("aria-pressed", "true");
  await expect(batch).toBeHidden();
  await expect(page.locator(".result")).toContainText("Selected");
});

test("returning to a visible tab refreshes the snapshot while SSE stays open", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("Live updates", { exact: true })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const request = page.waitForRequest(
    (candidate) =>
      new URL(candidate.url()).pathname === "/api/deliveries" &&
      candidate.method() === "GET",
  );
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await request;
  await expect(page.getByText("Live updates", { exact: true })).toBeVisible();
});
