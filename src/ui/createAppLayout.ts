import type { AppElements, HudState } from "./types";
import { updateHud } from "./updateHud";

interface AppLayoutData {
  cellCount: number;
  pentagonCount: number;
  hexagonCount: number;
  frequency: number;
}

export function createAppLayout(
  root: HTMLElement,
  data: AppLayoutData,
  initialHudState: HudState
): AppElements {
  root.innerHTML = `
    <div class="app-shell" data-mode="view">
      <div class="viewport" data-role="viewport"></div>
      <header class="brand">
        <img src="./favicon.svg" alt="" width="28" height="28" />
        <h1>Goldberg Cell Simulation</h1>
      </header>

      <div class="tools">
        <div class="segments" role="group" aria-label="Mode">
          <button type="button" data-action="view-mode">View</button>
          <button type="button" data-action="paint-mode">Paint</button>
        </div>
        <div class="segments" role="group" aria-label="Camera frame">
          <button type="button" data-action="planet" title="Follow the rotating planet">Planet</button>
          <button type="button" data-action="space" title="Keep the stars fixed">Space</button>
        </div>
        <div class="segments" role="group" aria-label="Brush" hidden>
          <button type="button" data-action="raise">Raise</button>
          <button type="button" data-action="lower">Lower</button>
        </div>
      </div>

      <div class="utilities">
        <button type="button" popovertarget="info" title="Controls & mesh" aria-label="Controls & mesh">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v.5"/></svg>
        </button>
        <a href="https://github.com/novogrammer/goldberg-cell-sim-study" target="_blank" rel="noreferrer"
          aria-label="Source on GitHub" title="Source on GitHub">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21v-3c-4 1-4-2-6-2m12 5v-3c0-1 0-2-1-2.5 3-.4 6-1.7 6-6 0-1.5-.5-2.6-1.5-3.6.3-1.3.3-2.4-.1-3.4-1.5 0-3 1-4 1.6a12 12 0 0 0-5 0C8.4 3.5 7 2.5 5.5 2.5c-.4 1-.4 2-.1 3.4A5 5 0 0 0 4 9.5c0 4.3 3 5.6 6 6C9 16 9 17 9 18"/></svg>
        </a>
      </div>
      <section id="info" popover aria-label="Controls and mesh">
        <h2>Controls</h2>
        <dl>
          <div><dt>Orbit</dt><dd>Drag</dd></div>
          <div><dt>Zoom</dt><dd>Scroll</dd></div>
          <div><dt>Select / deselect</dt><dd>Click</dd></div>
          <div><dt>Paint</dt><dd>Click, hold or drag</dd></div>
        </dl>
        <p>Click to raise or lower by 0.05. Hold to repeat, or drag across cells. Planet follows the surface. Space keeps the stars fixed. Paint switches to Planet and locks the camera. You can edit while playing or paused. Randomize resets terrain edits.</p>
        <h2>Mesh details</h2>
        <dl>
          <div><dt>Cells</dt><dd data-stat="cells">${data.cellCount}</dd></div>
          <div><dt>Pentagons</dt><dd data-stat="pentagons">${data.pentagonCount}</dd></div>
          <div><dt>Hexagons</dt><dd data-stat="hexagons">${data.hexagonCount}</dd></div>
          <div><dt>Frequency</dt><dd data-stat="frequency">${data.frequency}</dd></div>
        </dl>
      </section>

      <section class="playback" aria-label="Simulation">
        <button type="button" data-action="toggle"></button>
        <button type="button" data-action="step" aria-label="Step" title="Step">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5v14l10-7zM19 5v14"/></svg><span>Step</span>
        </button>
        <label>
          <input type="range" aria-label="Steps per second" min="1" max="24" step="1" data-action="speed" />
          <span><span data-stat="speed"></span> steps/s</span>
        </label>
        <button type="button" data-action="randomize" aria-label="Randomize" title="Randomize and reset terrain edits">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h2c6 0 7 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3-1 5-4m4-5c1.5-2 2-3 4-3h3m-3-3 3 3-3 3"/></svg><span>Randomize</span>
        </button>
      </section>

      <aside class="viewport-selection-card" aria-label="Selected cell" hidden>
        <div class="cell-heading">
          <h2 data-stat="selected"></h2>
          <button type="button" data-action="deselect" aria-label="Deselect cell" title="Deselect cell">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
          </button>
        </div>
        <dl>
          <div><dt>Elevation</dt><dd data-stat="elevation"></dd></div>
          <div><dt>Water Depth</dt><dd data-stat="water-depth"></dd></div>
          <div><dt>Water Level</dt><dd data-stat="water-level"></dd></div>
          <div><dt>Moisture</dt><dd data-stat="moisture"></dd></div>
          <div><dt>Vegetation</dt><dd data-stat="vegetation"></dd></div>
          <div><dt>Water Adj.</dt><dd data-stat="water-adj"></dd></div>
          <div><dt>Fertility</dt><dd data-stat="fertility"></dd></div>
          <div><dt>Geology</dt><dd data-stat="geology"></dd></div>
          <div><dt>Cloud Cover</dt><dd data-stat="cloud-cover"></dd></div>
          <div><dt>Water Vapor</dt><dd data-stat="water-vapor"></dd></div>
        </dl>
      </aside>
    </div>
  `;

  const appShell = root.querySelector<HTMLElement>(".app-shell");
  const viewport = root.querySelector<HTMLElement>("[data-role='viewport']");
  const toggleButton = root.querySelector<HTMLButtonElement>("[data-action='toggle']");
  const viewModeButton = root.querySelector<HTMLButtonElement>("[data-action='view-mode']");
  const paintModeButton = root.querySelector<HTMLButtonElement>("[data-action='paint-mode']");
  const stepButton = root.querySelector<HTMLButtonElement>("[data-action='step']");
  const randomizeButton = root.querySelector<HTMLButtonElement>("[data-action='randomize']");
  const cameraGroup = root.querySelector<HTMLElement>('[aria-label="Camera frame"]');
  const planetButton = root.querySelector<HTMLButtonElement>('[data-action="planet"]');
  const spaceButton = root.querySelector<HTMLButtonElement>('[data-action="space"]');
  const brushGroup = root.querySelector<HTMLElement>('[aria-label="Brush"]');
  const raiseButton = root.querySelector<HTMLButtonElement>('[data-action="raise"]');
  const lowerButton = root.querySelector<HTMLButtonElement>('[data-action="lower"]');
  const deselectButton = root.querySelector<HTMLButtonElement>('[data-action="deselect"]');
  const speedStat = root.querySelector<HTMLElement>('[data-stat="speed"]');
  const speedSlider = root.querySelector<HTMLInputElement>("[data-action='speed']");
  const viewportSelectionCard = root.querySelector<HTMLElement>(".viewport-selection-card");
  const selectedStat = root.querySelector<HTMLElement>("[data-stat='selected']");
  const elevationStat = root.querySelector<HTMLElement>("[data-stat='elevation']");
  const waterDepthStat = root.querySelector<HTMLElement>("[data-stat='water-depth']");
  const waterLevelStat = root.querySelector<HTMLElement>("[data-stat='water-level']");
  const moistureStat = root.querySelector<HTMLElement>("[data-stat='moisture']");
  const vegetationStat = root.querySelector<HTMLElement>("[data-stat='vegetation']");
  const waterAdjStat = root.querySelector<HTMLElement>("[data-stat='water-adj']");
  const fertilityStat = root.querySelector<HTMLElement>("[data-stat='fertility']");
  const cloudCoverStat = root.querySelector<HTMLElement>("[data-stat='cloud-cover']");
  const waterVaporStat = root.querySelector<HTMLElement>("[data-stat='water-vapor']");
  const geologyStat = root.querySelector<HTMLElement>("[data-stat='geology']");

  if (
    !appShell ||
    !viewport ||
    !toggleButton ||
    !viewModeButton ||
    !paintModeButton ||
    !stepButton ||
    !randomizeButton ||
    !cameraGroup ||
    !planetButton ||
    !spaceButton ||
    !brushGroup ||
    !raiseButton ||
    !lowerButton ||
    !deselectButton ||
    !speedStat ||
    !speedSlider ||
    !viewportSelectionCard ||
    !selectedStat ||
    !elevationStat ||
    !waterDepthStat ||
    !waterLevelStat ||
    !moistureStat ||
    !vegetationStat ||
    !waterAdjStat ||
    !fertilityStat ||
    !cloudCoverStat ||
    !waterVaporStat ||
    !geologyStat
  ) {
    throw new Error("Control elements were not created.");
  }

  const elements = {
    appShell,
    viewport,
    toggleButton,
    viewModeButton,
    paintModeButton,
    stepButton,
    randomizeButton,
    cameraGroup,
    planetButton,
    spaceButton,
    brushGroup,
    raiseButton,
    lowerButton,
    deselectButton,
    speedStat,
    speedSlider,
    viewportSelectionCard,
    selectedStat,
    elevationStat,
    waterDepthStat,
    waterLevelStat,
    moistureStat,
    vegetationStat,
    waterAdjStat,
    fertilityStat,
    cloudCoverStat,
    waterVaporStat,
    geologyStat
  };

  updateHud(elements, initialHudState);
  return elements;
}
