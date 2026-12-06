declare global {
  interface Window {
    // Added by Puppeteer through a CDP binding, so it's absent in a normal browser.
    cdp_keyboard_channel?: (payload: string) => void
  }
}

/**
 * Asks the app to take this keyboard layout (an XKB name: "us", "ru",
 * "de(nodeadkeys)") as the one selected, as if the desktop had switched: the
 * app's layout switcher tells its subscribers, and the panes see the new
 * layout. The desktop's own layout is not switched, and the next switch there
 * overrides this. Harmless in a normal browser, which has no binding.
 */
export function sendLayout(layout: string) {
  if (typeof window.cdp_keyboard_channel !== 'function') {
    console.warn(`cdp_keyboard_channel is missing, layout not sent: ${layout}`)
    return
  }
  window.cdp_keyboard_channel(JSON.stringify({ type: 'layout', layout }))
  console.log(`cdp_keyboard_channel called with layout: ${layout}`)
}

/**
 * Calls the listener with each keyboard layout the app says is selected now
 * (an XKB name, maybe one the page doesn't have): HeadlessPage's
 * showKeyboardLayout dispatches this event, after the page signals it is
 * ready and on every change. Returns what removes the listener.
 */
export function onKeyboardLayout(listener: (layout: string) => void): () => void {
  const handler = (event: Event) => {
    const layout: unknown = (event as CustomEvent).detail
    if (typeof layout === 'string') listener(layout)
  }
  window.addEventListener('xr-keyboard-layout', handler)
  return () => window.removeEventListener('xr-keyboard-layout', handler)
}

/** The keyboard settings the app gives this page: the settings file's inputs.layoutsToPreload and inputs.layoutDefault. */
export interface KeyboardSettings {
  layoutsToPreload: string[]
  layoutDefault: string
}

/**
 * Asks the app for this page's keyboard settings: the answer comes to
 * onKeyboardSettings. In a normal browser (no binding) nothing comes, and the
 * page keeps its own defaults.
 */
export function requestKeyboardSettings() {
  if (typeof window.cdp_keyboard_channel !== 'function') {
    console.warn('cdp_keyboard_channel is missing, keyboard settings not asked for')
    return
  }
  window.cdp_keyboard_channel(JSON.stringify({ type: 'settings' }))
}

/** Calls the listener with the app's answer to requestKeyboardSettings (HeadlessPage's showKeyboardSettings). Returns what removes it. */
export function onKeyboardSettings(listener: (settings: KeyboardSettings) => void): () => void {
  const handler = (event: Event) => {
    const settings = (event as CustomEvent).detail as Partial<KeyboardSettings> | null
    if (Array.isArray(settings?.layoutsToPreload) && typeof settings.layoutDefault === 'string') {
      listener({ layoutsToPreload: settings.layoutsToPreload, layoutDefault: settings.layoutDefault })
    }
  }
  window.addEventListener('xr-keyboard-settings', handler)
  return () => window.removeEventListener('xr-keyboard-settings', handler)
}

export function sendKey(key: string) {
  if (typeof window.cdp_keyboard_channel !== 'function') {
    console.warn(`cdp_keyboard_channel is missing, key not sent: ${key}`)
    return
  }
  window.cdp_keyboard_channel(JSON.stringify({ status: 'success', key }))
  console.log(`cdp_keyboard_channel called with key: ${key}`)
}
