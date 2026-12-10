import { NextRequest } from "next/server";
import { ok, requireAnyPermission } from "../../../../../lib/auth/api";
import { getOrderNotifications } from "../../../../../lib/order-notifications";

export async function GET(request: NextRequest) {
  const { error } = await requireAnyPermission(request, [
    "orders:view",
    "orders:manage",
    "orders:fulfill"
  ]);
  if (error) return error;

  return ok(await getOrderNotifications());
}
