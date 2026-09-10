import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/app.css'
import { Gallery } from './Gallery.js'

/**
 * The entry point. `UI-002` replaces `<Gallery>` with the app shell and routing; until
 * then this renders the three reference components against real production values, which
 * is what makes `UI-001` inspectable rather than only tested.
 */
const root = document.getElementById('root')
if (root === null) throw new Error('#root is missing from index.html')
createRoot(root).render(<StrictMode><Gallery /></StrictMode>)
