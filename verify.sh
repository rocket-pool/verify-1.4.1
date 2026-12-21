#!/bin/sh
set -eu
cd "$(dirname "$0")"

git submodule update --init --checkout rocketpool
npm ci --no-audit --no-fund
(
  cd rocketpool
  npm ci --no-audit --no-fund
  ./node_modules/.bin/hardhat compile --config hardhat-deploy.config.js --force
)
node verify.js
