import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useRef, useState, type ChangeEvent } from "react";
import { Badge } from "#components/ui/badge";
import { Button } from "#components/ui/button";
import { Input } from "#components/ui/input";
import { Label } from "#components/ui/label";
import { Problem } from "../../components/problem.tsx";
import { useOrganization } from "../../organizations/organization-layout.tsx";
import {
  addPhoto,
  chooseMainPhoto,
  inventoryKey,
  photosQuery,
  removePhoto,
} from "../inventory-store.ts";
import { LoadProblem, Pending } from "../load-state.tsx";
import {
  isNotFound,
  photoProblem,
  tooLargeToSend,
  type PhotoChange,
} from "../messages.ts";
import { Notice } from "../saved-notice.tsx";
import type { Asset } from "./asset.ts";
import {
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  PHOTO_TYPES,
  type Photo,
} from "./photo.ts";

type Asked =
  | { change: "add"; file: File }
  | { change: "main" | "remove"; photoId: string };

const DONE: Record<PhotoChange, string> = {
  add: "Se agregó la fotografía.",
  main: "Se cambió la fotografía principal.",
  remove: "Se quitó la fotografía.",
};

/**
 * The photos of an asset, for every role to see, and the ways to change them
 * while it can be edited. One change at a time.
 */
export function AssetPhotos({ asset }: { asset: Asset }) {
  const client = useQueryClient();
  const { accountId, organization, canManage } = useOrganization();
  const photos = useQuery(photosQuery(organization.id, asset.id));
  // The photo whose removal is being asked about.
  const [asking, setAsking] = useState<string>();
  const [tooLarge, setTooLarge] = useState(false);
  // Set at once, unlike the state of the mutation: a double click sends once.
  const sending = useRef(false);
  const mutationKey = ["photos", organization.id, asset.id];
  const change = useMutation({
    mutationKey,
    mutationFn: (asked: Asked) => {
      const about = { account: accountId, assetId: asset.id };
      if (asked.change === "add")
        return addPhoto(client, organization.id, {
          ...about,
          file: asked.file,
        });
      const send = asked.change === "main" ? chooseMainPhoto : removePhoto;
      return send(client, organization.id, {
        ...about,
        photoId: asked.photoId,
      });
    },
    // Whatever happened, what the server holds now is what is shown.
    onSettled: () =>
      client.invalidateQueries({ queryKey: inventoryKey(organization.id) }),
  });
  // Asked of every request, not only this screen's: one sent before the asset
  // was left and opened again is still under way.
  const busy = useIsMutating({ mutationKey }) > 0;

  function send(asked: Asked) {
    if (sending.current || busy) return;
    sending.current = true;
    setTooLarge(false);
    change.mutate(asked, {
      onSettled: () => {
        sending.current = false;
        setAsking(undefined);
      },
    });
  }

  function chosen({ target }: ChangeEvent<HTMLInputElement>) {
    const file = target.files?.[0];
    // Emptied, so that the same file can be chosen again.
    target.value = "";
    if (!file) return;
    change.reset();
    // The API would cut the upload, which a browser may report as no answer.
    if (file.size > MAX_PHOTO_BYTES) setTooLarge(true);
    else send({ change: "add", file });
  }

  // The API has no routes for photos where it has no storage for them.
  const unavailable = isNotFound(photos.error);
  const canChange = canManage && asset.state !== "DE_BAJA";
  const list = photos.data;
  const failed = change.error && change.variables;

  const card = (photo: Photo, index: number) => (
    <li key={photo.id} className="flex flex-col items-start gap-2">
      <img
        src={photo.url}
        alt={`Fotografía ${index + 1} del activo ${asset.code}`}
        // Its room is kept before it loads, so the page does not move.
        className="aspect-4/3 w-full rounded-lg border bg-muted object-contain"
        // The address may have run out: read the list again, once per address.
        onError={() => {
          if (!photos.isFetching && !photos.isError) void photos.refetch();
        }}
      />
      {photo.main && <Badge>Principal</Badge>}
      {canChange &&
        (asking === photo.id ? (
          <div
            role="group"
            aria-label={`Quitar la fotografía ${index + 1}`}
            className="flex flex-col gap-2"
          >
            <p className="text-sm">
              ¿Quitar la fotografía {index + 1}? No se puede deshacer.
            </p>
            <div className="flex flex-wrap gap-2">
              {/* Stays focusable while sending, to keep the keyboard's place. */}
              <Button
                variant="destructive"
                className="h-10"
                onClick={() => send({ change: "remove", photoId: photo.id })}
                disabled={busy}
                focusableWhenDisabled
              >
                {busy ? "Quitando…" : "Sí, quitar"}
              </Button>
              {/* The safe answer has the focus. */}
              <Button
                autoFocus
                variant="outline"
                className="h-10"
                onClick={() => setAsking(undefined)}
                disabled={busy}
              >
                Cancelar
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {!photo.main && (
              <Button
                variant="outline"
                className="h-10"
                aria-label={`Marcar la fotografía ${index + 1} como principal`}
                onClick={() => send({ change: "main", photoId: photo.id })}
                disabled={busy}
                focusableWhenDisabled
              >
                Marcar como principal
              </Button>
            )}
            <Button
              variant="outline"
              className="h-10"
              aria-label={`Quitar la fotografía ${index + 1}`}
              onClick={() => {
                change.reset();
                setTooLarge(false);
                setAsking(photo.id);
              }}
              disabled={busy}
              focusableWhenDisabled
            >
              Quitar
            </Button>
          </div>
        ))}
    </li>
  );

  return (
    <section
      aria-labelledby="photos-title"
      className="flex flex-col items-start gap-3"
    >
      <h2 id="photos-title" className="font-medium">
        Fotografías
      </h2>
      {unavailable ? (
        <p>Las fotografías no están disponibles.</p>
      ) : (
        <>
          <LoadProblem queries={[photos]} />
          {!list ? (
            !photos.isError && <Pending queries={[photos]} />
          ) : list.length ? (
            <ul className="grid w-full gap-4 sm:grid-cols-2">
              {list.map(card)}
            </ul>
          ) : (
            <p>Este activo no tiene fotografías.</p>
          )}
          {change.isSuccess && (
            <Notice
              key={change.submittedAt}
              message={DONE[change.variables.change]}
            />
          )}
          {failed && (
            <Problem message={photoProblem(change.error, failed.change)} />
          )}
          {tooLarge && (
            <Problem message={photoProblem(tooLargeToSend(), "add")} />
          )}
          {busy && change.variables?.change === "add" && (
            <p role="status">Subiendo la fotografía…</p>
          )}
          {canChange &&
            list &&
            (list.length < MAX_PHOTOS ? (
              <div className="flex w-full flex-col gap-2">
                <Label htmlFor="photo-file">Agregar una fotografía</Label>
                <Input
                  id="photo-file"
                  type="file"
                  accept={PHOTO_TYPES}
                  className="h-10"
                  disabled={busy}
                  onChange={chosen}
                />
                <p className="text-sm text-muted-foreground">
                  JPEG, PNG o WebP, de hasta 10 MB.
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                El activo tiene {MAX_PHOTOS} fotografías, el máximo.
              </p>
            ))}
        </>
      )}
    </section>
  );
}
