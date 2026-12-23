import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const dbPath = process.env.DATABASE_PATH || path.resolve(__dirname, '..', 'data', 'biubiu.db')
const count = Math.min(500, Math.max(1, Number.parseInt(process.argv[2] || '1', 10) || 1))

function createCode() {
  const bytes = randomBytes(8)
  let chars = ''
  for (let i = 0; i < 8; i += 1) {
    chars += ALPHABET[bytes[i] % ALPHABET.length]
  }
  return `ECHO-${chars.slice(0, 4)}-${chars.slice(4, 8)}`
}

const db = new DatabaseSync(dbPath)
const insert = db.prepare('INSERT INTO activation_links (token) VALUES (?)')
const codes = []
for (let i = 0; i < count; i += 1) {
  const code = createCode()
  insert.run(code)
  codes.push(code)
}
db.close()

console.log(`已生成 ${codes.length} 个注册码：`)
for (const code of codes) {
  console.log(`  ${code}`)
}
