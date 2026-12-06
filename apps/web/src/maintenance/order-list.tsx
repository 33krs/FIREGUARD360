import { useState } from "react";
import { Link } from "react-router";
import { Badge } from "#components/ui/badge";
import { Problem } from "../components/problem.tsx";
import { formatMoment } from "../inventory/movements/movement.ts";
import { Notice } from "../inventory/saved-notice.tsx";
import { useOrganization } from "../organizations/organization-layout.tsx";
import { OrderActions } from "./order-actions.tsx";
import {
  orderDetail,
  orderStatusText,
  orderTitle,
  type Order,
} from "./order.ts";

/**
 * Orders, each with what it is for and how it stands. Whoever manages
 * maintenance can close the open ones. What was done is said above the list,
 * which stays even when the order that was closed has left it.
 */
export function OrderList({
  orders,
  empty,
  showAsset = true,
}: {
  orders: Order[];
  /** What is said when there is none. */
  empty: string;
  /** Left out where every order is of the same asset. */
  showAsset?: boolean;
}) {
  const { paths, canMaintain } = useOrganization();
  // What was done, said once; its number says it again for the next one.
  const [done, setDone] = useState<{ message: string; number: number }>();
  const said = (message: string) => {
    setProblem(undefined);
    setDone((last) => ({ message, number: (last?.number ?? 0) + 1 }));
  };
  // What went wrong with an order, for when the answer left it closed by
  // someone else: reading again takes it off the list, and its own message
  // with it. While it is still there, it says so itself.
  const [problem, setProblem] = useState<{
    orderId: string;
    message: string;
  }>();
  const failed = (orderId: string, message: string) =>
    setProblem({ orderId, message });
  const lost =
    problem &&
    !orders.some(
      ({ id, status }) => id === problem.orderId && status === "open",
    );
  return (
    <>
      {done && <Notice key={done.number} message={done.message} />}
      {lost && <Problem message={problem.message} />}
      {orders.length === 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {empty}
        </p>
      ) : (
        <ul className="w-full divide-y rounded-lg border">
          {orders.map((order) => (
            <li key={order.id} className="flex flex-col gap-2 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{orderTitle(order)}</span>
                <Badge
                  variant={order.status === "open" ? "default" : "secondary"}
                >
                  {orderStatusText(order)}
                </Badge>
                {showAsset && (
                  <Link
                    to={paths.asset(order.assetId)}
                    className="min-h-10 content-center underline underline-offset-4 wrap-anywhere"
                  >
                    {order.assetCode} — {order.assetName}
                  </Link>
                )}
              </div>
              <p className="wrap-anywhere whitespace-pre-line">
                {orderDetail(order)}
              </p>
              <p className="text-sm text-muted-foreground">
                Abierta el {formatMoment(order.openedAt)}.
              </p>
              {order.status === "open" && canMaintain && (
                <OrderActions order={order} said={said} failed={failed} />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
