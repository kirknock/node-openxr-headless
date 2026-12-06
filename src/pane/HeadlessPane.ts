/**
 * A flat pane in the scene that shows a PNG, on Babylon.js and Node's Buffer
 * (so unlike nodexr-babylon, not browser code). The front
 * shows the image, the back is solid gray. Options choose whether the user
 * can move it (a grab bar below the pane) and resize it (L-shaped corner
 * handles), both by aiming a controller's laser and holding the trigger;
 * those parts only exist when allowed, so they double as the visual
 * indication, and turn blue while pointed at or dragged. The image itself is
 * not a handle: the trigger there is a click on the page.
 *
 * A cursor mark shows where the PC's mouse is on the page (showCursor): the
 * page's screencast has no cursor of its own.
 *
 * Size changes always keep the pane's centre. With canAutoResize the pane
 * takes each image's pixel size; without it the image is fitted inside the
 * pane, keeping its aspect ratio, with the gray back showing as bars.
 *
 * Updates are built to run repeatedly at around 1920x1080: one GPU texture
 * per pane, reused for every image; no CPU row flip (the image plane's UVs
 * flip instead); the decoded image is released right after upload; and while
 * one image decodes, only the newest waiting one is kept.
 */
import { logger } from "@kirknock/node-openxr-core/log.js";
import {
  Color3,
  Constants,
  Mesh,
  MeshBuilder,
  Observable,
  PointerDragBehavior,
  PointerEventTypes,
  SixDofDragBehavior,
  type StandardMaterial,
  Texture,
  Vector3,
  VertexBuffer,
  type AbstractMesh,
  type IPointerEvent,
  type InternalTexture,
  type Nullable,
  type Observer,
  type PointerInfo,
  type Quaternion,
  type Ray,
  type Scene,
  type TransformNode,
} from "@babylonjs/core";

export interface HeadlessPaneOptions {
  /** Tells panes apart in the log (default: none). */
  name?: string;
  /** The user can resize the pane with its corner handles. */
  canResizeByUser: boolean;
  /** The user can move the pane by its grab bar. */
  canBeMovedByUser: boolean;
  /** Each image sets the pane's size; otherwise the image is fitted inside the pane. */
  canAutoResize: boolean;
  /** World position of the pane's centre. */
  position: Vector3;
  /** World orientation (default: facing a user who looks along +Z). */
  rotation?: Quaternion;
  /** Initial size (default 1920x1080). */
  widthInPixels?: number;
  heightInPixels?: number;
  /** Pixels per metre at the pane's default scale (default 1600: 1920 px is 1.2 m). */
  pixelsPerMeter?: number;
}

export type PaneControllerButton = "trigger" | "A" | "B" | "X" | "Y";
export type PaneControllerButtonState = "pressed" | "released";

/** An image pixel: (0, 0) is the image's top left, (width - 1, height - 1) its bottom right. */
export interface PanePixel {
  x: number;
  y: number;
}

export interface PaneControllerButtonEvent extends PanePixel {
  button: PaneControllerButton;
  state: PaneControllerButtonState;
}

// The browser API; this project's TypeScript setup has no DOM library.
declare const createImageBitmap: (
  source: Blob,
  options: { premultiplyAlpha: "none"; colorSpaceConversion: "none" },
) => Promise<{ width: number; height: number; close(): void }>;

import { LatestFrame } from "./LatestFrame.js";
import { PaneCursor, unlitMaterial } from "./PaneCursor.js";

const log = logger("pane");

/** Back plane behind the image plane, in metres. */
const BACK_OFFSET = 0.002;
/** Limits for a pane's sides when the user resizes it, in metres. */
const MIN_SIDE = 0.1;
const MAX_SIDE = 5;
const BAR_WIDTH = 0.3;
const BAR_RADIUS = 0.018;
const BAR_GAP = 0.05;
/** Between the grab bar's left end and an attached mesh, in metres. */
const ATTACHED_GAP = 0.03;
const HANDLE_ARM = 0.1;
const HANDLE_THICKNESS = 0.03;
const HANDLE_DEPTH = 0.012;
const BACK_COLOR = new Color3(0.35, 0.35, 0.35);
const IDLE_COLOR = new Color3(0.8, 0.8, 0.8);
const ACTIVE_COLOR = new Color3(0.15, 0.55, 1);

export class HeadlessPane {
  readonly canResize: boolean;
  readonly canMove: boolean;
  readonly canAutoResize: boolean;
  /** A controller button changed state with its laser on the image (connectPaneControllerInput). */
  readonly onControllerButtonObservable = new Observable<PaneControllerButtonEvent>();
  /** A controller's laser reached another pixel of the image. */
  readonly onControllerPointerObservable = new Observable<PanePixel>();

