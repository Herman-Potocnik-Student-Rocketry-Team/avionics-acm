import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './ui/shell/App'
import './ui/styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
