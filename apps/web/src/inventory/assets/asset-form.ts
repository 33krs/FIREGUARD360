import {
  changesOf,
  nameProblem,
  problems,
  type FormReading,
  type Typed,
} from "../form.ts";
import { EDITABLE_STATES, type Asset } from "./asset.ts";

// The API's rule for codes, repeated because its refusal does not say which
// field was wrong.
const CODE = /^[A-Za-z0-9áéíóúüñÁÉÍÓÚÜÑ_./-]{1,50}$/;
/** Digits, with or without a dot between thousands. */
const AMOUNT = /^(\d+|\d{1,3}(\.\d{3})+)$/;
const MAX_AMOUNT = 999_999_999_999;
const MONTHS = /^\d+$/;
const MAX_MONTHS = 2_147_483_647;
const DAY = /^[1-9]\d{3}-\d{2}-\d{2}$/;

const WRONG_AMOUNT =
  "Escriba pesos enteros, sin decimales, hasta 999.999.999.999.";
const WRONG_MONTHS = "Escriba un número entero de meses mayor que 0.";
const WRONG_DAY = "Escriba una fecha completa o deje el campo en blanco.";

interface Value<Read> {
  value: Read | null;
  problem?: string;
}

/** An empty field is no value; anything else must pass the test. */
function optional<Read>(
  text: string,
  read: (text: string) => Read | undefined,
  problem: string,
): Value<Read> {
  if (!text) return { value: null };
  const value = read(text);
  return value === undefined ? { value: null, problem } : { value };
}

const amount = (text: string) => {
  if (!AMOUNT.test(text)) return undefined;
  const value = Number(text.replaceAll(".", ""));
  return value <= MAX_AMOUNT ? value : undefined;
};

const months = (text: string) => {
  const value = MONTHS.test(text) ? Number(text) : 0;
  return value >= 1 && value <= MAX_MONTHS ? value : undefined;
};

const day = (text: string) => (DAY.test(text) ? text : undefined);

/**
 * Read and check the form of an asset. `incomplete` names the fields typed only
 * in part, which would otherwise read as empty. A new asset is given where it
 * is and the state it starts in; one being edited is not asked either, because
 * only a transfer moves it and only its orders change its state.
 */
export function readAssetForm(
  typed: Typed,
  incomplete: ReadonlySet<string>,
  before?: Asset,
): FormReading {
  const text = (field: string) => typed(field).trim();
  const part = <Read>(
    field: string,
    read: (text: string) => Read | undefined,
    problem: string,
  ) =>
    incomplete.has(field)
      ? { value: null, problem }
      : optional(text(field), read, problem);

  const code = text("code").normalize("NFC");
  const name = text("name");
  const categoryId = text("categoryId");
  // In a place unless the cart was chosen; only the one chosen is read, so that
  // a place left typed does not travel with a cart.
  const placing = before === undefined;
  const inCart = text("location") === "cart";
  const placeId = text("placeId");
  const containerId = text("containerId");
  const state = text("state");
  const brand = text("brand");
  const model = text("model");
  const serialNumber = text("serialNumber");
  const acquisitionDate = part("acquisitionDate", day, WRONG_DAY);
  const expiryDate = part("expiryDate", day, WRONG_DAY);
  const cost = part("cost", amount, WRONG_AMOUNT);
  const usefulLifeMonths = part("usefulLifeMonths", months, WRONG_MONTHS);
  const residualValue = part("residualValue", amount, WRONG_AMOUNT);
  const exceeds =
    !cost.problem && (residualValue.value ?? 0) > (cost.value ?? 0);

  const errors = problems({
    code: !code
      ? "Escriba el código."
      : CODE.test(code)
        ? undefined
        : "Use letras, números y - _ . /, sin espacios, hasta 50 caracteres.",
    name: nameProblem(name, "Escriba el nombre."),
    categoryId: categoryId ? undefined : "Elija una categoría.",
    placeId: !placing || inCart || placeId ? undefined : "Elija un lugar.",
    containerId:
      !placing || !inCart || containerId ? undefined : "Elija un carro.",
    state:
      !placing || EDITABLE_STATES.some((editable) => editable === state)
        ? undefined
        : "Elija el estado.",
    brand: nameProblem(brand),
    model: nameProblem(model),
    serialNumber: nameProblem(serialNumber),
    acquisitionDate: acquisitionDate.problem,
    expiryDate: expiryDate.problem,
    cost: cost.problem,
    usefulLifeMonths: usefulLifeMonths.problem,
    residualValue:
      residualValue.problem ??
      (exceeds
        ? "No puede superar el costo. Sin costo, déjelo en blanco o en 0."
        : undefined),
  });
  const body = changesOf(before, {
    code,
    name,
    categoryId,
    // The API empties the other one when one is sent.
    ...(placing && (inCart ? { containerId } : { placeId })),
    ...(placing && { state }),
    brand: brand || null,
    model: model || null,
    serialNumber: serialNumber || null,
    acquisitionDate: acquisitionDate.value,
    expiryDate: expiryDate.value,
    cost: cost.value,
    usefulLifeMonths: usefulLifeMonths.value,
    // Empty means 0, as the API takes it.
    residualValue: residualValue.value ?? 0,
  });
  return { errors, body };
}