  private readonly scene: Scene;
  /** Tells panes apart in the log: "Name: " or nothing. */
  private readonly logLabel: string;
  private readonly pixelsPerMeter: number;
  private readonly root: Mesh;
  private readonly backPlane: Mesh;
  private readonly imagePlane: Mesh;
  private readonly imageMaterial: StandardMaterial;
  private readonly backMaterial: StandardMaterial;
  private readonly idleMaterial: StandardMaterial;
  private readonly activeMaterial: StandardMaterial;
  private readonly moveBar: Mesh | null = null;
  private readonly handles: Array<{ mesh: Mesh; signX: number; signY: number; drag: PointerDragBehavior }> = [];
  private readonly attached: Array<{ node: TransformNode; width: number }> = [];
  private readonly moveDrag: SixDofDragBehavior | null = null;
  private readonly cursor: PaneCursor;
  private readonly frames = new LatestFrame<string>((base64) => this.applyImage(base64));

  private widthInPixels: number;
  private heightInPixels: number;
  /** What the user's resizing has multiplied the pixel size by. */
  private userScale = 1;
  private imageWidth = 0;
  private imageHeight = 0;
  private texture: Texture | null = null;
  private internalTexture: InternalTexture | null = null;

  private shown = false;
  private disposed = false;
  private pointerObserver: Nullable<Observer<PointerInfo>> = null;
  /** What each controller's laser is on, and what is being dragged. */
  private readonly hovered = new Map<number, AbstractMesh>();
  private readonly dragged = new Set<AbstractMesh>();

  constructor(scene: Scene, options: HeadlessPaneOptions) {
    this.scene = scene;
    this.logLabel = options.name === undefined ? "" : `${options.name}: `;
    this.canResize = options.canResizeByUser;
    this.canMove = options.canBeMovedByUser;
    this.canAutoResize = options.canAutoResize;
    this.widthInPixels = options.widthInPixels ?? 1920;
    this.heightInPixels = options.heightInPixels ?? 1080;
    this.pixelsPerMeter = options.pixelsPerMeter ?? 1600;

    this.root = new Mesh("paneRoot", scene);
    this.root.position.copyFrom(options.position);
    if (options.rotation !== undefined) this.root.rotationQuaternion = options.rotation.clone();
    this.root.setEnabled(false);

    this.backMaterial = unlitMaterial("paneBackMaterial", scene, BACK_COLOR);
    this.backMaterial.backFaceCulling = false;
    this.backPlane = MeshBuilder.CreatePlane("paneBack", { size: 1 }, scene);
    this.backPlane.material = this.backMaterial;
    this.backPlane.position.z = BACK_OFFSET;
    this.backPlane.parent = this.root;

    this.imageMaterial = unlitMaterial("paneImageMaterial", scene, Color3.Black());
    this.imagePlane = MeshBuilder.CreatePlane("paneImage", { size: 1 }, scene);
    // A decoded image's first row is its top, and v = 0 is the first texture row.
    const uvs = this.imagePlane.getVerticesData(VertexBuffer.UVKind) ?? [];
    this.imagePlane.setVerticesData(VertexBuffer.UVKind, uvs.map((value, i) => (i % 2 === 1 ? 1 - value : value)));
    this.imagePlane.material = this.imageMaterial;
    this.imagePlane.parent = this.root;
    this.imagePlane.isVisible = false;

    this.idleMaterial = unlitMaterial("paneControlMaterial", scene, IDLE_COLOR);
    this.activeMaterial = unlitMaterial("paneControlActiveMaterial", scene, ACTIVE_COLOR);

    if (this.canMove) {
      this.moveBar = MeshBuilder.CreateCapsule("paneMoveBar", { radius: BAR_RADIUS, height: BAR_WIDTH, orientation: Vector3.Right() }, scene);
      this.moveBar.material = this.idleMaterial;
      this.moveBar.parent = this.root;
      this.moveDrag = new SixDofDragBehavior();
      // Only the bar: the trigger on the image clicks the page.
      this.moveDrag.draggableMeshes = [this.moveBar];
      this.moveDrag.onDragStartObservable.add(() => this.dragged.add(this.root));
      this.moveDrag.onDragEndObservable.add(() => {
        this.dragged.delete(this.root);
        this.refreshHighlights();
      });
    }
    if (this.canResize) {
      for (const [signX, signY] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
        this.handles.push(this.createHandle(signX, signY));
      }
    }

    this.cursor = new PaneCursor(scene, this.root);
    this.layout();
  }

