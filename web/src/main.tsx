import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App.tsx'

try {
  const theme = localStorage.getItem('theme')
  if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme
} catch { /* A browser may refuse. Then the system decides. */ }
// Now, because a font that arrives with the first document would move the quote away from its row.
for (const font of document.fonts) font.load().catch(() => {})

createRoot(document.getElementById('root')!).render(<App />)
