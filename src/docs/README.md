# Hedhop — recorre el código en este orden

El framework se lee de arriba a abajo. Cada carpeta tiene un único rol.

1. `entries/` — las tres entradas reales: `rsc.tsx`, `ssr.tsx`, `client.tsx`.
2. `src/index.ts` + `src/public/` — la superficie pública (root, client, server, vite, data, components).
3. `src/router/` — DSL de rutas (`define.ts`) y motor de matching/carga (`engine.tsx`).
4. `src/request/` — contexto de petición (page context + lifecycle) y middleware.
5. `src/rendering/` — transformación del stream SSR (`doctype.ts`).
6. `src/navigation/` — navegación de cliente (NO matching): `navigate`, delegador, params.
7. `src/hydration/` — islas y estrategias de hidratación.
8. `src/data/` — caché y queries.
9. `src/config/` — schema zod, tipo público, defaults y carga de `hedhop.config.ts`.
10. `src/ui/` + `src/hooks/` — componentes y hooks públicos.
11. `src/integrations/` — plugin de Vite y adapters de despliegue.

El recorrido completo, con el flujo de una petición, está en [`../../ARCHITECTURE.md`](../../ARCHITECTURE.md).
