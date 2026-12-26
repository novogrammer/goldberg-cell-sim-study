import { expect, test, type Locator, type Page } from '@playwright/test';

async function getCanvasCenter(page: Page) {
  const box = await page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) {
      return null;
    }

    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height
    };
  });
  if (!box) {
    throw new Error('Canvas bounding box was not available.');
  }

  return {
    centerX: box.x + box.width / 2,
    centerY: box.y + box.height / 2,
    box,
  };
}

async function getCameraPosition(page: Page) {
  return page.evaluate(() => window.__goldbergTestState?.getCameraPosition() ?? null);
}

async function clickControl(control: Locator) {
  await control.dispatchEvent('click');
}

async function dragAcrossCanvas(
  page: Page,
  start: { x: number; y: number },
  end: { x: number; y: number },
  steps: number
) {
  await page.evaluate(
    ({ start, end, steps }) => {
      const canvas = document.querySelector('canvas');
      if (!(canvas instanceof HTMLCanvasElement)) {
        throw new Error('Canvas element was not available.');
      }

      const dispatchPointer = (
        target: EventTarget,
        type: string,
        clientX: number,
        clientY: number,
        buttons: number
      ) => {
        target.dispatchEvent(new PointerEvent(type, {
          bubbles: true,
          button: 0,
          buttons,
          clientX,
          clientY,
          pointerId: 1,
          pointerType: 'mouse'
        }));
      };

      dispatchPointer(canvas, 'pointermove', start.x, start.y, 0);
      dispatchPointer(canvas, 'pointerdown', start.x, start.y, 1);

      for (let step = 1; step <= steps; step += 1) {
        const progress = step / steps;
        const x = start.x + (end.x - start.x) * progress;
        const y = start.y + (end.y - start.y) * progress;
        dispatchPointer(canvas, 'pointermove', x, y, 1);
      }

      dispatchPointer(canvas, 'pointerup', end.x, end.y, 0);
      dispatchPointer(window, 'pointerup', end.x, end.y, 0);
    },
    { start, end, steps }
  );
}

function getVectorLength(position: [number, number, number]) {
  return Math.sqrt(position[0] ** 2 + position[1] ** 2 + position[2] ** 2);
}

test('Goldberg シミュレーション画面が表示される', async ({ page }) => {
  await page.goto('/');

  await expect(
    page.getByRole('heading', { name: 'Goldberg Cell Simulation' })
  ).toBeVisible();
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Auto Rotate' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Brush' })).toBeHidden();
  await expect(page.locator('[data-stat="frequency"]')).toBeHidden();
  await clickControl(page.getByRole('button', { name: 'Controls & mesh' }));
  await expect(page.locator('[data-stat="frequency"]')).toBeVisible();
  await expect(page.locator('[data-stat="frequency"]')).toHaveText('10');
});

test('閲覧モードではドラッグしてカメラを回転できる', async ({ page }) => {
  await page.goto('/');

  await page.waitForFunction(() => !!window.__goldbergTestState);
  const before = await getCameraPosition(page);
  if (!before) {
    throw new Error('Camera position hook was not available.');
  }

  await page.evaluate(() => {
    window.__goldbergTestState?.rotateCameraByPixels(140, 30);
  });
  await page.waitForTimeout(150);

  const after = await getCameraPosition(page);
  if (!after) {
    throw new Error('Camera position hook was not available after dragging.');
  }

  expect(after).not.toEqual(before);
});

test('閲覧モードで下方向にドラッグするとカメラは上方向へ回る', async ({ page }) => {
  await page.goto('/');

  await page.waitForFunction(() => !!window.__goldbergTestState);
  const before = await getCameraPosition(page);
  if (!before) {
    throw new Error('Camera position hook was not available.');
  }

  await page.evaluate(() => {
    window.__goldbergTestState?.rotateCameraByPixels(0, 120);
  });
  await page.waitForTimeout(150);

  const after = await getCameraPosition(page);
  if (!after) {
    throw new Error('Camera position hook was not available after vertical dragging.');
  }

  expect(after[1]).toBeGreaterThan(before[1]);
});

