#!/bin/sh
set -eu
export STUDIO_SETTINGS_PASSWORD="$(node -p "require('node:crypto').randomUUID()")"
export COMPOSE_PROJECT_NAME="studioqa$(node -p "require('node:crypto').randomBytes(6).toString('hex')")"
export STUDIO_PORT=0 STUDIO_LOW_RESOURCE=1 STUDIO_CREDENTIAL_KEY=''
echo "$COMPOSE_PROJECT_NAME"
compose(){ docker compose -f compose.yaml -p "$COMPOSE_PROJECT_NAME" "$@"; }
compose config --quiet
compose build
trap 'compose down' EXIT
compose up -d --wait --wait-timeout 120
compose ps
export QA_BASE="http://$(compose port studio 4173)"
node scripts/check-deployment.mjs
compose restart
compose up -d --wait --wait-timeout 120
export QA_BASE="http://$(compose port studio 4173)"
node scripts/check-deployment.mjs reopen
compose logs --tail=100 | awk '/Agentic Studio running/{print "startup observed"} /Error:/{print "error detected";bad=1} END{exit bad}'
