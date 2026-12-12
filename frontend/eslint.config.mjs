import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTs from 'eslint-config-next/typescript'

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    'public/pdf.worker.min.mjs'
  ]),
  {
    rules: {
      semi: ['error', 'never'],
      'react-hooks/set-state-in-effect': 'error',
      'react-hooks/preserve-manual-memoization': 'error',
      // Dynamic /uploads/ branding/attachments and blob: PP5 print pages cannot use next/image optimization
      '@next/next/no-img-element': 'off'
    }
  }
])