  /** Shows the pane and makes it available for interaction, if its options allow any. */
  show(): void {
    if (this.disposed || this.shown) return;
    this.shown = true;
    this.root.setEnabled(true);
    if (this.moveDrag !== null) this.root.addBehavior(this.moveDrag);
    for (const handle of this.handles) handle.mesh.addBehavior(handle.drag);
    if (this.canMove || this.canResize) {
      this.pointerObserver = this.scene.onPointerObservable.add((info) => this.onPointer(info), PointerEventTypes.POINTERMOVE);
    }
  }

  /** Hides the pane from the scene. The image stays loaded, so showing it again is instant. */
  hide(): void {
    if (!this.shown) return;
    this.shown = false;
    this.hideCursor();
    this.root.setEnabled(false);
    if (this.moveDrag !== null) this.root.removeBehavior(this.moveDrag);
    for (const handle of this.handles) handle.mesh.removeBehavior(handle.drag);
    this.scene.onPointerObservable.remove(this.pointerObserver);
    this.pointerObserver = null;
    this.hovered.clear();
    this.dragged.clear();
    this.refreshHighlights();
  }

  /**
   * Replaces the image. Resolves once this image, or a newer one sent while
   * it waited, is on the pane. Rejects if that image can't be decoded; the
   * previous image then stays on show.
   */
  setImage(base64Png: string): Promise<void> {
    if (this.disposed) return Promise.reject(new Error("HeadlessPane: disposed"));
    return this.frames.push(base64Png);
  }

  /** Sets the pane's size in pixels, keeping its centre. */
  resize(widthInPixels: number, heightInPixels: number): void {
    this.widthInPixels = widthInPixels;
    this.heightInPixels = heightInPixels;
    this.layout();
  }

  /** The image's size in pixels (0 x 0 before the first image): page coordinates run up to it. */
  get imageSize(): { width: number; height: number } {
    return { width: this.imageWidth, height: this.imageHeight };
  }

  /** Shows the cursor mark on image pixel (x, y), (0, 0) being the top left, as for imagePixelFromRay. */
  showCursor(x: number, y: number): void {
    if (this.disposed) return;
    this.cursor.moveTo({ x, y });
    this.placeCursor();
  }

  hideCursor(): void {
    this.cursor.hide();
  }

  /**
   * Puts a mesh of the given width (metres) left of the grab bar, at its height,
   * and keeps it there as the pane is resized. It moves, shows and hides with
   * the pane, and is disposed with it. A laser on it is not on the image, so
   * its presses never reach the page.
   */
  attach(node: TransformNode, width: number): void {
    node.parent = this.root;
    this.attached.push({ node, width });
    this.layout();
  }

  /** The plane showing the PNG: a controller must point at this for button events. */
  get imageMesh(): Mesh {
    return this.imagePlane;
  }

  /** The pane's centre in world space (a copy). */
  get position(): Vector3 {
    return this.root.position.clone();
  }

  /** Moves the pane's centre; its orientation stays. */
  setPosition(position: Vector3): void {
    this.root.position.copyFrom(position);
  }

  /** Scales the pane by a factor about its centre, within the corner handles' limits (0.1 m to 5 m sides). */
  scaleBy(factor: number): void {
    this.userScale = this.clampedScale(this.userScale * factor);
    this.layout();
  }

  /**
   * Scales the pane like scaleBy, then shifts it so its grab bar stays where
   * it was in the world: the pane grows or shrinks away from the bar, and a
   * laser on the bar stays on it. Without a bar it is scaleBy.
   */
  scaleKeepingBar(factor: number): void {
    const bar = this.moveBar;
    if (bar === null) {
      this.scaleBy(factor);
      return;
    }
    const before = bar.computeWorldMatrix(true).getTranslation();
    this.scaleBy(factor);
    const after = bar.computeWorldMatrix(true).getTranslation();
    this.root.position.addInPlace(before.subtractInPlace(after));
    this.root.computeWorldMatrix(true);
  }

  /**
   * Where a world ray hits the grab bar; the bar's centre if the ray just
   * misses it (the laser's own pick and this one can round differently).
   * Null if the pane has no bar.
   */
  barHitFromRay(ray: Ray): Vector3 | null {
    if (this.moveBar === null) return null;
    const world = this.moveBar.computeWorldMatrix(true);
    return ray.intersectsMesh(this.moveBar).pickedPoint ?? world.getTranslation();
  }

