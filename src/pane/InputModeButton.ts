/**
 * A button that says who has the PC's keyboard and mouse, and switches it, for
 * a pane's side (HeadlessPane.attach; the app's keyboard pane has it). The
 * trigger with the laser on it hands them from the panes to the other programs
 * (the desktop, and through it WayVR) and back (PhysicalInputOwner.toggle).
 * Plain Babylon.js on a DynamicTexture, unlit like the welcome sign, with its font.
 *
 *   blue   the panes have them (grabbed, or shared with the desktop)
 *   amber  the panes wait for them: keys still held, or another program's grab (the hint says which)
 *   gray   the other programs have them
 *
 * Brighter edges while a laser is on it.
 */
import {
  Color3,
  DynamicTexture,
  MeshBuilder,
  PointerEventTypes,
  StandardMaterial,
  Texture,
  type IPointerEvent,
  type Mesh,
  type Scene,
  type WebXRDefaultExperience,
  type WebXRInputSource,
} from "@babylonjs/core";
import { GlobalFonts } from "@napi-rs/canvas";
import type { PhysicalInputOwner, PhysicalInputOwnerState } from "../input/physical/PhysicalInputOwner.js";

/** Metres. */
export const INPUT_MODE_BUTTON_WIDTH = 0.36;
const HEIGHT = 0.08;

const FONT_FAMILY = "InputModeButtonFont";
const FONT_PATH = "assets/fonts/DejaVuSans-Bold.ttf";
const TEXTURE_WIDTH = 1152;
const TEXTURE_HEIGHT = 256;
const TITLE_PX = 70;
const LINE_PX = 46;
const BORDER_PX = 10;
const HOVER_BORDER_PX = 22;

const LOOK: Readonly<Record<PhysicalInputOwnerState, { background: string; title: string; action: string }>> = {
  exclusive: { background: "#1d4ed8", title: "Keyboard + mouse: this app", action: "Trigger: give to other apps" },
  shared: { background: "#0e7490", title: "Keyboard + mouse: this app + desktop", action: "Trigger: give to other apps" },
  waiting: { background: "#b45309", title: "Keyboard + mouse: waiting", action: "" },
  others: { background: "#4b5563", title: "Keyboard + mouse: other apps", action: "Trigger: take back" },
};

export interface InputModeButton {
  readonly mesh: Mesh;
}

/** Makes the button; it follows the owner until its mesh is disposed (with the pane it is attached to). */
export function createInputModeButton(scene: Scene, xr: WebXRDefaultExperience, owner: PhysicalInputOwner): InputModeButton {
  if (!GlobalFonts.has(FONT_FAMILY) && GlobalFonts.registerFromPath(FONT_PATH, FONT_FAMILY) === null) {
    console.warn(`[pane] cannot load the font ${FONT_PATH}; the input button uses the system's`);
  }
  const texture = new DynamicTexture("inputModeTexture", { width: TEXTURE_WIDTH, height: TEXTURE_HEIGHT }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  const material = new StandardMaterial("inputModeMaterial", scene);
  material.disableLighting = true;
  material.emissiveTexture = texture;
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  const mesh = MeshBuilder.CreatePlane("inputModeButton", { width: INPUT_MODE_BUTTON_WIDTH, height: HEIGHT }, scene);
  mesh.material = material;

  const hovered = new Set<number>();
  const draw = (): void => {
    const look = LOOK[owner.state];
    const action = owner.state === "waiting" ? (owner.hint ?? "") : look.action;
    const ctx = texture.getContext() as ReturnType<DynamicTexture["getContext"]> & { textBaseline: string; textAlign: string };
    const border = hovered.size > 0 ? HOVER_BORDER_PX : BORDER_PX;
    ctx.fillStyle = hovered.size > 0 ? "#ffffff" : "#d1d5db";
    ctx.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);
    ctx.fillStyle = look.background;
    ctx.fillRect(border, border, TEXTURE_WIDTH - 2 * border, TEXTURE_HEIGHT - 2 * border);
    ctx.fillStyle = "#ffffff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    fitText(ctx, look.title, TITLE_PX, TEXTURE_WIDTH / 2, TEXTURE_HEIGHT * 0.36);
    fitText(ctx, action, LINE_PX, TEXTURE_WIDTH / 2, TEXTURE_HEIGHT * 0.72);
    texture.update();
  };
  draw();

  owner.on("change", draw);
  const pointer = scene.onPointerObservable.add((info) => {
    const pointerId = (info.event as IPointerEvent).pointerId;
    const on = info.pickInfo?.pickedMesh === mesh;
    if (on === hovered.has(pointerId)) return;
    if (on) hovered.add(pointerId);
    else hovered.delete(pointerId);
    draw();
  }, PointerEventTypes.POINTERMOVE);

  // The trigger pressed with this controller's laser on the button switches the owner.
  const cleanups: Array<() => void> = [];
  const watch = (controller: WebXRInputSource): void => {
    const onReady = (): void => {
      const trigger = controller.motionController?.getComponent("xr-standard-trigger");
      if (trigger === undefined) return;
      const observer = trigger.onButtonStateChangedObservable.add(() => {
        if (trigger.changes.pressed?.current !== true) return;
        if (xr.pointerSelection.getMeshUnderPointer(controller.uniqueId) === mesh) owner.toggle();
      });
      cleanups.push(() => trigger.onButtonStateChangedObservable.remove(observer));
    };
    if (controller.motionController !== undefined) onReady();
    else controller.onMotionControllerInitObservable.addOnce(onReady);
  };
  for (const controller of xr.input.controllers) watch(controller);
  const added = xr.input.onControllerAddedObservable.add(watch);

  mesh.onDisposeObservable.addOnce(() => {
    owner.off("change", draw);
    scene.onPointerObservable.remove(pointer);
    xr.input.onControllerAddedObservable.remove(added);
    for (const cleanup of cleanups) cleanup();
    material.dispose();
    texture.dispose();
  });
  return { mesh };
}

/** Draws a line centred at (x, y), shrinking the font for one too wide for the button. */
function fitText(ctx: ReturnType<DynamicTexture["getContext"]>, text: string, px: number, x: number, y: number): void {
  if (text === "") return;
  const maxWidth = TEXTURE_WIDTH - 6 * HOVER_BORDER_PX;
  ctx.font = `bold ${px}px ${FONT_FAMILY}`;
  const measured = ctx.measureText(text).width;
  if (measured > maxWidth) ctx.font = `bold ${Math.floor((px * maxWidth) / measured)}px ${FONT_FAMILY}`;
  ctx.fillText(text, x, y);
}
