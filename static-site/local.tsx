import { createRoot } from 'react-dom/client'
import { ShortPhrases } from '../app/short-phrases'
import '../app/globals.css'
import '../app/short-phrases.css'

createRoot(document.getElementById('root')!).render(<ShortPhrases />)
