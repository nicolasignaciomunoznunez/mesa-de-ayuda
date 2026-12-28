/**
 * Registra un movimiento en el libro mayor. Se llama dentro de la misma transacción que audita:
 * si el movimiento no queda registrado, el cambio tampoco ocurre.
 */
export const record = (tx, { actorId = null, action, entity, entityId = null, details = {}, ip = null }) =>
  tx.run(
    `INSERT INTO audit_log (company_id, actor_id, action, entity, entity_id, details, ip)
     VALUES (@companyId, @actorId, @action, @entity, @entityId, @details, @ip)`,
    { companyId: tx.companyId, actorId, action, entity, entityId, details: JSON.stringify(details), ip },
  );