  /** Whether a mesh is this pane's grab bar (a pane that can't be moved has none). */
  isMoveBar(mesh: AbstractMesh | null): boolean {
    return mesh !== null && mesh === this.moveBar;
  }

  /**
   * Tells the pane a controller button changed state (connectPaneControllerInput),
   * with the image pixel the laser is on. A hidden pane ignores it.
   */
  handleControllerButton(button: PaneControllerButton, state: PaneControllerButtonState, x: number, y: number): void {
    if (!this.shown) return;
    log.info(`${this.logLabel}controller button ${button} ${state} at (${x}, ${y})`);
    this.onControllerButtonObservable.notifyObservers({ button, state, x, y });
  }

  /** Tells the pane a controller's laser is on an image pixel. A hidden pane ignores it. */
  handleControllerPointer(x: number, y: number): void {
    if (!this.shown) return;
    this.onControllerPointerObservable.notifyObservers({ x, y });
  }

  /**
   * The image pixel where a world ray meets the image's plane, or null if it
   * doesn't. A ray missing the image itself gets the nearest edge pixel.
   */
  imagePixelFromRay(ray: Ray): PanePixel | null {
    // In the plane's own space the image spans -0.5..0.5 at z = 0.
    const toLocal = this.imagePlane.computeWorldMatrix(true).clone().invert();
    const origin = Vector3.TransformCoordinates(ray.origin, toLocal);
    const direction = Vector3.TransformNormal(ray.direction, toLocal);
    if (Math.abs(direction.z) < 1e-9) return null;
    const distance = -origin.z / direction.z;
    if (distance < 0) return null;
    const toPixel = (fraction: number, size: number): number => Math.min(Math.max(Math.floor(fraction * size), 0), Math.max(size - 1, 0));
    return {
      x: toPixel(origin.x + direction.x * distance + 0.5, this.imageWidth),
      y: toPixel(0.5 - (origin.y + direction.y * distance), this.imageHeight),
    };
  }

  /** Removes the pane from the scene and frees its texture; its observers get nothing more. */
  dispose(): void {
    if (this.disposed) return;
    this.hide();
    this.disposed = true;
    this.onControllerButtonObservable.clear();
    this.onControllerPointerObservable.clear();
    this.root.dispose();
    for (const material of [this.imageMaterial, this.backMaterial, this.idleMaterial, this.activeMaterial]) material.dispose();
    this.cursor.dispose();
    this.texture?.dispose();
    this.texture = null;
    this.internalTexture = null;
  }

  private async applyImage(base64: string): Promise<void> {
    const bitmap = await createImageBitmap(new Blob([Buffer.from(base64, "base64")], { type: "image/png" }), {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
    });
    if (this.disposed) {
      bitmap.close();
      return;
    }
    const engine = this.scene.getEngine();
    if (this.internalTexture === null) {
      this.internalTexture = engine.createDynamicTexture(bitmap.width, bitmap.height, true, Constants.TEXTURE_TRILINEAR_SAMPLINGMODE);
    }
    const internal = this.internalTexture;
    internal.width = internal.baseWidth = bitmap.width;
    internal.height = internal.baseHeight = bitmap.height;
    engine.updateDynamicTexture(internal, bitmap, false);
    // The engine keeps the source for a lost context; it would pin the image.
    internal._dynamicTextureSource = null;
    bitmap.close();

    if (this.texture === null) {
      this.texture = new Texture(null, this.scene, { internalTexture: internal });
      this.texture.wrapU = Texture.CLAMP_ADDRESSMODE;
      this.texture.wrapV = Texture.CLAMP_ADDRESSMODE;
      this.imageMaterial.emissiveTexture = this.texture;
      this.imageMaterial.emissiveColor = Color3.Black();
      this.imagePlane.isVisible = true;
    }
    this.imageWidth = bitmap.width;
    this.imageHeight = bitmap.height;
    if (this.canAutoResize) {
      this.resize(bitmap.width, bitmap.height);
    } else {
      this.layout();
    }
  }

