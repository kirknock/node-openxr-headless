/**
 * The PC's physical input for the panes (@kirknock/node-openxr-headless/hw-inputs/index.js).
 * Everything that knows about node-openxr-inputs: opening the PC's keyboards
 * and mice, and turning their evdev events into the panes' PhysicalInputSource
 * (the package's main entry doesn't load this, so the panes don't need it).
 * And the keyboard switcher a settings file names (node-openxr-inputs-layouts),
 * and its layout as the panes' KeyboardLayoutSource. Both packages are optional
 * peers, needed only here.
 */
export { EvdevInputSource, type EvdevEventSource } from "./EvdevInputSource.js";
export { EVDEV_TO_DOM_CODE } from "./evdevToDomCode.js";
export { LayoutSwitcherSource } from "./LayoutSwitcherSource.js";
export { DeviceFilter, type FilteredDevice } from "./deviceFilter.js";
export { InputOwnership, type GrabbableInputs, type InputOwnershipMode, type InputOwnershipOptions } from "./InputOwnership.js";
export { openPhysicalInput, type OpenPhysicalInputOptions, type PhysicalInput } from "./openPhysicalInput.js";
export { createKeyboardSwitcher } from "./keyboardSwitcher.js";
