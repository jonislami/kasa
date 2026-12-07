import React from 'react'
import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthProvider } from '@/app/AuthProvider'
import { setDayFirstDates } from '@/components/ui'
import { App } from './App'
import '@/index.css'
import './theme.css'

// the program's own denser, flatter design system (theme.css), not shared with the till app
document.documentElement.classList.add('acc')
// every date field is day.month.year (07.12.2026), whatever language Windows or the browser is set to
setDayFirstDates()

// "KontoSef Kontabilist" – the accountant's own program (web + Windows). Same database as KontoSef,
// its own entry point (kontabilist.html), build (vite.kontabilist.config.ts) and installer.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
    mutations: { networkMode: 'always' },
  },
})

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
)