  private createHandle(signX: number, signY: number): { mesh: Mesh; signX: number; signY: number; drag: PointerDragBehavior } {
    // An L around the pane's corner: one arm along each edge, pointing inwards.
    const overlap = HANDLE_ARM / 2 - HANDLE_THICKNESS;
    const across = MeshBuilder.CreateBox("paneHandleArm", { width: HANDLE_ARM, height: HANDLE_THICKNESS, depth: HANDLE_DEPTH }, this.scene);
    across.position.set(-signX * overlap, signY * (HANDLE_THICKNESS / 2), 0);
    const along = MeshBuilder.CreateBox("paneHandleArm", { width: HANDLE_THICKNESS, height: HANDLE_ARM, depth: HANDLE_DEPTH }, this.scene);
    along.position.set(signX * (HANDLE_THICKNESS / 2), -signY * overlap, 0);
    const mesh = Mesh.MergeMeshes([across, along], true);
    if (mesh === null) throw new Error("HeadlessPane: could not build a resize handle");
    mesh.name = `paneResizeHandle${signY > 0 ? "Top" : "Bottom"}${signX > 0 ? "Right" : "Left"}`;
    mesh.material = this.idleMaterial;
    mesh.parent = this.root;

    const drag = new PointerDragBehavior({ dragPlaneNormal: Vector3.Backward() });
    drag.moveAttached = false;
    drag.updateDragPlane = false;
    let startScale = 1;
    let startSpread = 1;
    drag.onDragStartObservable.add((event) => {
      this.dragged.add(mesh);
      startScale = this.userScale;
      startSpread = this.spreadFromCenter(event.dragPlanePoint);
    });
    drag.onDragObservable.add((event) => {
      this.userScale = this.clampedScale((startScale * this.spreadFromCenter(event.dragPlanePoint)) / startSpread);
      this.layout();
    });
    drag.onDragEndObservable.add(() => {
      this.dragged.delete(mesh);
      this.refreshHighlights();
    });
    return { mesh, signX, signY, drag };
  }

  /** How far a world point is from the pane's centre, relative to the pane's shape. */
  private spreadFromCenter(worldPoint: Vector3): number {
    this.root.computeWorldMatrix(true);
    const local = Vector3.TransformCoordinates(worldPoint, this.root.getWorldMatrix().clone().invert());
    return Math.max(Math.abs(local.x) / this.widthInPixels + Math.abs(local.y) / this.heightInPixels, 1e-6);
  }

  private clampedScale(scale: number): number {
    const shortSide = Math.min(this.widthInPixels, this.heightInPixels) / this.pixelsPerMeter;
    const longSide = Math.max(this.widthInPixels, this.heightInPixels) / this.pixelsPerMeter;
    return Math.min(Math.max(scale, MIN_SIDE / shortSide), MAX_SIDE / longSide);
  }

  /** Sizes the planes and places the bar and handles; the root, and so the centre, never moves. */
  private layout(): void {
    const width = (this.widthInPixels / this.pixelsPerMeter) * this.userScale;
    const height = (this.heightInPixels / this.pixelsPerMeter) * this.userScale;
    this.backPlane.scaling.set(width, height, 1);
    if (this.imageWidth > 0) {
      const fit = Math.min(width / this.imageWidth, height / this.imageHeight);
      this.imagePlane.scaling.set(this.imageWidth * fit, this.imageHeight * fit, 1);
    } else {
      this.imagePlane.scaling.set(width, height, 1);
    }
    this.moveBar?.position.set(0, -(height / 2 + BAR_GAP), 0);
    for (const { node, width: attachedWidth } of this.attached) {
      node.position.set(-(BAR_WIDTH / 2 + BAR_RADIUS + ATTACHED_GAP + attachedWidth / 2), -(height / 2 + BAR_GAP), 0);
    }
    for (const { mesh, signX, signY } of this.handles) mesh.position.set((signX * width) / 2, (signY * height) / 2, 0);
    this.placeCursor();
  }

  /** The cursor over the image as laid out now. */
  private placeCursor(): void {
    const { x: width, y: height } = this.imagePlane.scaling;
    this.cursor.place(this.shown ? { pixels: { width: this.imageWidth, height: this.imageHeight }, metres: { width, height } } : null);
  }

  private onPointer(info: PointerInfo): void {
    const picked = info.pickInfo?.pickedMesh ?? null;
    const pointerId = (info.event as IPointerEvent).pointerId;
    if (picked === null || !picked.isDescendantOf(this.root)) {
      this.hovered.delete(pointerId);
    } else {
      this.hovered.set(pointerId, picked);
    }
    this.refreshHighlights();
  }

  /** Blue for the control under a laser or being dragged; the pane's own planes stand for its bar. */
  private refreshHighlights(): void {
    const isActive = (mesh: AbstractMesh): boolean => [...this.hovered.values()].includes(mesh) || this.dragged.has(mesh);
    for (const { mesh } of this.handles) mesh.material = isActive(mesh) ? this.activeMaterial : this.idleMaterial;
    if (this.moveBar !== null) {
      const barActive = isActive(this.moveBar) || this.dragged.has(this.root);
      this.moveBar.material = barActive ? this.activeMaterial : this.idleMaterial;
    }
  }
}
