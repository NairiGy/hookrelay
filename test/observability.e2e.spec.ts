import { expect, test } from "@playwright/test";

const rows = "[data-testid=run-row]";

test("observes happy, duplicate, retry and rejection with run-specific paths", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Successful Delivery", exact: true })
    .click();
  await expect(page.getByTestId("packet").first()).toBeVisible();
  const happy = page.locator(rows).filter({ hasText: "Successful Delivery" });
  const selectedEvent = page.getByTestId("selected-event");
  const selectedTrace = page.locator("[data-selected-trace]");
  const outcomeLabel = selectedTrace.locator(
    '[data-outcome-node="true"] .flow-outcome-label',
  );
  await expect(
    selectedTrace.getByText("POST /api/events", { exact: true }),
  ).toBeVisible();
  await expect(
    selectedTrace
      .locator("[data-node=postgres]")
      .getByText("UNIQUE(event_id)", { exact: true }),
  ).toBeVisible();
  await expect(selectedTrace.getByText(/^SSE refresh$/i)).toBeVisible();
  await expect(happy).toContainText("Delivered");
  await expect(happy).toHaveAttribute("aria-pressed", "true");
  const happyEvent = (await happy.getAttribute("data-event")) ?? "";
  expect(happyEvent).toBeTruthy();
  await expect(selectedEvent).toHaveText(happyEvent);
  const receipt = page.locator("[data-edge=receipt]");
  const submit = page.locator("[data-edge=submit]");
  await expect(receipt).toHaveAttribute("data-highlighted", "true");
  await expect(receipt).toHaveAttribute("data-focus", "outcome");
  await expect(submit).toHaveAttribute("data-highlighted", "true");
  await expect(page.locator("[data-edge=submit][data-focus]")).toHaveCount(0);
  await expect(outcomeLabel).toHaveText("Order written");
  await expect(page.locator("[data-edge=reject]")).toHaveAttribute(
    "data-highlighted",
    "false",
  );
  await page.getByRole("button", { name: "Duplicate Delivery" }).click();
  await expect(
    page.locator(rows).filter({ hasText: "Deduplicated" }),
  ).toHaveCount(1);
  await expect(page.getByTestId("orders")).toHaveText("2");
  const duplicate = page.locator(rows).filter({ hasText: "Deduplicated" });
  await expect(duplicate).toHaveAttribute("aria-pressed", "true");
  await expect(selectedEvent).toHaveText(
    (await duplicate.getAttribute("data-event")) ?? "",
  );
  await happy.press("Enter");
  await expect(selectedEvent).toHaveText(happyEvent);
  await page.getByRole("button", { name: "Timeout + Retry" }).click();
  const retry = page.locator(rows).filter({ hasText: "Timeout + Retry" });
  await expect(retry).toContainText("Deduplicated", { timeout: 13000 });
  const retryEvent = (await retry.getAttribute("data-event")) ?? "";
  expect(retryEvent).toBeTruthy();
  await expect(selectedEvent).toHaveText(retryEvent);
  await happy.hover();
  await expect(selectedEvent).toHaveText(retryEvent);
  await happy.focus();
  await expect(selectedEvent).toHaveText(retryEvent);
  await happy.press("Enter");
  await expect(selectedEvent).toHaveText(happyEvent);
  const happyTrace =
    (await selectedTrace.getAttribute("data-selected-trace")) ?? "";
  expect(happyTrace).toBeTruthy();
  await retry.hover();
  await expect(selectedEvent).toHaveText(happyEvent);
  await expect(selectedTrace).toHaveAttribute(
    "data-selected-trace",
    happyTrace,
  );
  await retry.focus();
  await expect(selectedEvent).toHaveText(happyEvent);
  await expect(selectedTrace).toHaveAttribute(
    "data-selected-trace",
    happyTrace,
  );
  await retry.click();
  await expect(selectedEvent).toHaveText(retryEvent);
  await expect(selectedTrace).not.toHaveAttribute(
    "data-selected-trace",
    happyTrace,
  );
  await expect(page.locator("[data-edge=retry]")).toHaveAttribute(
    "data-highlighted",
    "true",
  );
  await expect(page.locator("[data-edge=retry]")).toHaveAttribute(
    "data-focus",
    "retry",
  );
  await expect(page.locator("[data-edge=duplicate]")).toHaveAttribute(
    "data-focus",
    "outcome",
  );
  await expect(outcomeLabel).toHaveText("Retried · Order reused");
  await expect(page.locator("[data-edge=reject]")).toHaveAttribute(
    "data-highlighted",
    "false",
  );
  const filter = page.getByRole("combobox", { name: "Filter runs" });
  await filter.selectOption("failed");
  await expect(retry).toHaveCount(0);
  await expect(selectedEvent).toHaveText(retryEvent);
  await expect(page.locator("[data-edge=retry]")).toHaveAttribute(
    "data-highlighted",
    "true",
  );
  await filter.selectOption("all");
  await expect(retry).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Invalid Signature" }).click();
  await expect(
    page.locator(rows).filter({ hasText: "Invalid Signature" }),
  ).toContainText("Failed");
  await expect(
    page.locator(rows).filter({ hasText: "Invalid Signature" }),
  ).toHaveAttribute("aria-pressed", "true");
  const reject = page.locator("[data-edge=reject]");
  await expect(reject).toHaveAttribute("data-highlighted", "true");
  await expect(reject).toHaveAttribute("data-focus", "outcome");
  await expect(outcomeLabel).toHaveText("401 · Signature rejected");
  await expect(reject).toHaveAttribute("data-from", "receiver");
  await expect(reject).toHaveAttribute("data-to", "worker");
  await expect(selectedTrace).toHaveAttribute(
    "data-selected-trace",
    /\breject,(?:[^,]+,)*workerNotify\b/,
  );
  await expect(page.locator("[data-edge=receipt]")).toHaveAttribute(
    "data-highlighted",
    "false",
  );
  await expect(page.locator("[data-edge=duplicate]")).toHaveAttribute(
    "data-highlighted",
    "false",
  );
  await expect(page.getByTestId("attempt")).toContainText("401");
  await expect(page.getByTestId("orders")).toHaveText("3");
});

