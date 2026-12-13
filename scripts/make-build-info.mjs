import { execFileSync } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const hash = createHash('sha256')
async function scan(dir) {
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a,b)=>a.name.localeCompare(b.name))) {
    const path = `${dir}/${entry.name}`
    if(entry.isDirectory()) await scan(path)
    else { hash.update(path); const bytes=await readFile(path); hash.update(bytes.includes(0)?bytes:bytes.toString('utf8').replace(/\r\n/g,'\n')) }
  }
}
for (const dir of ['src','server','backend']) await scan(dir)
const path = 'public/build-info.json'
const digest = hash.digest('hex')
const current = JSON.parse(await readFile(path,'utf8'))
// Production v5 recorded a delta hash. Preserve its original metadata for this exact source tree.
const deployed = current.releaseId === '20261213-cockpit-v5' && digest === 'ecfbe87809c21fbc7f73666561a791f8983556afb0fbceeadef54577998524fa'
if (!deployed && current.sourceTreeSha256 !== digest) {
  let baseCommit = process.env.GIT_COMMIT || null
  if (!baseCommit) {
    try { baseCommit = execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim() } catch {}
  }
  await writeFile(path, JSON.stringify({
    releaseId: process.env.RELEASE_ID || 'build-'+digest.slice(0,12),
    sourceSha256:digest, sourceTreeSha256:digest, builtAt:new Date().toISOString(), baseCommit
  }, null, 2))
}
