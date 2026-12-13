import { BufferGeometry, LineBasicMaterial, Line } from "three/webgpu";
import type { PlanetSurface } from "./PlanetSurface";

export class SurfaceSelectionOverlay {
  readonly hoverMesh = new Line(new BufferGeometry(), new LineBasicMaterial({ color: "#e1ff8a" }));
  readonly selectedMesh = new Line(new BufferGeometry(), new LineBasicMaterial({ color: "#fff3c4" }));
  private hoveredCellId: number | null = null;
  private selectedCellId: number | null = null;
  private readonly surface: PlanetSurface;

  constructor(surface: PlanetSurface) {
    this.surface = surface;
    this.hoverMesh.visible = false;
    this.selectedMesh.visible = false;
  }

  setHoveredCell(cellId: number | null) {
    if (this.hoveredCellId === cellId) return;
    this.hoveredCellId = cellId;
    this.update();
  }

  setSelectedCell(cellId: number | null) {
    if (this.selectedCellId === cellId) return;
    this.selectedCellId = cellId;
    this.update();
  }

  update() {
    this.place(this.selectedMesh, this.selectedCellId);
    this.place(this.hoverMesh, this.hoveredCellId === this.selectedCellId ? null : this.hoveredCellId);
  }

  private place(mesh: typeof this.hoverMesh, cellId: number | null) {
    const points = cellId === null ? undefined : this.surface.outline(cellId);
    mesh.visible = !!points;
    if (!points) return;
    points.push(points[0]);
    if (mesh.geometry.attributes.position?.count !== points.length) {
      mesh.geometry.dispose();
      mesh.geometry = new BufferGeometry();
    }
    mesh.geometry.setFromPoints(points);
    mesh.geometry.computeBoundingSphere();
  }

  dispose() {
    for (const mesh of [this.hoverMesh, this.selectedMesh]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