test("mixed burst shows five concurrent packets, queued work, and live delivery runs", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Delivery Runs" }),
  ).toBeVisible();
  const queue = page.locator('[data-node="redis"]').getByTestId("queue");
  await expect(page.getByTestId("queue")).toHaveCount(1);
  const admission = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/events") &&
      response.request().method() === "POST",
  );
  const waiting = page.waitForResponse(async (response) => {
    if (!response.url().endsWith("/api/deliveries") || !response.ok())
      return false;
    const body = (await response.json()) as { queue?: { waiting: number } };
    return (body.queue?.waiting ?? 0) > 0;
  });
  await page.getByRole("button", { name: "Burst (5×)" }).click();
  const accepted = await admission;
  expect(accepted.status()).toBe(202);
  const { deliveries } = (await accepted.json()) as {
    deliveries: { eventId: string; runId: string }[];
  };
  expect(deliveries).toHaveLength(5);
  const eventIds = new Set(deliveries.map(({ eventId }) => eventId));
  expect(eventIds.size).toBe(5);
  const observed = (await (await waiting).json()) as {
    queue: { waiting: number; runIds: string[] };
  };
  expect(observed.queue.waiting).toBe(observed.queue.runIds.length);
  const orbs = page
    .getByTestId("packet")
    .and(
      page.locator(
        deliveries
          .map(({ runId }) => '[data-run-id="' + runId + '"]')
          .join(","),
      ),
    )
    .filter({ has: page.locator("circle[data-kind=orb]") });
  await expect(orbs).toHaveCount(5);
  await expect(queue).toHaveText(/Queue: [1-5]/);
  await expect
    .poll(
      () =>
        orbs.evaluateAll((packets) => {
          const positions = packets.flatMap((packet) => {
            const position = packet.getAttribute("transform");
            const style = getComputedStyle(packet);
            return position?.startsWith("translate(") &&
              style.visibility === "visible" &&
              style.display !== "none"
              ? [position]
              : [];
          });
          return {
            visible: positions.length,
            distinct: new Set(positions).size,
          };
        }),
      { intervals: [50] },
    )
    .toEqual({ visible: 5, distinct: 5 });
  const history = page.locator(rows);
  const happy = history.filter({ hasText: "Successful Delivery" });
  const duplicate = history.filter({ hasText: "Duplicate Delivery" });
  const retry = history.filter({ hasText: "Timeout + Retry" });
  await expect(retry).toContainText("Deduplicated", { timeout: 16000 });
  await expect(retry).toContainText("2 attempts");
  await expect(history).toHaveCount(6);
  await expect(happy.filter({ hasText: "Delivered" })).toHaveCount(3);
  await expect(duplicate).toHaveCount(2);
  await expect(duplicate.filter({ hasText: "Delivered" })).toHaveCount(1);
  await expect(duplicate.filter({ hasText: "Deduplicated" })).toHaveCount(1);
  const runAttributes = await history.evaluateAll((elements) =>
    elements.map((row) => ({
      eventId: row.getAttribute("data-event"),
      runId: row.getAttribute("data-run-id"),
    })),
  );
  expect(new Set(runAttributes.map(({ eventId }) => eventId))).toEqual(
    eventIds,
  );
  expect(new Set(runAttributes.map(({ runId }) => runId)).size).toBe(6);
  await expect(page.getByTestId("orders")).toHaveText("5");
  await expect(queue).toHaveText("Queue: 0");
});

