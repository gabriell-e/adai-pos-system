---
name: auditar-software
description: Audita y corrige software con datos persistentes, permisos u operaciones críticas. Úsala cuando la tarea pida reproducir hallazgos, verificar cambios y preparar un traspaso con evidencia.
---

# Auditar software

Lee las instrucciones y determina qué sistemas y datos están autorizados.
Registra el estado local del código y preserva los cambios existentes.
Establece una línea base reproducible de dependencias, pruebas y servicios.

## Preparar evidencia

- Inventaría las vías de acceso a datos, procesos, red y credenciales antes
  del primer inicio. Usa una copia sintética y aislada cuando el contexto
  incluya producción. Verifica el aislamiento por configuración y rutas.
- Identifica las invariantes y escribe el resultado esperado de cada
  escenario antes de ejecutar. Conserva la línea base y los fallos
  representativos junto a los casos que pasan.
- Separa decisiones técnicas, comerciales y regulatorias. Consulta fuentes
  oficiales cuando la regla dependa del régimen aplicable. Si falta un dato
  del operador, deja el bloqueo explícito y continúa con las otras áreas.

## Implementar y revisar

- Usa pruebas en el límite real del sistema. Comprueba estado persistido
  además de códigos HTTP y distingue un cálculo indeterminado de uno cero.
- Para escrituras críticas, comprueba reintentos, actores degradados,
  concurrencia y rollback. Para recuperación, interrumpe procesos en
  fases críticas sobre directorios temporales y comprueba ambos resultados
  de la reanudación. Separa pérdida de proceso de pérdida física.
- Conserva las copias previas con sus archivos asociados cuando el motor
  los usa. Valida compatibilidad e integridad antes del reemplazo y
  nuevamente antes de reabrir.
- Inspecciona el diff integrado con foco en regresiones, ámbitos de acceso,
  pérdida de datos e informes inconsistentes. Si se autorizó una revisión
  independiente, entrégale el alcance y el código y registra sus hallazgos.

## Entregar

Deja cada hallazgo con evidencia, corrección, verificación y riesgo
residual. Distingue inspección, simulación, ejecución integrada y prueba
operativa. Entrega un plan de actualización y rollback cuando corresponda.
Aplica cambios de producción solo con autorización explícita.
