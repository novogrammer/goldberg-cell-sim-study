import { chromium } from "@playwright/test";

const seed = 0.5;
const steps = 3;
const browser = await chromium.launch({
  args: process.platform === "darwin" ? ["--use-angle=metal"] : []
});

try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 2
  });
  page.on("pageerror", error => console.error(error));
  // Three.js uses performance.now() for water reflections and vegetation sway.
  await page.addInitScript(() => { performance.now = () => 0; });
  await page.goto("http://localhost:5173/");
  await page.getByRole("button", { name: "Pause" }).click();

  // Wait for a rendered planet, even on a cold GPU startup.
  await page.waitForFunction(() => {
    const canvas = document.querySelector(".viewport canvas");
    const context = new OffscreenCanvas(1, 1).getContext("2d");
    context.drawImage(canvas, canvas.width / 2, canvas.height / 2, 1, 1, 0, 0, 1, 1);
    return context.getImageData(0, 0, 1, 1).data[1] > 40;
  });

  await page.addStyleTag({ content: `
    .app-shell { background: #06131f; }
    .app-shell > :not(.viewport, .brand) { display: none !important; }
    /* Shift the planet center 263px right while keeping stars behind the title. */
    .viewport { right: -526px; }
    .brand {
      top: 49%; left: 77px; transform: translateY(-50%);
      flex-direction: column; align-items: flex-start; gap: 28px; text-shadow: none;
    }
    .brand img { width: 84px; height: 84px; margin-left: -3px; }
    .brand h1 { font-size: 90px; font-weight: 700; letter-spacing: -.056em; line-height: 1.08; }
    .brand span {
      display: block; font-size: 66px; font-weight: 550;
      letter-spacing: -.049em; color: var(--accent);
    }
  ` });
  await page.evaluate(async ({ seed, steps }) => {
    // Randomize reads Math.random() * 1000 once for the simulation seed.
    const random = Math.random;
    try {
      Math.random = () => seed / 1000;
      document.querySelector('[data-action="randomize"]').click();
    } finally {
      Math.random = random;
    }
    const step = document.querySelector('[data-action="step"]');
    for (let i = 0; i < steps; i++) step.click();
    window.__goldbergTestState.zoomCameraByDelta(-135);
    window.__goldbergTestState.rotateCameraByPixels(72, 22);

    const title = document.querySelector(".brand h1");
    const [name, ...subtitle] = title.textContent.split(" ");
    const line = document.createElement("span");
    line.textContent = subtitle.join(" ");
    title.replaceChildren(name, line);
    await document.querySelector(".brand img").decode();
    await document.fonts.ready;
    performance.now = () => 1700;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, { seed, steps });

  await page.screenshot({ path: "public/ogp.png", scale: "css" });
} finally {
  await browser.close();
}
