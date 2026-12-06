/**
 * The cursor mark on a pane: a white disc in a dark ring, just in front of
 * the image, on the image pixel the PC's mouse is on. The page's screencast
 * has no cursor of its own.
 */
import { Color3, MeshBuilder, StandardMaterial, type Mesh, type Scene } from "@babylonjs/core";
import type { PanePixel } from "./HeadlessPane.js";

const RADIUS = 0.009;
const RING = 0.003;
/** In front of the image, in metres. */
const OFFSET = 0.001;
const COLOR = new Color3(1, 1, 1);
const RING_COLOR = new Color3(0.05, 0.05, 0.05);

export function unlitMaterial(name: string, scene: Scene, color: Color3): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.disableLighting = true;
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.emissiveColor = color;
  return material;
}

/** The image as laid out: its size in pixels and the plane's size in metres. */
export interface ImageLayout {
  pixels: { width: number; height: number };
  metres: { width: number; height: number };
}

export class PaneCursor {
  private readonly mesh: Mesh;
  private readonly materials: StandardMaterial[];
  /** The image pixel the cursor is on while shown, or null. */
  private pixel: PanePixel | null = null;

  constructor(scene: Scene, parent: Mesh) {
    const ringMaterial = unlitMaterial("paneCursorRingMaterial", scene, RING_COLOR);
    const dotMaterial = unlitMaterial("paneCursorMaterial", scene, COLOR);
    this.materials = [ringMaterial, dotMaterial];
    this.mesh = MeshBuilder.CreateDisc("paneCursor", { radius: RADIUS }, scene);
    this.mesh.material = ringMaterial;
    const dot = MeshBuilder.CreateDisc("paneCursorDot", { radius: RADIUS - RING }, scene);
    dot.material = dotMaterial;
    dot.position.z = -OFFSET / 2;
    dot.parent = this.mesh;
    // Never in the laser's way: buttons need the laser on the image itself.
    this.mesh.isPickable = false;
    dot.isPickable = false;
    this.mesh.parent = parent;
    this.mesh.setEnabled(false);
  }

  /** Puts the cursor on an image pixel, (0, 0) being the top left; place() shows it there. */
  moveTo(pixel: PanePixel): void {
    this.pixel = pixel;
  }

  hide(): void {
    this.pixel = null;
    this.mesh.setEnabled(false);
  }

  /** Shows the cursor on its pixel's centre over the image as laid out, if it has a pixel and the image is shown. */
  place(image: ImageLayout | null): void {
    const pixel = this.pixel;
    if (pixel === null || image === null || image.pixels.width === 0) {
      this.mesh.setEnabled(false);
      return;
    }
    this.mesh.position.set(
      ((pixel.x + 0.5) / image.pixels.width - 0.5) * image.metres.width,
      (0.5 - (pixel.y + 0.5) / image.pixels.height) * image.metres.height,
      -OFFSET,
    );
    this.mesh.setEnabled(true);
  }

  /** Frees the materials; the mesh goes with its parent. */
  dispose(): void {
    for (const material of this.materials) material.dispose();
  }
}
