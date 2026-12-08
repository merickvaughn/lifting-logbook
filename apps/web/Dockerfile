# syntax=docker/dockerfile:1

# ── Stage 1: installer ──────────────────────────────────────────────────────
# Run turbo prune to produce a minimal workspace snapshot containing only the
# packages needed by @lifting-logbook/web and their transitive dependencies.
FROM node:20.11.1-alpine AS installer
WORKDIR /app

COPY . .
# Pinned to an exact version: this runs before `npm ci` (node_modules is dockerignored
# here), so a bare `npx turbo` has no local install to prefer and always fetches whatever
# the registry currently tags "latest" — independent of the "turbo" version locked in
# package-lock.json. Keep this pin in sync with the locked version. See #674.
RUN npx turbo@2.9.3 prune --scope=@lifting-logbook/web --docker

# ── Stage 2: builder ─────────────────────────────────────────────────────────
# Install only the pruned dependency set, then compile and build Next.js.
FROM node:20.11.1-alpine AS builder
WORKDIR /app

# Copy package manifests first for better layer caching.
COPY --from=installer /app/out/json/ .
COPY --from=installer /app/out/package-lock.json ./package-lock.json
RUN npm ci

# Copy full source and build.
COPY --from=installer /app/out/full/ .
# tsconfig.base.json lives at the repo root and is not a workspace package, so
# turbo prune --docker does not include it in out/full/. packages/types (a
# dependency of web) extends ../../tsconfig.base.json and fails with TS5083
# without this explicit copy.
COPY --from=installer /app/tsconfig.base.json ./tsconfig.base.json
# No NEXT_PUBLIC_* build-args: public config (API URL, Clerk publishable key, default
# program) is injected at RUNTIME, not baked into the bundle at build time. This is what
# restores the single build-once / promote-everywhere image (#396 / ADR-028, superseding
# ADR-025's per-env builds). The runtime values are supplied by the deploy step's
# --set-env-vars / --update-secrets and read by the root layout at request time.
RUN npx turbo run build --filter=@lifting-logbook/web

# Build-time guard for #407 / #409: the staging deploy smoke probes /livez
# and /api/healthz; both routes must reach the standalone output the runner
# stage copies in. If they're missing here, the image will 404 in production
# and the Deploy workflow stalls at the staging gate. Failing the build
# instead surfaces the regression at image-build time on every workflow
# (staging.yml PR builds and deploy.yml main builds), not after a 3-minute
# smoke timeout.
#
# Probe path is /livez (Kubernetes liveness convention), NOT /healthz —
# Google Frontend on Cloud Run intercepts /healthz before requests reach
# the container regardless of what the image contains. See #409 for the
# diagnostic chain that proved this.
#
# Path layout is Next.js App Router with `output: standalone` (currently
# Next 16.2.4). If a future Next.js upgrade flattens route handlers from
# `app/<route>/route.js` directories to flat files, update this guard rather
# than trusting a false-positive trip.
RUN test -d /app/apps/web/.next/standalone/apps/web/.next/server/app/livez \
 && test -d /app/apps/web/.next/standalone/apps/web/.next/server/app/api/healthz \
 || (echo "ERROR (#407/#409): required liveness/readiness routes missing from .next/standalone build" && \
     ls -la /app/apps/web/.next/standalone/apps/web/.next/server/app && exit 1)

# Manifest-level guard (#409). Asserts that both pre-standalone and
# standalone app-paths-manifest.json list both probe routes. Manifest
# presence is necessary but not sufficient — the GFE-intercepts-/healthz
# case in #409 had the route in the manifest yet still 404'd at runtime,
# which is why the route was renamed. This guard catches any future
# trace-pruning regression at build time.
RUN <<'BASH'
node -e '
  const fs = require("fs");
  const paths = [
    "/app/apps/web/.next/server/app-paths-manifest.json",
    "/app/apps/web/.next/standalone/apps/web/.next/server/app-paths-manifest.json",
  ];
  const required = ["/livez/route", "/api/healthz/route"];
  let failed = false;
  for (const p of paths) {
    if (!fs.existsSync(p)) {
      console.error("ERROR (#409): missing manifest " + p);
      failed = true; continue;
    }
    const m = JSON.parse(fs.readFileSync(p, "utf8"));
    for (const r of required) {
      if (!(r in m)) {
        console.error("ERROR (#409): " + p + " missing route " + r);
        failed = true;
      }
    }
  }
  if (failed) process.exit(1);
  console.log("OK (#409): both manifests list /livez/route and /api/healthz/route");
'
BASH

# ── Stage 3: runner ──────────────────────────────────────────────────────────
# Minimal production image using Next.js standalone output.
FROM node:20.11.1-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

# Deployment identity (#671): baked in at build time rather than injected at
# deploy time, since a git SHA is a property of the build, not the
# environment — it never differs across staging/prod for a given image, so
# unlike the runtime-injected config in lib/public-config.ts (ADR-028) it's
# safe to bake in here. Declared only in this final stage so it never
# invalidates the installer/builder stages' cache.
ARG GIT_SHA=unknown
ENV GIT_SHA=$GIT_SHA
# Shown with the SHA on /settings (#1878). Empty is fine: the page then shows
# the commit alone, as it does for staging.yml's pull request builds.
ARG COMMIT_DATE=
ENV COMMIT_DATE=$COMMIT_DATE

# Non-root user for security.
RUN addgroup --system --gid 1001 nodejs \
 && adduser  --system --uid 1001 --ingroup nodejs nextjs

# Copy Next.js standalone output and static assets.
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/public ./apps/web/public

USER nextjs

EXPOSE 3001
ENV PORT=3001
CMD ["node", "apps/web/server.js"]
