import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import './landing.css'
import { Landing, appUrl } from './Landing'
import { Roadmap } from './Roadmap'
import { Litepaper } from './Litepaper'
import { landingPage } from '../lib/roadmap'

const page = landingPage(location.pathname)
if (page === 'roadmap') document.title = 'Roadmap · TWO FACED'
if (page === 'litepaper') document.title = 'Litepaper · TWO FACED'
createRoot(document.getElementById('root')!).render(<StrictMode>{page === 'roadmap' ? <Roadmap appHref={appUrl()} /> : page === 'litepaper' ? <Litepaper appHref={appUrl()} /> : <Landing />}</StrictMode>)
