import xkbLayouts from './xkb-layouts.json' with { type: 'json' }

type KeyboardLayout = Record<string, string[]>

/** A layout's metadata from xkb-data (scripts/generate-keyboard-layouts.ts); every field may be missing. */
export interface LayoutInfo {
  layout?: string
  variant?: string
  /** The desktop's short indicator: "en", "ru". */
  label?: string
  /** "English (UK)". */
  description?: string
  /** ISO 639 codes. */
  languages?: string[]
  /** ISO 3166 codes. */
  countries?: string[]
  /** "ansi" (104 keys) or "iso" (105). */
  shape?: string
}

type GeneratedLayout = LayoutInfo & { default: string[]; shift: string[] }

const generated = xkbLayouts.layouts as Readonly<Record<string, GeneratedLayout>>

// The main block of every keyboard layout the page can show, keyed by the name
// the app's layout changes carry ("us", "de(nodeadkeys)"); the other blocks are
// the same in all of them. Generated from the desktop's XKB data into
// xkb-layouts.json by scripts/generate-keyboard-layouts.ts (npm run
// kbd:layouts); to add or change one, change that script. "us" is first, the
// default: the page starts with it, and shows it for a layout that isn't here.
export const supportedLayouts: Readonly<Record<string, KeyboardLayout>> = Object.fromEntries(
  Object.entries(generated).map(([name, layout]) => [name, { default: layout.default, shift: layout.shift }]),
)

/** Each layout's metadata (description, languages, …), by the same names. */
export const layoutInfo: Readonly<Record<string, LayoutInfo>> = generated

/** The names of supportedLayouts, in order; the first is the default. */
export const LAYOUT_NAMES: readonly string[] = Object.keys(supportedLayouts)

/** The keys to show for a layout the app names: its own if supported, else the fallback's, else the first's. */
export function layoutToShow(layout: string, fallback: string = LAYOUT_NAMES[0]!): string {
  if (LAYOUT_NAMES.includes(layout)) return layout
  return LAYOUT_NAMES.includes(fallback) ? fallback : LAYOUT_NAMES[0]!
}

/** The settings the page starts with, until the app answers (the settings file's defaults). */
export const DEFAULT_KEYBOARD_SETTINGS = { layoutsToPreload: ['us', 'gb'], layoutDefault: 'us' } as const

/**
 * The layouts offered as buttons: layoutsToPreload, then layoutDefault, then
 * the ones already in the list (reported by the app before the settings
 * came), each once.
 */
export function activeLayoutList(layoutsToPreload: readonly string[], layoutDefault: string, current: readonly string[] = []): string[] {
  const list: string[] = []
  for (const name of [...layoutsToPreload, layoutDefault, ...current]) if (!list.includes(name)) list.push(name)
  return list
}

/** The list with a layout the app reported added at the end, if it isn't there yet. */
export function withLayout(list: readonly string[], name: string): readonly string[] {
  return list.includes(name) ? list : [...list, name]
}

export const controlLayout: KeyboardLayout = {
  default: [
    '{prtscr} {scrolllock} {pause}',
    '{insert} {home} {pageup}',
    '{delete} {end} {pagedown}',
  ],
}

export const arrowsLayout: KeyboardLayout = {
  default: ['{arrowup}', '{arrowleft} {arrowdown} {arrowright}'],
}

export const numpadLayout: KeyboardLayout = {
  default: [
    '{numlock} {numpaddivide} {numpadmultiply}',
    '{numpad7} {numpad8} {numpad9}',
    '{numpad4} {numpad5} {numpad6}',
    '{numpad1} {numpad2} {numpad3}',
    '{numpad0} {numpaddecimal}',
  ],
}

export const numpadEndLayout: KeyboardLayout = {
  default: ['{numpadsubtract}', '{numpadadd}', '{numpadenter}'],
}

// Merged over the library's default labels, which lack the modifier keys.
export const keyLabels: Record<string, string> = {
  // A key that types nothing in a layout: blank, and the app ignores it.
  '{none}': ' ',
  '{enter}': 'enter',
  '{controlleft}': 'ctrl',
  '{controlright}': 'ctrl',
  '{metaleft}': 'win',
  '{metaright}': 'win',
  '{altleft}': 'alt',
  '{altright}': 'alt',
  '{contextmenu}': 'menu',
  '{pageup}': 'pgup',
  '{pagedown}': 'pgdn',
  '{numlock}': 'num',
}
