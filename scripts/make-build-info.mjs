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
await writeFile('public/build-info.json', JSON.stringify({ releaseId: '20261212-operations-v1', sourceSha256: hash.digest('hex'), builtAt: new Date().toISOString(), baseCommit: '4548d97090932b6ac4848126ecd99b07ce193cc5' }, null, 2))
