// Keykeeper: who pays for an MSP's client (DESIGN.md, "Who pays for a
// client"): a setting per client in the MSP's own console, "Billed to our
// pool" by default or "The client pays directly". Only the MSP's admins see
// and change it, and only where the server enforces plans. What it changes
// (whose plan applies, who manages and pays for it, which seats are in the
// pool) is the server's; this is the choice, its words, and the request.

import { MspClient, MspRole } from "@bitwarden/admin-console/common";
import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { Translate } from "@bitwarden/common/billing/keykeeper/plan-words";

/** Who pays: the MSP's pool, or the client itself. */
export type Payer = "pool" | "client";

/**
 * Who pays for a client, as the server says, or null where there's no such
 * choice: a server that doesn't enforce plans, which bills nobody, or an
 * older one.
 */
export function payerOf(client: Pick<MspClient, "clientPays">): Payer | null {
  if (typeof client.clientPays !== "boolean") {
    return null;
  }
  return client.clientPays ? "client" : "pool";
}

/** Whether the console shows the choice: to the MSP's admins, where the server has it. */
export function showsBilling(role: MspRole, client: Pick<MspClient, "clientPays">): boolean {
  return role === "admin" && payerOf(client) != null;
}

/** The choice's name, for screen readers: "Who pays for Acme Dental". */
export function billingLabel(clientName: string, t: Translate): string {
  return t("keykeeperMspBillingWhoPays", clientName);
}

/** An option's words: "Billed to our pool", or "The client pays directly". */
export function payerWords(payer: Payer, t: Translate): string {
  return t(payer === "pool" ? "keykeeperMspBillingPool" : "keykeeperMspBillingDirect");
}

/** What the console says before the change, and its button. */
export function billingChange(
  clientName: string,
  to: Payer,
  t: Translate,
): { title: string; content: string; accept: string } {
  const ownersSee = t("keykeeperMspBillingOwnersSee", clientName);
  if (to === "client") {
    return {
      title: t("keykeeperMspBillingDirectTitle", clientName),
      content: `${t("keykeeperMspBillingDirectContent", clientName)} ${ownersSee}`,
      accept: t("keykeeperMspBillingDirectAccept"),
    };
  }
  return {
    title: t("keykeeperMspBillingPoolTitle", clientName),
    content: `${t("keykeeperMspBillingPoolContent", clientName)} ${ownersSee}`,
    accept: t("keykeeperMspBillingPoolAccept"),
  };
}

/** What the console says once it's saved. */
export function billingSaved(clientName: string, to: Payer, t: Translate): string {
  return t(
    to === "client" ? "keykeeperMspBillingSavedDirect" : "keykeeperMspBillingSavedPool",
    clientName,
  );
}

/** Sets who pays for one client. The server checks who may, and answers "not found" to anyone else. */
export async function setClientBilling(
  api: ApiService,
  mspId: string,
  organizationId: string,
  to: Payer,
): Promise<void> {
  await api.send(
    "PUT",
    `/keykeeper/msp/${mspId}/clients/${organizationId}/billing`,
    { clientPays: to === "client" },
    true,
    false,
  );
}
