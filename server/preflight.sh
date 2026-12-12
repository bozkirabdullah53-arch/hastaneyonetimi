#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
cert=certs/fullchain.pem
key=certs/privkey.pem
test -s "$cert" || { echo 'Missing certs/fullchain.pem'; exit 1; }
test -s "$key" || { echo 'Missing certs/privkey.pem'; exit 1; }
openssl x509 -in "$cert" -noout -checkhost hastane.mesemtakip.tr
openssl x509 -in "$cert" -noout -checkend 86400
cert_pub=$(openssl x509 -in "$cert" -pubkey -noout | openssl pkey -pubin -outform DER | openssl sha256)
key_pub=$(openssl pkey -in "$key" -pubout -outform DER | openssl sha256)
test "$cert_pub" = "$key_pub" || { echo 'Certificate and private key do not match'; exit 1; }
echo 'Standalone HTTPS certificate preflight passed.'
