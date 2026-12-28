# Eleven Towers

A tower-building sim (11T for short). Phase 1 prototype: one tower, six unit types, noise and mood, and a day cycle, on the web.

Play it: https://eleventowers.vercel.app

## Run it

```bash
npm install
npm run dev
```

Then open http://localhost:5183.

```bash
npm test         # simulation rules
npm run build    # type-check and production build
```

## Layout

- `src/sim` — the game rules, in plain TypeScript with no drawing or browser code. Every balance number is in `src/sim/defs.ts`.
- `src/render` — the tower, drawn with PixiJS.
- `src/ui` — top bar, build tray, inspector and hints.
- `tests` — rule tests (Vitest).

Features unlock one at a time as you play (`src/sim/onboarding.ts`), each with a hint that never blocks (`src/ui/hints.ts`). The game saves to the browser; "Start over" is in the menu at the top right.

## Deploy

Every push to `main` deploys to https://eleventowers.vercel.app through Vercel's GitHub connection. To deploy by hand instead:

```bash
npx vercel deploy --prod
```
