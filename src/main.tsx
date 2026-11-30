import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import LootApp from './LootApp'
import './styles.css'
ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode>{location.pathname.startsWith('/loot') ? <LootApp /> : <App />}</React.StrictMode>)