test("lost acknowledgment separates original replay from a new event", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Lost Response" }).click();
  const original = page.locator(rows).first();
  await expect(original).toContainText("Failed", { timeout: 16000 });
  await expect(original).toHaveAttribute("aria-pressed", "true");
  const event = await original.getAttribute("data-event");
  const orderId = await page.getByTestId("selected-order").textContent();
  expect(orderId).toBeTruthy();
  await page
    .locator("#inspector")
    .getByRole("button", { name: "Retry Same Event", exact: true })
    .click();
  const duplicate = page.locator(rows).filter({ hasText: "Deduplicated" });
  await expect(duplicate).toHaveAttribute("data-event", event ?? "");
  await expect(duplicate).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("orders")).toHaveText("1");
  await expect(page.getByTestId("selected-order")).toHaveText(orderId ?? "");
  const lookup = page.locator("[data-edge=duplicate]");
  const lookupReturn = page.locator("[data-edge=duplicateReturn]");
  await expect(lookup).toHaveAttribute("data-highlighted", "true");
  await expect(lookup).toHaveAttribute("data-focus", "outcome");
  await expect(lookupReturn).toHaveAttribute("data-focus", "outcome");
  await expect(
    page.locator('[data-outcome-node="true"] .flow-outcome-label'),
  ).toHaveText("Existing order reused");
  await expect(lookup).toHaveAttribute("data-from", "receiver");
  await expect(lookup).toHaveAttribute("data-to", "postgres");
  await expect(lookupReturn).toHaveAttribute("data-from", "postgres");
  await expect(lookupReturn).toHaveAttribute("data-to", "receiver");
  await expect(page.locator("[data-selected-trace]")).toHaveAttribute(
    "data-selected-trace",
    /\bduplicate,duplicateReturn,(?:[^,]+,)*receiverNotify,(?:[^,]+,)*notifyRedis\b/,
  );
  await page.getByRole("button", { name: "Send as New Event" }).click();
  const healthy = page.locator(rows).filter({ hasText: "Successful Delivery" });
  await expect(healthy).toContainText("Delivered");
  await expect(healthy).not.toHaveAttribute("data-event", event ?? "");
  await expect(healthy).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("orders")).toHaveText("2");
  await expect(page.getByTestId("selected-order")).not.toHaveText(
    orderId ?? "",
  );
});

