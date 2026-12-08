import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabaseConfigured = Boolean(url && anonKey && !url.includes('YOUR_PROJECT_ID'))
export const demoMode = import.meta.env.MODE === 'demo' && import.meta.env.VITE_ENABLE_LOCAL_DEMO === 'true'
export const demoAvailable = import.meta.env.DEV && import.meta.env.VITE_ENABLE_LOCAL_DEMO === 'true'
export const GLOBAL_ADMIN_EMAIL = 'abdullahbozkir@gmail.com'
export const supabase = supabaseConfigured
  ? createClient(url, anonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null
