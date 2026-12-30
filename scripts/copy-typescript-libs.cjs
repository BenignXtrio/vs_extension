const fs = require('node:fs')
const path = require('node:path')

const source = path.join(__dirname, '..', 'node_modules', 'typescript', 'lib')
const destination = path.join(__dirname, '..', 'dist')
fs.mkdirSync(destination, { recursive: true })

for (const file of fs.readdirSync(source)) {
  if (/^lib.*\.d\.ts$/.test(file)) {
    fs.copyFileSync(path.join(source, file), path.join(destination, file))
  }
}
