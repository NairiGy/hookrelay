import { expect, test } from "@playwright/test";

const rows = "[data-testid=run-row]";

test("observes happy, duplicate, retry and rejection with run-specific paths", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Happy Path", exact: true }).click();
  await expect(page.getByTestId("packet").first()).toBeVisible();
  await expect(page.locator(rows).filter({ hasText: "Delivered" })).toHaveCount(
    1,
  );
  await page.locator(rows).first().focus();
  await expect(page.locator("[data-edge=receipt]")).toHaveAttribute(
    "data-highlighted",
    "true",
  );
  await expect(page.locator("[data-edge=reject]")).toHaveAttribute(
    "data-highlighted",
    "false",
  );
  await page.getByRole("button", { name: "Duplicate Event" }).click();
  await expect(
    page.locator(rows).filter({ hasText: "Deduplicated" }),
  ).toHaveCount(1);
  await expect(page.getByTestId("orders")).toHaveText("2");
  await page.getByRole("button", { name: "Timeout + Retry" }).click();
  await expect(
    page.locator(rows).filter({ hasText: "Timeout + Retry" }),
  ).toContainText("Deduplicated", { timeout: 13000 });
  await page.locator(rows).filter({ hasText: "Timeout + Retry" }).hover();
  await expect(page.locator("[data-edge=retry]")).toHaveAttribute(
    "data-highlighted",
    "true",
  );
  await expect(page.locator("[data-edge=reject]")).toHaveAttribute(
    "data-highlighted",
    "false",
  );
  await page.getByRole("button", { name: "Invalid HMAC" }).click();
  await expect(
    page.locator(rows).filter({ hasText: "Invalid HMAC" }),
  ).toContainText("Failed");
  await page.locator(rows).filter({ hasText: "Invalid HMAC" }).click();
  await expect(page.locator("[data-edge=reject]")).toHaveAttribute(
    "data-highlighted",
    "true",
  );
  await expect(page.locator("[data-edge=receipt]")).toHaveAttribute(
    "data-highlighted",
    "false",
  );
  await expect(page.getByTestId("attempt")).toContainText("401");
  await expect(page.getByTestId("orders")).toHaveText("3");
});

test("burst shows five concurrent packets and real waiting while the stream is paused", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Pause stream" }).click();
  const waiting = page.waitForResponse(async (response) => {
    if (!response.url().endsWith("/api/deliveries") || !response.ok())
      return false;
    const body = (await response.json()) as { queue?: { waiting: number } };
    return (body.queue?.waiting ?? 0) > 0;
  });
  await page.getByRole("button", { name: "Burst (5×)" }).click();
  const observed = (await (await waiting).json()) as {
    queue: { waiting: number; runIds: string[] };
  };
  expect(observed.queue.waiting).toBe(observed.queue.runIds.length);
  await expect(
    page
      .getByTestId("packet")
      .filter({ has: page.locator("circle[data-kind=orb]") }),
  ).toHaveCount(5);
  await expect(page.getByTestId("queue")).toHaveText(/Queue: [1-5]/);
  await expect(page.locator(rows)).toHaveCount(0);
  await expect(page.getByTestId("buffer")).toHaveText("5 buffered");
  await expect(page.getByTestId("queue")).toHaveText("Queue: 0");
  await page.getByRole("button", { name: "Resume stream" }).click();
  await expect(page.locator(rows)).toHaveCount(5);
  await expect
    .poll(() =>
      page
        .locator(rows)
        .evaluateAll(
          (els) =>
            new Set(els.map((el) => el.getAttribute("data-run-id"))).size,
        ),
    )
    .toBe(5);
  await expect(page.getByTestId("orders")).toHaveText("5");
});

test("lost acknowledgment separates original replay from a new event", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Simulate lost acknowledgment" })
    .click();
  const original = page.locator(rows).first();
  await expect(original).toContainText("Failed", { timeout: 16000 });
  const event = await original.getAttribute("data-event");
  const orderId = await page.getByTestId("selected-order").textContent();
  expect(orderId).toBeTruthy();
  await page
    .getByRole("button", { name: "Replay Original", exact: true })
    .click();
  const duplicate = page.locator(rows).filter({ hasText: "Deduplicated" });
  await expect(duplicate).toHaveAttribute("data-event", event ?? "");
  await expect(page.getByTestId("orders")).toHaveText("1");
  await expect(page.getByTestId("selected-order")).toHaveText(orderId ?? "");
  await expect(page.locator("[data-edge=duplicate]")).toHaveAttribute(
    "data-highlighted",
    "true",
  );
  await page.getByRole("button", { name: "Replay as New Event" }).click();
  const healthy = page.locator(rows).filter({ hasText: "Happy Path" });
  await expect(healthy).toContainText("Delivered");
  await expect(healthy).not.toHaveAttribute("data-event", event ?? "");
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
      for (const [label, final] of [
        ["Happy Path", "Delivered"],
        ["Duplicate Event", "Delivered"],
        ["Timeout + Retry", "Deduplicated"],
        ["Invalid HMAC", "Failed"],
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
        await row.focus();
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
        expect(Math.max(...gaps)).toBeLessThan(1);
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
  await page.getByRole("button", { name: "Happy Path", exact: true }).click();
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
