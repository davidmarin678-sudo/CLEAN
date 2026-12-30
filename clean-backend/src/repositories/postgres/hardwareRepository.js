/**
 * Adaptador PostgreSQL de HardwarePort (snapshot 1:1 por sanitización, D4).
 */

export async function insert(client, data) {
  const result = await client.query(
    `INSERT INTO hardware_info
       (sanitizacion_id, tipo_disco, fabricante, modelo, serial,
        capacidad_bytes, firmware, telemetria)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
     RETURNING id, sanitizacion_id, tipo_disco, modelo, serial`,
    [
      data.sanitizacionId,
      data.tipoDisco,
      data.fabricante ?? null,
      data.modelo ?? null,
      data.serial ?? null,
      data.capacidadBytes ?? null,
      data.firmware ?? null,
      JSON.stringify(data.telemetria ?? {}),
    ],
  );
  return result.rows[0];
}
