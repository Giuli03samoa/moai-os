"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAuth } from "../auth/session";
import { createReceipt, deleteReceipt, sendReceipt } from "../production/stock";

function back(poId: string, msg: string, kind: "notice" | "error" = "notice"): never {
  redirect(`/production/orders/${encodeURIComponent(poId)}?${kind}=${encodeURIComponent(msg)}`);
}
const date = (v: FormDataEntryValue | null) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? new Date(`${String(v)}T12:00:00Z`) : new Date());

export async function createReceiptAction(formData: FormData) {
  const auth = await requireAuth("OPERATIONS");
  const poId = String(formData.get("productionOrderId") ?? "");
  const lines: Array<{ variantId: string; quantity: number }> = [];
  for (const [k, v] of formData.entries()) {
    if (!k.startsWith("qty:")) continue;
    const raw = String(v).trim();
    if (!raw) continue;
    const quantity = Number(raw);
    if (!Number.isInteger(quantity) || quantity < 0) back(poId, "Le quantità devono essere numeri interi", "error");
    lines.push({ variantId: k.slice(4), quantity });
  }
  try {
    await createReceipt({ organizationId: auth.organizationId, productionOrderId: poId, userId: auth.userId, receivedAt: date(formData.get("receivedAt")), notes: String(formData.get("notes") ?? "").trim().slice(0, 500) || null, lines });
  } catch (e) {
    back(poId, (e as Error).message, "error");
  }
  revalidatePath("/production");
  back(poId, "Carico registrato. Controlla le quantità e poi invialo a Shopify.");
}

export async function sendReceiptAction(formData: FormData) {
  const auth = await requireAuth("OPERATIONS");
  const poId = String(formData.get("productionOrderId") ?? "");
  let msg = "";
  try {
    const r = await sendReceipt(auth.organizationId, String(formData.get("receiptId") ?? ""), auth.userId);
    msg = r.alreadySent ? "Questo carico era già su Shopify." : "Fatto: le quantità sono state aggiunte su Shopify.";
  } catch (e) {
    back(poId, `Invio a Shopify non riuscito: ${(e as Error).message}`, "error");
  }
  revalidatePath("/production");
  revalidatePath("/products");
  back(poId, msg);
}

export async function deleteReceiptAction(formData: FormData) {
  const auth = await requireAuth("OPERATIONS");
  const poId = String(formData.get("productionOrderId") ?? "");
  try {
    await deleteReceipt(auth.organizationId, String(formData.get("receiptId") ?? ""), auth.userId);
  } catch (e) {
    back(poId, (e as Error).message, "error");
  }
  back(poId, "Carico eliminato.");
}
