import { useEffect, useRef, useState } from 'react'
import Keyboard, { type SimpleKeyboard } from 'react-simple-keyboard'
import 'react-simple-keyboard/build/css/index.css'
import './KeyboardPage.css'
import { onKeyboardLayout, onKeyboardSettings, requestKeyboardSettings, sendKey, sendLayout } from './cdpChannel.js'
import { signalPaneReady } from '../pane-channel.js'
import {
  activeLayoutList,
  arrowsLayout,
  controlLayout,
  DEFAULT_KEYBOARD_SETTINGS,
  keyLabels,
  numpadEndLayout,
  numpadLayout,
  layoutInfo,
  layoutToShow,
  supportedLayouts,
  withLayout,
} from './layout.js'

const SHIFT_KEYS = ['{shiftleft}', '{shiftright}', '{capslock}']

// The app sends this page the PC's keys too (as key events): their buttons
// light up. Only light up: with physicalKeyboardHighlightPress a PC key would
// also be sent back as a tap, and typed twice.
const HIGHLIGHT = { physicalKeyboardHighlight: true }

export default function KeyboardPage() {
  // Shifted by a tap on Shift or Caps Lock here, by a PC Shift held, or by the PC's Caps Lock.
  const [tappedShift, setTappedShift] = useState(false)
  const [heldShifts, setHeldShifts] = useState<readonly string[]>([])
  const [capsLock, setCapsLock] = useState(false)
  // The layout selected: layoutDefault until the app says which one is. Its keys are drawn, or
  // layoutDefault's for one the page has no keys for.
  const [layoutDefault, setLayoutDefault] = useState<string>(DEFAULT_KEYBOARD_SETTINGS.layoutDefault)
  const [layout, setLayout] = useState<string>(DEFAULT_KEYBOARD_SETTINGS.layoutDefault)
  // The layouts offered as buttons: the settings' ones, then each one the app reports.
  const [activeLayouts, setActiveLayouts] = useState<readonly string[]>(() =>
    activeLayoutList(DEFAULT_KEYBOARD_SETTINGS.layoutsToPreload, DEFAULT_KEYBOARD_SETTINGS.layoutDefault),
  )
  // Whether the app has said which layout is selected: the settings' default then doesn't replace it.
  const layoutReported = useRef(false)
  const layoutName = tappedShift !== (heldShifts.length > 0 !== capsLock) ? 'shift' : 'default'
  // Switching the layout redraws the buttons and drops their highlight: a held Shift is marked here instead.
  const heldTheme = heldShifts.length > 0 ? [{ class: 'keyboard-held', buttons: heldShifts.join(' ') }] : undefined

  // The five keyboards, by baseClass. A held key repeats until its keyboard sees the release, but
  // each keyboard sets document.onpointerup for a release off its keys, so only the last one set
  // sees it: a key held on another and let go elsewhere (a laser that left the key or the pane)
  // would repeat on and on. One release listener ends the hold on all of them.
  const keyboards = useRef(new Map<string, SimpleKeyboard>())
  const keep = (name: string) => (keyboard: SimpleKeyboard) => void keyboards.current.set(name, keyboard)
  useEffect(() => {
    const release = () => keyboards.current.forEach((keyboard) => keyboard.handleButtonMouseUp())
    document.addEventListener('pointerup', release)
    document.addEventListener('pointercancel', release)
    return () => {
      document.removeEventListener('pointerup', release)
      document.removeEventListener('pointercancel', release)
    }
  }, [])

  // The keys are rendered once this runs: the keyboard pane may appear.
  useEffect(signalPaneReady, [])

  // The app's layout, after the ready signal and on every change: selected, and offered if it wasn't.
  useEffect(
    () =>
      onKeyboardLayout((selected) => {
        layoutReported.current = true
        setActiveLayouts((list) => withLayout(list, selected))
        setLayout(selected)
      }),
    [],
  )

  // The settings from the app's config, asked for once the listener is there.
  useEffect(() => {
    const stop = onKeyboardSettings(({ layoutsToPreload, layoutDefault: settingsDefault }) => {
      setLayoutDefault(settingsDefault)
      setActiveLayouts((list) => activeLayoutList(layoutsToPreload, settingsDefault, layoutReported.current ? list : []))
      if (!layoutReported.current) setLayout(settingsDefault)
    })
    requestKeyboardSettings()
    return stop
  }, [])

  // The PC's keys: show the shifted characters while they type them, so those light up.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const down = event.type === 'keydown'
      if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
        const button = `{${event.code.toLowerCase()}}`
        setHeldShifts((held) => (down ? (held.includes(button) ? held : [...held, button]) : held.filter((b) => b !== button)))
      }
      else if (event.code === 'CapsLock' && down && !event.repeat) setCapsLock((on) => !on)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
    }
  }, [])

  // A layout change is sent, not a key: sendLayout('gb') (cdpChannel.ts) tells
  // the app the keyboard layout is now "gb", and nothing is typed. The page
  // selects it at once; the app then confirms it like any other change.
  const chooseLayout = (name: string) => {
    setLayout(name)
    sendLayout(name)
  }

  const handleKeyPress = (button: string) => {
    sendKey(button)
    if (SHIFT_KEYS.includes(button)) setTappedShift((on) => !on)
  }

  return (
    <div className="keyboard-page">
      <div className="keyboard">
        <Keyboard
          baseClass="keyboard-main"
          keyboardRef={keep('keyboard-main')}
          layout={supportedLayouts[layoutToShow(layout, layoutDefault)]}
          layoutName={layoutName}
          buttonTheme={heldTheme}
          display={keyLabels}
          mergeDisplay
          {...HIGHLIGHT}
          onKeyPress={handleKeyPress}
        />
        <div className="keyboard-navigation">
          <Keyboard
            baseClass="keyboard-control"
            keyboardRef={keep('keyboard-control')}
            layout={controlLayout}
            display={keyLabels}
            mergeDisplay
            {...HIGHLIGHT}
            onKeyPress={sendKey}
          />
          <Keyboard
            baseClass="keyboard-arrows"
            keyboardRef={keep('keyboard-arrows')}
            layout={arrowsLayout}
            {...HIGHLIGHT}
            onKeyPress={sendKey}
          />
        </div>
        <div className="keyboard-numeric">
          <Keyboard
            baseClass="keyboard-numpad"
            keyboardRef={keep('keyboard-numpad')}
            layout={numpadLayout}
            display={keyLabels}
            mergeDisplay
            {...HIGHLIGHT}
            onKeyPress={sendKey}
          />
          <Keyboard
            baseClass="keyboard-numpad-end"
            keyboardRef={keep('keyboard-numpad-end')}
            layout={numpadEndLayout}
            {...HIGHLIGHT}
            onKeyPress={sendKey}
          />
        </div>
      </div>
      {/* The layouts offered: the selected one pressed; a click selects one. */}
      <div className="keyboard-layouts">
        {activeLayouts.map((name) => (
          <button
            key={name}
            type="button"
            className="keyboard-layout"
            aria-pressed={name === layout}
            title={layoutInfo[name]?.description ?? name}
            onClick={() => chooseLayout(name)}
          >
            {name}
          </button>
        ))}
        <span className="keyboard-status">
          Layout: {layoutInfo[layout]?.description ?? layout} ({layout})
        </span>
      </div>
    </div>
  )
}
