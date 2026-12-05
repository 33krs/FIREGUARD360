import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type MouseEvent,
  type ReactNode,
  type SubmitEvent,
} from "react";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Field } from "../../components/field.tsx";
import { FileDownload } from "../../components/file-download.tsx";
import { Problem } from "../../components/problem.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { fetchTemplate, importSheet, reviewSheet } from "../inventory-store.ts";
import {
  rowProblem,
  rowsProblem,
  sheetProblem,
  sheetTooLarge,
  templateProblem,
  type SheetAction,
} from "../messages.ts";
import { BackLink, PageHeading } from "../page.tsx";
import { Notice } from "../saved-notice.tsx";
import {
  describeCreated,
  mayImportAgain,
  MAX_SHEET_BYTES,
  MAX_SHEET_ROWS,
  RowsRefused,
  SHEET_TYPES,
  TEMPLATE_FILE,
  type RowError,
} from "./sheet.ts";

/** A refusal can repeat a header of the file, with no space to break at. */
function Refusal({ message }: { message: string }) {
  return (
    <div className="wrap-anywhere">
      <Problem message={message} />
    </div>
  );
}

/** The workbook to fill in, offered to be saved once asked for. */
function TemplateDownload() {
  const client = useQueryClient();
  const { accountId, organization, canManage } = useOrganization();
  const root = useRef<HTMLDivElement>(null);
  // Set at once, unlike the state of the mutation: a double click asks once.
  const sending = useRef(false);
  const template = useMutation({
    // The file is not kept once the screen is left.
    gcTime: 0,
    mutationFn: () =>
      fetchTemplate(client, organization.id, { account: accountId }),
    onSettled: () => {
      sending.current = false;
    },
  });

  function ask() {
    if (sending.current || !canManage) return;
    sending.current = true;
    template.mutate();
  }

  return (
    <div ref={root} className="flex flex-col items-start gap-3">
      {/* Stays focusable while waiting, to keep the keyboard's place. */}
      <Button
        variant="outline"
        className="h-10"
        onClick={ask}
        disabled={template.isPending || !canManage}
        focusableWhenDisabled
      >
        {template.isPending ? "Obteniendo…" : "Obtener plantilla"}
      </Button>
      {template.data && (
        <FileDownload
          file={template.data}
          name={TEMPLATE_FILE}
          ready="La plantilla está lista."
          asker={root}
        />
      )}
      {template.error && <Problem message={templateProblem(template.error)} />}
    </div>
  );
}

/**
 * What takes the keyboard as it appears, because what was pressed may be gone.
 */
function Taken({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    // Room for the ring of the focus, without moving the text.
    <div ref={box} tabIndex={-1} className="-m-1 rounded-lg p-1">
      {children}
    </div>
  );
}

