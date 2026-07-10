# APO — Agent Protocol Observatory

APO es una caja negra forense para agentes IA autónomos. Captura eventos estructurados, los persiste localmente, reconstruye árboles de ejecución y produce diagnósticos sobre por qué un run salió mal.

## Objetivo del MVP

- SDK TypeScript para emitir eventos.
- Collector API local con Fastify.
- Persistencia SQLite + Prisma.
- Dashboard React para explorar runs, timeline, graph, costes y diagnóstico.
- Diagnosis engine híbrido: reglas locales primero; enriquecimiento LLM opcional vía OpenAI-compatible API.
- Adapter inicial para Hermes Agent.
- Fake agent para generar un run completo sin depender de Hermes.

## Monorepo

```text
packages/
  shared/              # esquema estándar, tipos, redacción de secretos
  sdk-js/              # cliente TypeScript para runs y eventos
  server/              # collector API + SQLite + diagnosis orchestration
  dashboard/           # UI local para inspección forense
  diagnosis-engine/    # diagnóstico por reglas + proveedor LLM opcional
  adapters/
    hermes/            # mapeo Hermes -> APO
examples/
  fake-agent/          # run de prueba end-to-end
```

## Flujo principal

1. `@apo/sdk-js` crea un run y emite eventos batch a `@apo/server`.
2. El server valida, redacta secretos y persiste runs/eventos en SQLite.
3. Cuando el run falla o termina, `@apo/diagnosis-engine` genera un reporte base por reglas.
4. Si `APO_DIAGNOSIS_BASE_URL`, `APO_DIAGNOSIS_MODEL` y `APO_DIAGNOSIS_API_KEY` existen, el reporte se enriquece con un LLM compatible con OpenAI.
5. `@apo/dashboard` consulta la API y muestra lista de runs, timeline, tool calls, memory reads, errores, costes, graph y diagnosis.

## Esquema estándar de eventos

Todos los eventos APO incluyen:

- `run_id`
- `timestamp`
- `agent_id`
- `event_type`
- `payload`
- `status`
- `parent_event_id?`
- `reasoning_summary?`
- `step_index?`
- `metadata?`

Tipos iniciales soportados:

- `run.start`
- `run.end`
- `step.start`
- `step.end`
- `tool.call`
- `memory.read`
- `decision.made`
- `error.raised`
- `cost.updated`
- `agent.spawned`
- `agent.completed`

Reglas de seguridad:

- No se guarda chain-of-thought privada.
- Solo `reasoning_summary`.
- Redacción automática para bearer tokens, API keys y secretos similares.
- `payload` y `metadata` se sanitizan antes de persistirse.

## Modelo de datos

### Run
- identidad del run
- parent/root run para subagentes
- estado global
- timestamps de inicio/fin
- metadata general

### Event
- árbol de eventos (`parentEventId`, `rootEventId`)
- tipo, status, timestamp
- campos derivados para UX/diagnóstico: `toolName`, `memoryKey`, `errorCode`, `costUsd`, `inputTokens`, `outputTokens`
- payload JSON completo ya redactado

### DiagnosisReport
- resumen ejecutivo
- qué pasó / por qué pasó
- punto de desvío
- causa del fallo
- regla preventiva
- tools inútiles
- memorias engañosas
- recomendaciones
- proveedor generador

## API HTTP del MVP

### Escritura
- `POST /v1/runs`
- `POST /v1/events/batch`

### Lectura
- `GET /health`
- `GET /v1/runs`
- `GET /v1/runs/:runId`
- `GET /v1/runs/:runId/events`
- `GET /v1/runs/:runId/graph`
- `GET /v1/runs/:runId/diagnosis`
- `POST /v1/runs/:runId/diagnosis`
- `GET /v1/runs/:runId/export`

## Diagnóstico MVP

Reglas iniciales implementadas:

- memoria leída con `freshness=stale` + fallo posterior => memoria problemática
- tool call fallido => probable causa directa
- tool call completado sin aportar al desenlace => tool inútil
- decision previa a error => punto de desvío
- run con error/fallo => recomendación y regla preventiva accionable

## Ejecución local

Ver `README.md` para el flujo exacto con un solo comando.
