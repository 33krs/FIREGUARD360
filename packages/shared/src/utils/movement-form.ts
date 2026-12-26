// The forms of the movements: what each one sends, and the operation that makes
// a retry safe. The API's rules are repeated here because its refusal does not
// say which field was wrong.
import type { FormReading, Typed } from "../types/form.ts";
import { isCalendarDay } from "./day.ts";
import { problems } from "./form.ts";
import { textOf, textProblem } from "./text.ts";

/** What was asked, under the operation that asks it. */
export interface Attempt {
  operationId: string;
  /** The request, as text, to tell a retry from another request. */
  request: string;
}

/**
 * The operation to send a request under. The API records one operation once, so
 * the same request sent again, as after an answer that never came, keeps its
 * operation and is not recorded twice; another request gets its own, as the API
 * refuses one operation for two requests.
 */
export function operationFor(
  previous: Attempt | undefined,
  request: Record<string, unknown>,
  generate: () => string,
): Attempt {
  const asked = JSON.stringify(request);
  return previous?.request === asked
    ? previous
    : { operationId: generate(), request: asked };
}

const WRONG_DAY = "Escriba una fecha completa o deje el campo en blanco.";

/** The note, when there is one: it has the limits of the reason of a baja. */
function noteOf(typed: Typed) {
  const note = textOf(typed("note"));
  return {
    note,
    problem: note
      ? textProblem(note, "Escriba una nota que se pueda leer.")
      : undefined,
  };
}

function dueProblem(
  day: string,
  partial: boolean,
  today: string,
): string | undefined {
  if (partial) return WRONG_DAY;
  if (!day) return undefined;
  if (!isCalendarDay(day)) return WRONG_DAY;
  return day < today ? "La fecha no puede ser anterior a hoy." : undefined;
}

/**
 * Read and check the form of an assignment: the person, the day it is due back
 * if one is promised, and a note. `incomplete` names the fields typed only in
 * part, which would otherwise read as empty; `today` is the viewer's day.
 */
export function readAssignment(
  typed: Typed,
  incomplete: ReadonlySet<string>,
  today: string,
): FormReading {
  const personId = typed("personId").trim();
  const dueOn = typed("dueOn").trim();
  const { note, problem } = noteOf(typed);
  return {
    errors: problems({
      personId: personId ? undefined : "Elija una persona.",
      dueOn: dueProblem(dueOn, incomplete.has("dueOn"), today),
      note: problem,
    }),
    body: {
      kind: "assignment",
      personId,
      ...(dueOn && { dueOn }),
      ...(note && { note }),
    },
  };
}

/**
 * Where it goes, as far as a return or a transfer says: a place or a cart.
 * Nothing when it stays where it was kept, which only a return may do.
 */
function readWhere(typed: Typed, mayStay: boolean) {
  const choice = typed("location");
  const stays = mayStay && (choice === "kept" || choice === "");
  const inCart = choice === "cart";
  const placeId = typed("placeId").trim();
  const containerId = typed("containerId").trim();
  return {
    errors: stays
      ? {}
      : problems({
          placeId: inCart || placeId ? undefined : "Elija un lugar.",
          containerId: !inCart || containerId ? undefined : "Elija un carro.",
        }),
    // Only the one chosen travels, so that a place left typed does not go with
    // a cart.
    where: stays ? {} : inCart ? { containerId } : { placeId },
  };
}

/** Read and check the form of a return: where it goes back to, if it moves. */
export function readReturn(typed: Typed): FormReading {
  const { errors, where } = readWhere(typed, true);
  const { note, problem } = noteOf(typed);
  return {
    errors: { ...errors, ...problems({ note: problem }) },
    body: { kind: "return", ...where, ...(note && { note }) },
  };
}

/** Read and check the form of a transfer: a place or a cart, exactly one. */
export function readTransfer(typed: Typed): FormReading {
  const { errors, where } = readWhere(typed, false);
  const { note, problem } = noteOf(typed);
  return {
    errors: { ...errors, ...problems({ note: problem }) },
    body: { kind: "transfer", ...where, ...(note && { note }) },
  };
}
