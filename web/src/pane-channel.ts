declare global {
  interface Window {
    // Added by the app on every page (CDP bindings), so absent in a normal browser.
    // Each must be called with exactly one string, or it throws.
    /** Tells the app the page has drawn what its pane should first show. */
    xr_pane_ready?: (payload: string) => void
    /** Closes, hides or shows the page's own pane: {"type":"close"|"hide"|"show"} (src/paneMessage.ts). */
    xr_pane?: (payload: string) => void
  }
}

/**
 * Tells the app the page is ready to be seen, after the next two frames, so
 * what has been rendered by then is painted. The pane waits for this before
 * it appears (reveal "page-signal"). Harmless in a normal browser, which has
 * no binding.
 */
export function signalPaneReady() {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (typeof window.xr_pane_ready === 'function') window.xr_pane_ready('ready')
    }),
  )
}

function sendPaneMessage(type: 'close' | 'hide' | 'show') {
  if (typeof window.xr_pane !== 'function') {
    console.warn(`xr_pane is missing, pane not told to ${type}`)
    return
  }
  window.xr_pane(JSON.stringify({ type }))
}

/** Closes this page's pane. The app resets the page (about:blank) and keeps it for the next pane, so nothing runs here after this. */
export function closePane() {
  sendPaneMessage('close')
}

/** Takes this page's pane out of the scene. The page keeps running with its state (no frames are sent), so it can call showPane later. */
export function hidePane() {
  sendPaneMessage('hide')
}

/** Brings this page's hidden pane back; nothing if it is shown. */
export function showPane() {
  sendPaneMessage('show')
}
