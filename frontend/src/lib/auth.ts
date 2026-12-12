import { betterAuth } from 'better-auth'
import { APIError } from 'better-auth/api'
import { Pool } from 'pg'

const isProduction = process.env.NODE_ENV === 'production'
const isBuildPhase = process.env.NEXT_PHASE === 'phase-production-build'
const authSecret = process.env.BETTER_AUTH_SECRET || ''
const dbUrl = process.env.DATABASE_URL || ''

if (
  isProduction &&
  !isBuildPhase &&
  (!authSecret || authSecret === 'tunorth-newtea-super-secret-key-2026-phase1')
) {
  throw new Error('BETTER_AUTH_SECRET must be set to a strong secret in production')
}

if (isProduction && !isBuildPhase && !dbUrl) {
  throw new Error('DATABASE_URL must be set in production')
}

const allowedAuthEmails = (process.env.ALLOWED_AUTH_EMAILS || '')
  .split(',')
  .map((e) => e.trim().toLowerCase())
  .filter(Boolean)

const globalForPg = globalThis as unknown as { newteaAuthPool?: Pool }
const authPool =
  globalForPg.newteaAuthPool ||
  new Pool({
    connectionString:
      dbUrl || 'postgres://tea_user:tea_password@localhost:5432/tunorth-tea_db?sslmode=disable',
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000
  })

if (!isProduction) {
  globalForPg.newteaAuthPool = authPool
}

const productionTrustedOrigins = [
  'https://tea.tn.ac.th',
  'http://192.168.165.11:8010'
]
const devTrustedOrigins = [
  ...productionTrustedOrigins,
  'http://tea.local',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:8010',
  'http://127.0.0.1:8010'
]

export const auth = betterAuth({
  secret: authSecret || 'tunorth-newtea-super-secret-key-2026-phase1',
  baseURL: process.env.BETTER_AUTH_URL || 'http://localhost:3000',
  trustedOrigins: isProduction ? productionTrustedOrigins : devTrustedOrigins,
  database: authPool,
  emailAndPassword: {
    enabled: true,
    disableSignUp: true
  },
  socialProviders: {
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID || '',
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
      enabled: Boolean(process.env.GOOGLE_CLIENT_ID),
      prompt: 'select_account',
      hd: 'tn.ac.th'
    }
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const email = (user.email || '').trim().toLowerCase()
          const isSchoolDomain = email.endsWith('@tn.ac.th')
          const isAllowlisted = allowedAuthEmails.includes(email)
          if (!isSchoolDomain && !isAllowlisted) {
            throw new APIError('FORBIDDEN', {
              message: 'อนุญาตให้เข้าใช้งานเฉพาะบัญชีอีเมลโรงเรียน (@tn.ac.th) เท่านั้น'
            })
          }
          return {
            data: {
              ...user,
              email
            }
          }
        }
      }
    }
  },
  user: {
    fields: {
      emailVerified: 'email_verified',
      createdAt: 'created_at',
      updatedAt: 'updated_at'
    },
    additionalFields: {
      role: {
        type: 'string',
        required: false,
        defaultValue: 'TEACHER',
        input: false
      },
      department: {
        type: 'string',
        required: false,
        input: false
      }
    }
  },
  session: {
    fields: {
      userId: 'user_id',
      expiresAt: 'expires_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      ipAddress: 'ip_address',
      userAgent: 'user_agent'
    }
  },
  account: {
    fields: {
      userId: 'user_id',
      accountId: 'account_id',
      providerId: 'provider_id',
      accessToken: 'access_token',
      refreshToken: 'refresh_token',
      idToken: 'id_token',
      accessTokenExpiresAt: 'access_token_expires_at',
      refreshTokenExpiresAt: 'refresh_token_expires_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at'
    }
  },
  verification: {
    fields: {
      expiresAt: 'expires_at',
      createdAt: 'created_at',
      updatedAt: 'updated_at'
    }
  }
})
