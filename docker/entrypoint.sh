#!/bin/sh
set -e

echo "Running Prisma schema sync / migrations..."
npx prisma migrate deploy || npx prisma db push --skip-generate

echo "Starting Joyous Industries CRM..."
exec node server.js
