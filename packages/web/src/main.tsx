import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/app.css'
import { BrowserRouter } from 'react-router-dom'
import { App } from './App.js'

/**
 * The entry point.
 *
 * `BrowserRouter` and not `HashRouter`: `DEPLOYMENT.md §4` serves the SPA from nginx with
 * a `try_files` fallback, so real paths work and `PRD.md §5.3`'s routes are linkable and
 * bookmarkable. A hash router would make every URL in the product carry a `#`.
 */
const root = document.getElementById('root')
if (root === null) throw new Error('#root is missing from index.html')
createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
