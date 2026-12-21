import { apiBase } from './api-base.mjs'
import { bundle } from './bundle.mjs'

await bundle(apiBase(process.env.VITE_API_BASE || undefined), 'dist/web', 'dist/extension')
