/**
 * The virtual keyboard page for an app's own React client: render KeyboardPage
 * (the default export, so React.lazy takes the module as is) on the path the
 * keyboard pane opens. Its CSS comes with it. The page talks to the app over
 * the cdp_keyboard_channel and xr_pane_ready bindings that every PageView
 * adds; in a normal browser it shows and does nothing else.
 *
 * The channel functions are here too, for an app that draws a keyboard of its own.
 * Needs react, react-dom and react-simple-keyboard in the app.
 */
export { default, default as KeyboardPage } from './keyboard/KeyboardPage.js'
export {
  onKeyboardLayout,
  onKeyboardSettings,
  requestKeyboardSettings,
  sendKey,
  sendLayout,
  type KeyboardSettings,
} from './keyboard/cdpChannel.js'
