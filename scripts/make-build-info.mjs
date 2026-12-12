import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const hash = createHash('sha256')
async function scan(dir) {
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a,b)=>a.name.localeCompare(b.name))) {
    const path = `${dir}/${entry.name}`
    if(entry.isDirectory()) await scan(path)
    else { hash.update(path); hash.update(await readFile(path)) }
  }
}
for (const dir of ['src','server','backend']) await scan(dir)
await writeFile('public/build-info.json', JSON.stringify({ releaseId: '20261212-data-preservation-v1', sourceSha256: hash.digest('hex'), builtAt: new Date().toISOString(), baseCommit: '612424658654b053a0f0dea103153e951726cb33' }, null, 2))
