# File ownership (parallel build)

Contracts in `src/contracts/*` are shared — change only by agreement. `src/contracts/modules.ts`
pins the function signatures each side calls across the boundary.

| Owner | Paths |
|---|---|
| Claude | `src/contracts/*`, `src/engine/{tariff,nepra2026,sizing,battery,generator,appliances,payback,verify}.ts`, `src/agent/*`, `src/llm/*`, `src/db/*`, `src/app/api/agent/*`, `src/app/api/audit/*`, `src/app/api/quote/*`, `tests/*`, `evals/*`, `data/tariffs-2026.json`, `data/appliances.json` |
| Other agent | `src/sensors/*`, `src/engine/shading.ts`, `src/engine/quote.ts`, `src/sources/*`, `src/app/api/solar/*`, `src/app/api/market/*`, `src/app/**` pages + `src/components/*`, `Dockerfile`, `.env.example`, `data/prices-snapshot.json` |

Rules
- `src/engine/*` is pure: no I/O, no LLM, no `Date.now()` (pass time in). Every number the user sees comes from here.
- `src/sources/*` never throw: return fallback data with `live`/`source` set honestly.
- BYOK key arrives in `x-ai-key` header only; never persisted, never logged.
- `npm run typecheck && npm test` must pass before handing off.
