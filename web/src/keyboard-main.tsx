// The prebuilt keyboard page (dist/keyboard-page): KeyboardPage on its own, served by mountKeyboardPage.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import KeyboardPage from './keyboard/KeyboardPage.js'

createRoot(document.querySelector<HTMLDivElement>('#root')!).render(
  <StrictMode>
    <KeyboardPage />
  </StrictMode>,
)