for (const width of [1440, 390]) {
  test(
    "observed routes stay connected during packet animation at " + width + "px",
    async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      const returnWire = page.locator("[data-edge=persistAck]");
      const enqueueSpine = page.locator("[data-edge=apiQueue]");
      await expect(returnWire).toHaveAttribute("data-kind", "external");
      await expect(enqueueSpine).toHaveAttribute("data-kind", "internal");
      for (const wire of [returnWire, enqueueSpine]) {
        await expect(wire).not.toHaveCSS("stroke", "none");
      }
      await expect(page.locator("[data-edge=notifyRedis]")).toHaveCSS(
        "stroke-dasharray",
        /^\d/,
      );
      await expect(page.locator(".flow-wire[data-handoff]")).toHaveCount(0);
      for (const [label, final] of [
        ["Successful Delivery", "Delivered"],
        ["Duplicate Delivery", "Delivered"],
        ["Timeout + Retry", "Deduplicated"],
        ["Invalid Signature", "Failed"],
      ]) {
        if (!label || !final) throw new Error("Missing test scenario");
        const admission = page.waitForResponse(
          (response) =>
            response.url().endsWith("/api/events") &&
            response.request().method() === "POST",
        );
        await page.getByRole("button", { name: label, exact: true }).click();
        const { runId } = (await (await admission).json()) as { runId: string };
        const packet = page
          .getByTestId("packet")
          .and(page.locator('[data-run-id="' + runId + '"]'));
        await expect(packet).toBeVisible();
        const frames = await packet.evaluate(async (node) => {
          const samples = [];
          for (let i = 0; i < 10; i++) {
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => resolve()),
            );
            samples.push({
              distance: Number(node.getAttribute("data-progress")),
              visible:
                node.isConnected &&
                getComputedStyle(node).visibility === "visible",
            });
          }
          return samples;
        });
        expect(frames.every(({ visible }) => visible)).toBe(true);
        expect(
          frames.every(
            ({ distance }, index) =>
              !index || distance >= (frames[index - 1]?.distance ?? 0),
          ),
        ).toBe(true);
        expect(frames.at(-1)?.distance).toBeGreaterThan(
          frames[0]?.distance ?? 0,
        );
        const row = page
          .getByTestId("run-row")
          .and(page.locator('[data-run-id="' + runId + '"]'));
        await expect(row).toContainText(final, { timeout: 14000 });
        await row.click();
        const gaps = await page
          .locator("[data-selected-trace]")
          .evaluate((node) => {
            const edges = (
              node.getAttribute("data-selected-trace") ?? ""
            ).split(",");
            const geometry = edges.map(
              (edge) =>
                document.getElementById(
                  "architecture-edge-" + edge,
                ) as unknown as SVGPathElement,
            );
            return geometry.slice(1).map((current, index) => {
              const previous = geometry[index];
              if (!previous) throw new Error("Missing path connector");
              const end = previous.getPointAtLength(previous.getTotalLength());
              const start = current.getPointAtLength(0);
              return Math.hypot(end.x - start.x, end.y - start.y);
            });
          });
        expect(gaps.length).toBeGreaterThan(3);
        expect(Math.max(...gaps)).toBeLessThan(0.001);
      }
    },
  );
}

test("narrow reduced-motion mode keeps the diagram navigable without packets", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page
    .getByRole("button", { name: "Successful Delivery", exact: true })
    .click();
  await expect(page.locator(rows)).toHaveCount(1);
  await expect(page.getByTestId("packet")).toHaveCount(0);
  const region = page.getByRole("region", { name: "Architecture diagram" });
  await expect(region).toBeVisible();
  expect(await region.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
    true,
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
