# `@fireguard/shared`

Paquete privado con reglas puras compartidas por las aplicaciones Fireguard360. No registra ni persiste los valores que recibe.

## Utilidades

| Función                                 | Comportamiento                                                                                                                                                                                    |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `isValidChileanRut(value)`              | Valida el dígito verificador módulo 11; acepta RUT con o sin puntos, requiere guion y trata `K` sin distinguir mayúsculas. Devuelve `false` ante texto mal formado o valores que no sean cadenas. |
| `formatChileanRut(value)`               | Devuelve el RUT validado en formato `12.345.678-5`; lanza `RangeError` si el valor no es válido.                                                                                                  |
| `formatClp(amount)`                     | Formatea pesos enteros, por ejemplo `$19.990`, `$0` y `-$19.990`. Lanza `RangeError` si no recibe un entero seguro.                                                                               |
| `calculateStraightLineBookValue(input)` | Calcula el valor contable lineal con piso en el valor residual; no redondea el resultado matemático.                                                                                              |

`StraightLineDepreciationInput` usa `acquisitionCostClp`, `residualValueClp`, `elapsedMonths` y `usefulLifeMonths`. Los importes y períodos deben ser enteros seguros; costo y residual no pueden ser negativos, el residual no puede exceder el costo, la vida útil debe ser positiva y los meses transcurridos no pueden ser negativos.

La valorización sigue la fórmula del plan: `max(residualValueClp, acquisitionCostClp * (1 - elapsedMonths / usefulLifeMonths))`. Los meses transcurridos posteriores a la vida útil mantienen el valor residual.
