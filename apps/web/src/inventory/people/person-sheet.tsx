import { useQueryClient } from "@tanstack/react-query";
import { RequestedDownload } from "../../components/requested-download.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import { fetchPersonSheet } from "../inventory-store.ts";
import { personSheetProblem } from "../messages.ts";
import { PERSON_SHEET_FILE } from "./person.ts";

/**
 * What the person holds as a PDF to be signed. It belongs to what they hold:
 * give it a `key` of that.
 */
export function PersonSheet({ personId }: { personId: string }) {
  const client = useQueryClient();
  const { accountId, organization } = useOrganization();
  return (
    <RequestedDownload
      label="Hoja de cargo (PDF)"
      busy="Generando…"
      name={PERSON_SHEET_FILE}
      ready="La hoja de cargo está lista."
      make={() =>
        fetchPersonSheet(client, organization.id, {
          account: accountId,
          personId,
        })
      }
      problem={personSheetProblem}
    />
  );
}