/** Every error of every row, which left nothing created. */
function RowErrors({
  errors,
  action,
}: {
  errors: RowError[];
  action: SheetAction;
}) {
  return (
    <div className="flex flex-col gap-2">
      {/* Only the headline: a file may bring thousands of errors. */}
      <Taken>
        <Problem message={rowsProblem(errors.length, action)} />
      </Taken>
      <ul
        aria-label="Errores del archivo"
        className="flex flex-col gap-2 text-sm"
      >
        {errors.map((error, at) => (
          <li key={at} className="rounded-lg border p-3 wrap-anywhere">
            <span className="font-medium">
              Fila {error.row}, columna {error.column}
            </span>
            : {rowProblem(error)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Creates assets from an Excel file: it is reviewed first, and imported only
 * after a review without errors of that same file.
 */
export function ImportPage() {
  const client = useQueryClient();
  const { accountId, organization, canManage, paths } = useOrganization();
  const input = useRef<HTMLInputElement>(null);
  // Set at once, unlike the state of a mutation: a double click sends once.
  const sending = useRef(false);
  const [file, setFile] = useState<File>();
  // What is wrong with the choice itself, said before anything is sent.
  const [wrong, setWrong] = useState<string>();
  const about = (chosen: File) => ({ account: accountId, file: chosen });
  const settled = () => {
    sending.current = false;
  };
  const review = useMutation({
    gcTime: 0,
    mutationFn: (chosen: File) =>
      reviewSheet(client, organization.id, about(chosen)),
    onSettled: settled,
  });
  const creation = useMutation({
    gcTime: 0,
    mutationFn: (chosen: File) =>
      importSheet(client, organization.id, about(chosen)),
    onSettled: settled,
  });
  const busy = review.isPending || creation.isPending;

  // A choice starts again: nothing said of another file stays.
  function startAgain(chosen?: File) {
    setFile(chosen);
    review.reset();
    creation.reset();
    setWrong(
      chosen && chosen.size > MAX_SHEET_BYTES
        ? sheetProblem(sheetTooLarge(), "review")
        : undefined,
    );
  }

  // Emptied as the chooser opens, so that the same file, once corrected, can
  // be chosen again: a browser says nothing of the same choice made twice.
  function opening(event: MouseEvent<HTMLInputElement>) {
    // What is being sent stays chosen.
    if (sending.current) {
      event.preventDefault();
      return;
    }
    event.currentTarget.value = "";
    startAgain();
  }

  function dropping(event: DragEvent) {
    if (sending.current) event.preventDefault();
  }

  function chosen({ target }: ChangeEvent<HTMLInputElement>) {
    if (!sending.current) startAgain(target.files?.[0]);
  }

  function check(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending.current || !canManage) return;
    if (!file || file.size > MAX_SHEET_BYTES) {
      if (!file) setWrong("Elija el archivo que quiere revisar.");
      input.current?.focus();
      return;
    }
    sending.current = true;
    creation.reset();
    review.mutate(file);
  }

  function create() {
    if (sending.current || !canManage || !file) return;
    sending.current = true;
    creation.mutate(file);
  }

  // Whether what the review said of the file still holds.
  const holds =
    creation.isIdle ||
    creation.isPending ||
    (creation.isError && mayImportAgain(creation.error));
  const reviewed = holds ? review.data : undefined;
  const importable = reviewed !== undefined && reviewed.errors.length === 0;
  const failed = creation.error;

  return (
    <>
      <PageHeading title="Importar desde Excel" />
      <p>
        Cree varios activos a la vez desde un archivo de Excel. Las categorías,
        los lugares y las personas que nombre deben existir.
      </p>
      <TemplateDownload />
      <form
        className="flex flex-col items-start gap-3"
        noValidate
        onSubmit={check}
      >
        <div className="w-full">
          <Field
            name="archivo"
            label="Archivo de Excel (.xlsx)"
            hint={`Hasta 2 MB y ${MAX_SHEET_ROWS} filas.`}
            error={wrong}
          >
            {(control) => (
              <Input
                {...control}
                ref={input}
                type="file"
                accept={SHEET_TYPES}
                className="h-10 aria-disabled:opacity-50"
                // Not `disabled`, which would drop the keyboard's focus.
                aria-disabled={busy}
                onClick={opening}
                onDrop={dropping}
                onChange={chosen}
              />
            )}
          </Field>
        </div>
        {/* Stays focusable while sending, to keep the keyboard's place. */}
        <Button
          type="submit"
          // One main action at a time: "Importar", once it is offered.
          variant={importable ? "outline" : "default"}
          className="h-10"
          disabled={busy || !canManage}
          focusableWhenDisabled
        >
          {review.isPending ? "Revisando…" : "Revisar"}
        </Button>
      </form>
      {review.error && (
        <Refusal message={sheetProblem(review.error, "review")} />
      )}
      {reviewed &&
        (reviewed.errors.length ? (
          <RowErrors
            key={review.submittedAt}
            errors={reviewed.errors}
            action="review"
          />
        ) : (
          <div className="flex flex-col items-start gap-3">
            <Notice
              key={review.submittedAt}
              message={`El archivo no tiene errores. Al importarlo se creará lo siguiente: ${describeCreated(reviewed.summary)}.`}
            />
            <Button
              className="h-10"
              onClick={create}
              disabled={busy || !canManage}
              focusableWhenDisabled
            >
              {creation.isPending ? "Importando…" : "Importar"}
            </Button>
          </div>
        ))}
      {failed &&
        (failed instanceof RowsRefused ? (
          <RowErrors
            key={creation.submittedAt}
            errors={failed.errors}
            action="import"
          />
        ) : // With the review gone, so is the button that was pressed.
        holds ? (
          <Refusal message={sheetProblem(failed, "import")} />
        ) : (
          <Taken key={creation.submittedAt}>
            <Refusal message={sheetProblem(failed, "import")} />
          </Taken>
        ))}
      {creation.data && (
        <Notice
          key={creation.submittedAt}
          message={`Archivo importado. Se creó lo siguiente: ${describeCreated(creation.data)}.`}
        />
      )}
      {!canManage && (
        <Problem message="Su rol ya no permite hacer cambios en el inventario." />
      )}
      <BackLink to={paths.assets}>Volver a Activos</BackLink>
    </>
  );
}
