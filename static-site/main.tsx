import { createRoot } from 'react-dom/client'
import Studio from '../app/studio'
import { translateDirect } from '../lib/voice-service'
import '../app/globals.css'

createRoot(document.getElementById('root')!).render(
  <Studio directBailian={translateDirect} />,
)
