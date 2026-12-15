#!/bin/sh
# Crea bistrot-helper.zip (scaricabile dal sito) dalla cartella extension/.
set -e
cd "$(dirname "$0")/.."
rm -rf /tmp/bistrot-helper && cp -r extension /tmp/bistrot-helper
rm -f bistrot-helper.zip
(cd /tmp && zip -qr - bistrot-helper) > bistrot-helper.zip
echo "bistrot-helper.zip pronto"