test('閲覧モードではホイールでズームできる', async ({ page }) => {
  await page.goto('/');

  await page.waitForFunction(() => !!window.__goldbergTestState);
  const before = await getCameraPosition(page);
  if (!before) {
    throw new Error('Camera position hook was not available.');
  }

  await page.evaluate(() => {
    window.__goldbergTestState?.zoomCameraByDelta(320);
  });
  await page.waitForTimeout(150);

  const after = await getCameraPosition(page);
  if (!after) {
    throw new Error('Camera position hook was not available after zooming.');
  }

  expect(getVectorLength(after)).toBeGreaterThan(getVectorLength(before));
});

test('ペイントモード中のドラッグではカメラが回転しない', async ({ page }) => {
  await page.goto('/');
  await clickControl(page.getByRole('button', { name: 'Paint' }));

  const { box } = await getCanvasCenter(page);
  const target = { x: box.x + box.width * 0.45, y: box.y + box.height * 0.45 };
  const before = await getCameraPosition(page);
  if (!before) {
    throw new Error('Camera position hook was not available.');
  }

  await dragAcrossCanvas(
    page,
    { x: target.x, y: target.y },
    { x: target.x + 160, y: target.y },
    20
  );

  const after = await getCameraPosition(page);
  if (!after) {
    throw new Error('Camera position hook was not available after dragging.');
  }

  expect(after).toEqual(before);
});

test('Paint と View を切り替えても再生状態と速度を維持する', async ({ page }) => {
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const speed = page.getByRole('slider', { name: 'Steps per second' });
  await clickControl(button('Paint'));
  await expect(button('Pause')).toBeEnabled();
  await expect(speed).toBeEnabled();
  await speed.press('End');
  await expect(page.locator('[data-stat="speed"]')).toHaveText('24');
  await clickControl(button('Pause'));
  await clickControl(button('Step'));
  await expect(button('Play')).toBeEnabled();
  await clickControl(button('View'));
  await expect(button('Play')).toBeEnabled();
  await clickControl(button('Paint'));
  await clickControl(button('Play'));
  await clickControl(button('View'));
  await expect(button('Pause')).toBeEnabled();
  await expect(speed).toHaveValue('24');
});

test('Raise と Lower は同じセルの標高をストロークごとに 0.05 ずつ変える', async ({ page }) => {
  await page.goto('/');
  await clickControl(page.getByRole('button', { name: 'Paint' }));
  await clickControl(page.getByRole('button', { name: 'Pause' }));
  const point = await page.evaluate(() => window.__goldbergTestState?.getInteractiveCanvasPoint());
  if (!point) throw new Error('No cell available for painting.');

  const raise = page.getByRole('button', { name: 'Raise' });
  const lower = page.getByRole('button', { name: 'Lower' });
  await expect(raise).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(p => window.__goldbergTestState?.paintStroke([p]), point);
  const elevation = page.locator('[data-stat="elevation"]');
  const raised = Number(await elevation.textContent());
  const vegetation = await page.locator('[data-stat="vegetation"]').textContent();
  await clickControl(lower);
  await page.evaluate(p => window.__goldbergTestState?.paintStroke([p, p, p]), point);
  await expect(elevation).toHaveText((raised - 0.05).toFixed(6));
  await expect(page.locator('[data-stat="selected"]')).toHaveText('Cell ' + point.cellId);
  await clickControl(raise);
  await page.evaluate(p => window.__goldbergTestState?.paintStroke([p]), point);
  await expect(elevation).toHaveText(raised.toFixed(6));
  expect(await page.locator('[data-stat="vegetation"]').textContent()).toBe(vegetation);
});

test('停止中も押し続けると隆起し、離すと止まる', async ({ page }) => {
  await page.goto('/');
  await clickControl(page.getByRole('button', { name: 'Pause' }));
  await clickControl(page.getByRole('button', { name: 'Paint' }));
  const { centerX, centerY } = await getCanvasCenter(page);
  const elevation = page.locator('[data-stat="elevation"]');
  await page.mouse.move(centerX, centerY);
  await page.mouse.down();
  const start = Number(await elevation.textContent());
  await expect.poll(async () => Number(await elevation.textContent())).toBeGreaterThan(start);
  await page.mouse.up();
  const end = await elevation.textContent();
  await page.waitForTimeout(350);
  expect(await elevation.textContent()).toBe(end);
});
