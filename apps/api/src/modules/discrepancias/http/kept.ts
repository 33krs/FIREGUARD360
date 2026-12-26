import { ConflictException, HttpException } from "@nestjs/common";
import type { KeptForReview } from "../dominio/discrepancy";

/**
 * The refusal as it is answered, saying that it was kept for review: `refusal`
 * is how the caller answers its own refusals.
 */
export function keptResponse(
  error: KeptForReview,
  refusal: (error: unknown) => unknown,
): unknown {
  const answer =
    error.refusal === undefined
      ? new ConflictException(error.message)
      : refusal(error.refusal);
  if (!(answer instanceof HttpException)) return answer;
  const body = answer.getResponse();
  return new HttpException(
    {
      ...(typeof body === "object" ? body : { message: body }),
      kept: true,
    },
    answer.getStatus(),
  );
}
