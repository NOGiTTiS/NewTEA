import { Pool } from 'pg'
import { randomBytes, scryptSync } from 'crypto'

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ||
    'postgres://tea_user:tea_password@localhost:5432/tunorth-tea_db?sslmode=disable'
})

function hashScryptPassword(password: string): string {
  const salt = randomBytes(16).toString('hex')
  const key = scryptSync(password.normalize('NFKC'), salt, 64, {
    N: 16384,
    r: 16,
    p: 1,
    maxmem: 128 * 1024 * 1024
  })
  return `${salt}:${key.toString('hex')}`
}

async function seedAdmin() {
  console.log('🚀 เริ่มต้นกระบวนการ Seed บัญชีผู้ดูแลระบบสูงสุด (SUPER_ADMIN)...')

  try {
    const adminEmail = (process.env.INITIAL_ADMIN_EMAIL || 'admin@tn.ac.th').trim().toLowerCase()
    const adminPassword = process.env.INITIAL_ADMIN_PASSWORD || ''
    const adminName = 'ผู้ดูแลระบบสูงสุด NewTEA (Super Admin)'

    const checkAdmin = await pool.query(
      'SELECT id, email, role FROM "user" WHERE email = $1',
      [adminEmail]
    )

    if (checkAdmin.rows.length === 0) {
      if (!adminPassword) {
        throw new Error('กรุณากำหนด INITIAL_ADMIN_PASSWORD ใน environment variable ก่อนสร้างบัญชี SUPER_ADMIN')
      }
      const userId = crypto.randomUUID()
      const accountId = crypto.randomUUID()
      const passwordHash = hashScryptPassword(adminPassword)
      const now = new Date()

      await pool.query(
        'INSERT INTO "user" (id, name, email, email_verified, role, department, created_at, updated_at) VALUES ($1, $2, $3, true, $4, $5, $6, $7)',
        [userId, adminName, adminEmail, 'SUPER_ADMIN', 'ฝ่ายวิชาการ', now, now]
      )
      await pool.query(
        'INSERT INTO "account" (id, user_id, account_id, provider_id, password, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [accountId, userId, userId, 'credential', passwordHash, now, now]
      )
      console.log(`✅ สร้างบัญชี SUPER_ADMIN (${adminEmail}) สำเร็จ`)
    } else {
      await pool.query('UPDATE "user" SET role = $1 WHERE email = $2', [
        'SUPER_ADMIN',
        adminEmail
      ])
      console.log(`🛡️ อัปเดตสิทธิ์ SUPER_ADMIN ให้กับ ${adminEmail} เรียบร้อยแล้ว (คงรหัสผ่านเดิม)`)
    }

    const allSuperAdmins = await pool.query(
      'SELECT id, email, name, role FROM "user" WHERE role = $1 ORDER BY name',
      ['SUPER_ADMIN']
    )
    console.table(allSuperAdmins.rows)
  } catch (error) {
    console.error('❌ เกิดข้อผิดพลาดในการ Seed บัญชีผู้ดูแลระบบสูงสุด:', error)
    process.exit(1)
  } finally {
    await pool.end()
  }
}

seedAdmin().catch(console.error)
