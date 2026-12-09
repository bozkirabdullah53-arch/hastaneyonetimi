import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const compose=await readFile(new URL('../docker-compose.server.yml',import.meta.url),'utf8')
const role=await readFile(new URL('../backend/init-runtime-role.sh',import.meta.url),'utf8')
const api=await readFile(new URL('../server/index.js',import.meta.url),'utf8')
const caddy=await readFile(new URL('../deploy/Caddyfile.hastane.example',import.meta.url),'utf8')
assert.match(compose,/hospital-internal:[\s\S]*?internal: true/,'database network stays private')
assert.doesNotMatch(compose,/hospital-db:[\s\S]*?ports:/,'database has no published port')
assert.match(compose,/DATABASE_URL: \$\{DATABASE_URL:\?Set DATABASE_URL with least-privilege runtime role\}/,'API requires a runtime role URL')
assert.match(compose,/read_only: true/,'containers use read-only root filesystems')
assert.match(role,/grant select,insert on record_revisions/,'API can append but not rewrite revisions')
assert.doesNotMatch(role,/grant .* update,delete .* record_revisions/i,'API cannot update/delete revision history')
assert.match(api,/origin_not_allowed/,'API validates cross-site POST origin')
assert.match(api,/httpOnly: true, secure: true, sameSite: 'strict'/,'refresh cookie is protected')
assert.match(compose,/8443:443/,'hospital TLS listener is isolated on 8443')
assert.doesNotMatch(compose,/isg-suite_default/,'hospital stack does not join the ISG Suite network')
assert.match(caddy,/tls \/run\/certs\/fullchain\.pem \/run\/certs\/privkey\.pem/,'standalone host requires a valid certificate')
console.log('VDS deployment checks passed: private DB network, no DB port, runtime role, read-only containers, append-only history, secure cookies.')
